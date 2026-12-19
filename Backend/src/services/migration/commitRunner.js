const mongoose = require("mongoose");
const os = require("os");
const Member = require("../../models/Member");
const Package = require("../../models/Package");
const Location = require("../../models/Location");
const DropIn = require("../../models/DropIn");
const User = require("../../models/User");
const Product = require("../../models/Product");
const ProductCategory = require("../../models/ProductCategory");
const Vendor = require("../../models/Vendor");
const Sale = require("../../models/Sale");
const SessionModel = require("../../models/Session");
const SessionCategory = require("../../models/SessionCategory");
const MigrationDraft = require("../../models/MigrationDraft");
const MigrationJob = require("../../models/MigrationJob");
const MigrationAppliedRow = require("../../models/MigrationAppliedRow");
const { runWithTenant, runAsPlatform, getTenantId } = require("../../context/tenantContext");
const { nextSystemId, nextMemberId, nextSubscriptionId, nextSequence } = require("../../utils/sequence");
const { generateBarcode } = require("../../utils/barcodeHelper");
const { buildPackageSnapshot } = require("../../utils/packageSnapshot");
const { calcEndDate, formatPackageDuration } = require("../../utils/packageDuration");
const { normalizeMigrationPhone } = require("./phoneNormalize");
const { namesSoftMatch } = require("./namesSoftMatch");
const { resolveSalesUserByLabel } = require("./resolveSalesUserByLabel");
const { resolveCoachUserByLabel } = require("./resolveCoachUserByLabel");
const { importStaffUser } = require("./importStaffUser");
const { remainingCapacity } = require("../planLimitService");
const { writeAudit } = require("../../utils/audit");
const { invalidateTenantCache } = require("../../utils/cacheInvalidator");
const { COMMIT_ORDER } = require("./entityRegistry");
const { loadSectionRows } = require("./draftRowsStore");
const {
    enrollSharedOnMembers,
    resolveSharedSaleEndDate,
} = require("../../utils/sharedPackageUtils");
const { buildDepositPaymentPlan } = require("../billing/memberPaymentPlan");
const { createImportLedger } = require("./importLedger");
const logger = require("../../utils/logger");

const MAX_STORED_ERRORS = 40;
/**
 * Shown as the phone of a share partner the sheet names without a number.
 * `phones` is required, and "-" normalizes to no phone key, so it never
 * collides with a real number and staff can type the real one later.
 */
const NO_PHONE = "-";
const HEARTBEAT_STALE_MS = 2 * 60 * 1000;
const LEASE_OWNER = `${os.hostname()}:${process.pid}`;

function presentMigrationJob(job) {
    const total = job.totalRows || 0;
    const processed = job.processedRows || 0;
    return {
        jobId: String(job._id),
        type: job.type,
        status: job.status,
        stage: job.stage,
        fileName: job.fileName || "",
        draftId: job.draftId ? String(job.draftId) : null,
        totalRows: total,
        processedRows: processed,
        percent: total ? Math.min(100, Math.round((processed / total) * 100)) : 0,
        summary: {
            total,
            membersCreated: job.createdMembers || 0,
            membersUpdated: job.updatedMembers || 0,
            subscriptions: job.createdSubscriptions || 0,
            dropIns: job.createdDropIns || 0,
            packages: job.createdPackages || 0,
            locations: job.createdLocations || 0,
            staff: job.createdStaff || 0,
            products: job.createdProducts || 0,
            sales: job.createdSales || 0,
            sessions: job.createdSessions || 0,
            skipped: job.skippedCount || 0,
            errors: job.errorCount || 0,
            created: (job.createdMembers || 0)
                + (job.createdSubscriptions || 0)
                + (job.createdDropIns || 0)
                + (job.createdStaff || 0)
                + (job.createdProducts || 0)
                + (job.createdSales || 0)
                + (job.createdSessions || 0),
        },
        errors: job.rowErrors || [],
        errorMessage: job.errorMessage || null,
    };
}

function rememberError(jobFields, entry) {
    jobFields.errorCount += 1;
    if (jobFields.rowErrors.length < MAX_STORED_ERRORS) {
        jobFields.rowErrors.push(entry);
    }
}

async function wasRowApplied(jobId, sectionId, line) {
    const hit = await MigrationAppliedRow.findOne({ jobId, sectionId, line }).select("_id").lean();
    return Boolean(hit);
}

async function markRowApplied(jobId, sectionId, line) {
    try {
        await MigrationAppliedRow.create({ jobId, sectionId, line });
    } catch (err) {
        if (err?.code !== 11000) throw err;
    }
}

async function heartbeat(jobId, patch = {}) {
    await MigrationJob.updateOne({ _id: jobId }, {
        $set: {
            heartbeatAt: new Date(),
            leaseOwner: LEASE_OWNER,
            ...patch,
        },
    });
}

async function ensureLocations(branchMap, counters, jobFields, tenantId, ledger = createImportLedger(null), sectionId = "") {
    const resolved = new Map();
    let capacity = await remainingCapacity(tenantId, "maxBranches");
    for (const entry of branchMap || []) {
        if (!entry || entry.action === "ignore") continue;
        if (entry.action === "match" && entry.locationId) {
            resolved.set(entry.key, entry.locationId);
            continue;
        }
        if (entry.action === "create") {
            const name = (entry.createName || entry.sheetValue || "").trim();
            if (!name) continue;
            const existing = await Location.findOne({
                name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
            }).select("_id name").lean();
            if (existing) {
                resolved.set(entry.key, String(existing._id));
                continue;
            }
            if (capacity && capacity.remaining <= 0) {
                if (jobFields) {
                    rememberError(jobFields, {
                        line: null, name, sectionId: "", reason: `Plan limit of ${capacity.max} branches reached.`,
                    });
                }
                continue;
            }
            const seq = await nextSequence("locationId", 1);
            const locationId = `LOC-${String(seq).padStart(3, "0")}`;
            const created = await Location.create({
                _id: await ledger.willCreate("Location", sectionId),
                name,
                locationId,
                branch_location: entry.branch_location || "",
                openGymDropInPrice: entry.openGymDropInPrice ?? null,
            });
            counters.createdLocations += 1;
            if (capacity) capacity.remaining -= 1;
            resolved.set(entry.key, String(created._id));
        }
    }
    return resolved;
}

const VALID_PROMO_TYPES = new Set([
    "package", "product", "freeze_days", "invitations", "pt_sessions", "session_credits",
]);

async function resolvePromotionsList(raw) {
    if (Array.isArray(raw)) return raw;
    const s = String(raw || "").trim();
    if (!s) return [];
    const list = [];
    for (const part of s.split(/[|,;]+/)) {
        const seg = part.trim();
        if (!seg) continue;
        const chunks = seg.split(":").map((x) => x.trim());
        const type = chunks[0]?.toLowerCase();
        if (!VALID_PROMO_TYPES.has(type)) continue;
        if (type === "product" || type === "package") {
            const targetName = chunks.length >= 3 ? chunks[1] : chunks[1];
            const qty = chunks.length >= 3 ? Math.max(1, Number(chunks[2]) || 1) : 1;
            if (!targetName) continue;
            const regex = new RegExp(`^${targetName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
            const doc = type === "product"
                ? await Product.findOne({ name: regex }).select("_id name").lean()
                : await Package.findOne({ name: regex }).select("_id name").lean();
            if (doc?._id) {
                list.push({ type, refId: doc._id, name: doc.name, quantity: qty });
            } else {
                list.push({ type, refId: null, name: targetName, quantity: qty });
            }
        } else if (chunks.length >= 3) {
            list.push({ type, name: chunks[1], quantity: Math.max(1, Number(chunks[2]) || 1) });
        } else {
            list.push({ type, name: "", quantity: Math.max(1, Number(chunks[1]) || 1) });
        }
    }
    return list;
}

async function resolvePackageEligibleLocationIds(parsed, locationByKey) {
    if (parsed.locationScope !== "branches" || !Array.isArray(parsed.branchKeys) || !parsed.branchKeys.length) {
        return { locationScope: "all", eligibleLocationIds: [] };
    }
    const ids = [];
    for (const key of parsed.branchKeys) {
        let locId = locationByKey?.get(key) || null;
        if (!locId) {
            const found = await Location.findOne({
                name: new RegExp(`^${String(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
            }).select("_id").lean();
            if (found) locId = String(found._id);
        }
        if (locId && !ids.includes(String(locId))) {
            ids.push(String(locId));
        }
    }
    return {
        locationScope: ids.length ? "branches" : "all",
        eligibleLocationIds: ids.map((id) => new mongoose.Types.ObjectId(id)),
    };
}

async function ensurePackages(packageMap, userId, counters, locationByKey = new Map(), ledger = createImportLedger(null), sectionId = "") {
    const resolved = new Map();
    for (const entry of packageMap || []) {
        if (!entry || entry.action === "ignore") continue;
        if (entry.action === "match" && entry.packageId) {
            resolved.set(entry.key, entry.packageId);
            continue;
        }
        if (entry.action === "create") {
            const parsed = entry.parsed || {};
            const duration = parsed.duration
                || formatPackageDuration(parsed.durationMonths || 1)
                || "1 month";
            const isSessions = parsed.kind === "session_pack"
                || (parsed.sessionLimit > 0 && !parsed.durationMonths);
            const promotions = await resolvePromotionsList(parsed.promotions);
            const { locationScope, eligibleLocationIds } = await resolvePackageEligibleLocationIds(parsed, locationByKey);
            const doc = await Package.create({
                _id: await ledger.willCreate("Package", sectionId),
                name: entry.label || "Imported package",
                activityType: parsed.activityType === "sessions" ? "sessions" : "gym",
                duration,
                price: Number(parsed.price) || 0,
                freezeLimitDays: Number(parsed.freezeDays) || 0,
                invitationLimit: Number(parsed.invitationLimit) || 0,
                renewalDiscountPercent: Math.min(100, Math.max(0, Number(parsed.renewalDiscountPercent) || 0)),
                accessType: parsed.accessType === "sessions" || isSessions ? "sessions" : "unlimited",
                sessionLimit: (parsed.accessType === "sessions" || isSessions) ? (Number(parsed.sessionLimit) || 0) : 0,
                isShared: Boolean(parsed.shared),
                sharedMemberCount: parsed.shared ? Math.max(2, Number(parsed.sharedMemberCount) || 2) : 2,
                free_pt_sessions: Number(parsed.ptSessions) || 0,
                promotions,
                locationScope,
                eligibleLocationIds,
                description: parsed.description || `Auto-created from migration: ${entry.key}`,
                createdBy: userId,
                isActive: true,
            });
            counters.createdPackages += 1;
            resolved.set(entry.key, String(doc._id));
        }
    }
    return resolved;
}

async function findMemberByPhoneKey(phoneKey) {
    if (!phoneKey) return null;
    return Member.findOne({ phoneKey }).exec();
}

async function resolveRowAssignee(row, fallbackAssigneeId, salesmanCache, jobFields, sectionId) {
    if (row.salesmanId) return String(row.salesmanId);
    if (row.salesman) {
        const resolved = await resolveSalesUserByLabel(row.salesman, { cache: salesmanCache });
        if (resolved) return resolved;
        if (jobFields.rowErrors.length < MAX_STORED_ERRORS) {
            jobFields.rowErrors.push({
                line: row.line,
                name: row.name,
                phone: row.phone,
                sectionId,
                reason: `Salesman "${row.salesman}" not matched; using default assignee`,
            });
        }
    }
    return fallbackAssigneeId || null;
}

async function resolveRowCoach(row, coachCache, jobFields, sectionId) {
    if (row.coachId) return String(row.coachId);
    if (row.coach) {
        const resolved = await resolveCoachUserByLabel(row.coach, { cache: coachCache });
        if (resolved) return resolved;
        if (jobFields.rowErrors.length < MAX_STORED_ERRORS) {
            jobFields.rowErrors.push({
                line: row.line,
                name: row.name,
                phone: row.phone,
                sectionId,
                reason: `Coach "${row.coach}" not matched; left unassigned`,
            });
        }
    }
    return null;
}

async function upsertMember({
    row, assigneeId, coachId = null, locationObjectId, userId, capacity, counters, jobFields, sectionId,
    allowEmptyPhone = false, ledger = createImportLedger(null),
}) {
    const phoneInfo = normalizeMigrationPhone(row.phone || row.phoneKey);
    const phoneKey = phoneInfo.phoneKey || row.phoneKey || "";
    if (!phoneKey && !allowEmptyPhone) {
        rememberError(jobFields, {
            line: row.line, name: row.name, phone: row.phone, sectionId,
            reason: "Invalid phone number",
        });
        return null;
    }

    if (phoneKey) {
        let member = await findMemberByPhoneKey(phoneKey);
        if (member) {
            if (!namesSoftMatch(member.name, row.name)) {
                rememberError(jobFields, {
                    line: row.line, name: row.name, phone: row.phone, sectionId,
                    reason: "Phone matches existing member with different name",
                });
                return null;
            }
            let dirty = false;
            if ((!member.assignedSales && assigneeId) || (!member.current_couch && coachId)) {
                await ledger.beforeMemberChange(member, sectionId);
            }
            if (!member.assignedSales && assigneeId) {
                member.assignedSales = assigneeId;
                dirty = true;
            }
            if (!member.current_couch && coachId) {
                member.current_couch = coachId;
                member.couch_subscription_status = "active";
                dirty = true;
            }
            if (dirty) await member.save();
            counters.updatedMembers += 1;
            return member;
        }
    }

    if (capacity && capacity.remaining <= 0) {
        rememberError(jobFields, {
            line: row.line, name: row.name, phone: row.phone, sectionId,
            reason: `Plan limit of ${capacity.max} members reached.`,
        });
        return null;
    }

    const systemId = await nextSystemId();
    const member = await Member.create({
        _id: await ledger.willCreate("Member", sectionId),
        systemId,
        name: row.name,
        phones: phoneInfo.display || row.phone || "",
        phoneKey: phoneKey || "",
        photo: null,
        status: "guest",
        isMember: false,
        source: row.source || "data entry",
        gender: /^(male|m|ذكر)$/i.test(row.gender || "") ? "male"
            : /^(female|f|انثى|أنثى)$/i.test(row.gender || "") ? "female"
                : undefined,
        nationalId: row.nationalId || null,
        birthdate: row.birthdate ? new Date(row.birthdate) : null,
        assignedSales: assigneeId || null,
        current_couch: coachId || null,
        couch_subscription_status: coachId ? "active" : null,
        createdLocationId: locationObjectId || null,
        createdBy: userId,
    });
    counters.createdMembers += 1;
    if (capacity) capacity.remaining -= 1;
    return member;
}

async function findOrCreateCoHolder(name, { userId, locationObjectId, assigneeId, capacity, counters, ledger = createImportLedger(null), sectionId = "" }) {
    const trimmed = String(name || "").trim();
    if (!trimmed) return null;
    let member = await Member.findOne({
        name: new RegExp(`^${trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
        phoneKey: { $in: ["", null] },
    }).exec();
    if (member) {
        // Older phoneless rows were saved with "", which fails `phones: required` on the next save.
        if (!String(member.phones || "").trim()) {
            await ledger.beforeMemberChange(member, sectionId);
            member.phones = NO_PHONE;
        }
        return member;
    }

    if (capacity && capacity.remaining <= 0) return null;

    const systemId = await nextSystemId();
    member = await Member.create({
        _id: await ledger.willCreate("Member", sectionId),
        systemId,
        name: trimmed,
        phones: NO_PHONE,
        phoneKey: "",
        photo: null,
        status: "guest",
        isMember: false,
        source: "data entry",
        assignedSales: assigneeId || null,
        createdLocationId: locationObjectId || null,
        createdBy: userId,
    });
    counters.createdMembers += 1;
    if (capacity) capacity.remaining -= 1;
    return member;
}

function paymentMethodFromRow(row) {
    const m = String(row.paymentMethod || "").toLowerCase();
    return ["cash", "card", "wallet"].includes(m) ? m : "cash";
}

async function attachSubscription(member, {
    packageId, row, assigneeId, coachId = null, userId, counters, capacity, locationObjectId,
    ledger = createImportLedger(null), sectionId = "",
}) {
    const pkg = await Package.findById(packageId);
    if (!pkg) return;

    const start = row.startDate || row.date ? new Date(row.startDate || row.date) : new Date();
    if (Number.isNaN(start.getTime())) start.setTime(Date.now());
    let endDate = row.endDate ? new Date(row.endDate) : calcEndDate(start, pkg.duration);
    if (Number.isNaN(endDate.getTime())) endDate = calcEndDate(start, pkg.duration);
    const isExpired = endDate.getTime() < Date.now();
    const snapshot = buildPackageSnapshot(pkg);
    const method = paymentMethodFromRow(row);
    const amount = Number(row.amount != null ? row.amount : pkg.price) || 0;

    let paymentPlan = null;
    let pricePaid = amount;
    const isDeposit = row.offerKind === "deposit" || row.offer?.kind === "deposit";
    if (isDeposit) {
        const listPrice = Math.max(Number(pkg.price) || 0, amount);
        paymentPlan = buildDepositPaymentPlan({
            listPrice,
            amountPaid: amount,
            method,
            recordedBy: userId,
            now: start,
            periodDays: 30,
        });
        pricePaid = Number(paymentPlan.amountPaidTotal) || amount;
    }

    const otherNames = Array.isArray(row.otherNames) ? row.otherNames.filter(Boolean) : [];
    const wantsShared = otherNames.length > 0 || Boolean(pkg.isShared && otherNames.length);

    if (wantsShared && otherNames.length) {
        const primarySubscriptionId = await nextSubscriptionId();
        const secondaries = [];
        for (const coName of otherNames) {
            const partner = await findOrCreateCoHolder(coName, {
                userId, locationObjectId, assigneeId, capacity, counters, ledger, sectionId,
            });
            if (!partner) continue;
            secondaries.push({
                member: partner,
                subscriptionId: await nextSubscriptionId(),
            });
        }

        if (secondaries.length) {
            const sharedEnd = resolveSharedSaleEndDate({
                startDate: start,
                fullEndDate: endDate,
                wantsShared: true,
                accessType: pkg.accessType || "unlimited",
                sharedMemberCount: secondaries.length + 1,
            });
            endDate = sharedEnd;

            const sharedLogId = new mongoose.Types.ObjectId();
            await ledger.beforeMemberChange(member, sectionId);
            for (const s of secondaries) await ledger.beforeMemberChange(s.member, sectionId);
            await ledger.sharedGroup(
                [primarySubscriptionId, ...secondaries.map((s) => s.subscriptionId)],
                sectionId
            );
            await ledger.memberPush(member, {
                subscriptionIds: [primarySubscriptionId],
                userlogIds: [sharedLogId],
            }, sectionId);
            for (const s of secondaries) {
                await ledger.memberPush(s.member, { subscriptionIds: [s.subscriptionId] }, sectionId);
            }

            if (assigneeId) member.assignedSales = assigneeId;

            await enrollSharedOnMembers({
                primaryMember: member,
                secondaryMembers: secondaries,
                packageToAssign: pkg._id,
                snapshot,
                startDate: start,
                endDate,
                cashPaid: pricePaid,
                paymentPlan,
                createdBy: userId,
                approvedBy: userId,
                salesManager: assigneeId || null,
                primarySubscriptionId,
                startsNowOrPast: true,
                generateMemberId: nextMemberId,
                generateBarcode,
                // Revenue is dated by when the contract was sold, not when it was imported.
                soldAt: start,
                locationId: locationObjectId || null,
            });

            member.userlog.push({
                _id: sharedLogId,
                type: "other",
                text: `Migration shared import: ${row.offerRaw || pkg.name} with ${otherNames.join(", ")}`,
                createdBy: userId,
            });

            for (const s of secondaries) {
                await s.member.save();
            }
            await member.save();
            counters.createdSubscriptions += 1 + secondaries.length;
            return;
        }
    }

    const subscriptionId = await nextSubscriptionId();
    const importLogId = new mongoose.Types.ObjectId();
    await ledger.beforeMemberChange(member, sectionId);
    await ledger.memberPush(member, { subscriptionIds: [subscriptionId], userlogIds: [importLogId] }, sectionId);

    if (!member.memberId) {
        member.memberId = await nextMemberId();
        member.barcode = generateBarcode(member.memberId);
    }
    member.isMember = true;
    const hasActiveExisting = (member.subscriptions || []).some(
        (s) => s.subscriptionStatus === "active" && (!s.endDate || new Date(s.endDate).getTime() >= Date.now())
    );
    member.status = (!isExpired || hasActiveExisting) ? "active" : "expired";
    if (assigneeId) member.assignedSales = assigneeId;
    if (coachId) {
        member.current_couch = coachId;
        member.couch_subscription_status = isExpired && !hasActiveExisting ? "expired" : "active";
    }

    const subDoc = {
        subscriptionId,
        package: pkg._id,
        packageSnapshot: snapshot,
        startDate: start,
        endDate,
        // Branch column of the sheet = where the sale happened (members stay gym-wide).
        locationId: locationObjectId || null,
        pricePaid,
        discountPercent: Math.min(100, Math.max(0, Number(row.discountPercent) || 0)),
        sessionsUsed: 0,
        subscriptionStatus: isExpired ? "expired" : "active",
        reviewStatus: "accepted",
        isRenewal: false,
        isUpgrade: false,
        createdBy: userId,
        approvedBy: userId,
        salesManager: assigneeId || null,
        // Revenue and "added on" reports read createdAt: stamp the sale date,
        // not the moment the sheet was imported.
        createdAt: start,
        updatedAt: start,
    };
    if (paymentPlan) subDoc.paymentPlan = paymentPlan;

    member.subscriptions.push(subDoc);

    if (row.offerRaw || otherNames.length) {
        const noteParts = [];
        if (row.offerRaw) noteParts.push(row.offerRaw);
        if (otherNames.length) noteParts.push(`Shared with: ${otherNames.join(", ")}`);
        if (isDeposit) noteParts.push("Deposit payment plan");
        member.userlog.push({
            _id: importLogId,
            type: "other",
            text: `Migration import: ${noteParts.join(" | ")}`,
            createdBy: userId,
        });
    }

    if (Number(pkg.free_pt_sessions) > 0) {
        member.PT_sessions = (member.PT_sessions || 0) + Number(pkg.free_pt_sessions);
    }

    await member.save();
    counters.createdSubscriptions += 1;
}

async function createDropInRow(member, {
    row, locationObjectId, userId, counters, jobFields, sectionId,
    ledger = createImportLedger(null),
}) {
    if (!locationObjectId) {
        rememberError(jobFields, {
            line: row.line, name: row.name, phone: row.phone, sectionId,
            reason: "Drop-in needs a branch/location",
        });
        return;
    }
    const amount = Number(row.amount) || 0;
    const method = paymentMethodFromRow(row);
    const createdAt = row.date ? new Date(row.date) : new Date();

    await DropIn.create({
        _id: await ledger.willCreate("DropIn", sectionId),
        kind: "open_gym",
        locationId: locationObjectId,
        memberId: member?._id || null,
        memberName: member?.name || row.name || "",
        guestName: member ? "" : (row.name || ""),
        amount,
        listPrice: amount,
        paymentMethod: method,
        note: row.offerRaw || "Migration import",
        createdBy: userId,
        soldBy: member?.assignedSales || null,
        createdAt,
        updatedAt: createdAt,
    });
    counters.createdDropIns += 1;
}

async function ensureImportVendorAndCategory(locationObjectId, userId, categoryName = "Imported", ledger = createImportLedger(null), sectionId = "") {
    const catName = String(categoryName || "Imported").trim() || "Imported";
    let category = await ProductCategory.findOne({
        name: new RegExp(`^${catName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
    }).lean();
    if (!category) {
        category = await ProductCategory.create({
            _id: await ledger.willCreate("ProductCategory", sectionId),
            name: catName,
            section: "retail",
            sortOrder: 999,
            active: true,
        });
    }
    let vendor = await Vendor.findOne({ locationId: locationObjectId, name: "Imported" }).lean();
    if (!vendor) {
        vendor = await Vendor.create({
            _id: await ledger.willCreate("Vendor", sectionId),
            locationId: locationObjectId,
            name: "Imported",
            type: "in_house",
            commissionPercent: 100,
            active: true,
            createdBy: userId,
        });
    }
    return { categoryId: category._id || category.id, vendor };
}

async function resolveLocationForRow(row, locationByKey, fallbackLocation) {
    if (row.branchKey && locationByKey.has(row.branchKey)) {
        return new mongoose.Types.ObjectId(locationByKey.get(row.branchKey));
    }
    if (row.branch) {
        const key = String(row.branch).toLowerCase().replace(/\s+/g, " ");
        if (locationByKey.has(key)) {
            return new mongoose.Types.ObjectId(locationByKey.get(key));
        }
        const loc = await Location.findOne({
            name: new RegExp(`^${String(row.branch).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
        }).select("_id").lean();
        if (loc) return loc._id;
    }
    return fallbackLocation?._id || null;
}

async function upsertProductAtLocation({
    locationId, name, sku, price, stock, categoryId, vendor, userId, counters,
    ledger = createImportLedger(null), sectionId = "",
}) {
    const productName = String(name || "Imported sale item").trim() || "Imported sale item";
    let product = null;
    if (sku) {
        product = await Product.findOne({ locationId, sku: String(sku).trim() });
    }
    if (!product) {
        product = await Product.findOne({
            locationId,
            name: new RegExp(`^${productName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
        });
    }
    if (product) return product;

    product = await Product.create({
        _id: await ledger.willCreate("Product", sectionId),
        locationId,
        name: productName,
        categoryId,
        vendorId: vendor._id,
        price: Number(price) || 0,
        sku: sku ? String(sku).trim() : "",
        trackStock: stock != null,
        stockQty: Number(stock) || 0,
        active: true,
        createdBy: userId,
    });
    counters.createdProducts += 1;
    return product;
}

async function processSection(section, ctx) {
    const {
        assigneeId, userId, capacity, counters, jobFields,
        locationByKey, packageByKey, fallbackLocation, salesmanCache, coachCache,
        jobId, sectionOrdinal, startRowIndex = 0,
        ledger = createImportLedger(null),
    } = ctx;
    const sectionId = section.id;
    let rows = section.rows || [];
    if ((!rows.length) && sectionId && ctx.draftId) {
        rows = await loadSectionRows(ctx.draftId, sectionId);
    }
    rows = rows.filter((r) => r.include !== false && r.status !== "excluded");

    const locMap = await ensureLocations(section.branchMap, counters, jobFields, getTenantId(), ledger, sectionId);
    for (const [k, v] of locMap) locationByKey.set(k, v);
    const pkgMap = await ensurePackages(section.packageMap, userId, counters, locationByKey, ledger, sectionId);
    for (const [k, v] of pkgMap) packageByKey.set(k, v);

    if (section.entityType === "locations") {
        for (let i = startRowIndex; i < rows.length; i += 1) {
            const row = rows[i];
            if (await wasRowApplied(jobId, sectionId, row.line)) {
                jobFields.processedRows += 1;
                continue;
            }
            jobFields.processedRows += 1;
            await markRowApplied(jobId, sectionId, row.line);
            await heartbeat(jobId, {
                sectionIndex: sectionOrdinal,
                rowIndex: i + 1,
                processedRows: jobFields.processedRows,
            });
        }
        return;
    }

    if (section.entityType === "packages") {
        for (let i = startRowIndex; i < rows.length; i += 1) {
            const row = rows[i];
            if (await wasRowApplied(jobId, sectionId, row.line)) {
                jobFields.processedRows += 1;
                continue;
            }
            jobFields.processedRows += 1;
            if (row.packageKey && !packageByKey.has(row.packageKey)) {
                const created = await ensurePackages([{
                    key: row.packageKey,
                    label: row.name,
                    action: "create",
                    parsed: {
                        kind: row.offerKind,
                        duration: row.duration,
                        freezeDays: row.freezeDays,
                        sessionLimit: row.sessionLimit,
                        ptSessions: row.freePtSessions || 0,
                        invitationLimit: row.invitationLimit || 0,
                        renewalDiscountPercent: row.renewalDiscountPercent || 0,
                        promotions: row.promotions || "",
                        description: row.description || "",
                        locationScope: row.locationScope || "all",
                        branchKeys: row.branchKeys || [],
                        price: row.amount,
                    },
                }], userId, counters, locationByKey, ledger, sectionId);
                for (const [k, v] of created) packageByKey.set(k, v);
            }
            await markRowApplied(jobId, sectionId, row.line);
            await heartbeat(jobId, {
                sectionIndex: sectionOrdinal,
                rowIndex: i + 1,
                processedRows: jobFields.processedRows,
            });
        }
        return;
    }

    if (section.entityType === "staff") {
        for (let i = startRowIndex; i < rows.length; i += 1) {
            const row = rows[i];
            if (await wasRowApplied(jobId, sectionId, row.line)) {
                jobFields.processedRows += 1;
                continue;
            }
            jobFields.processedRows += 1;
            try {
                const staffLocId = await resolveLocationForRow(row, locationByKey, fallbackLocation);
                const result = await importStaffUser({
                    name: row.name,
                    email: row.email,
                    phone: row.phone,
                    role: row.role,
                    locationIds: staffLocId ? [staffLocId] : [],
                    createdBy: userId,
                    reserveId: () => ledger.willCreate("User", sectionId),
                });
                if (result.skipped) {
                    if (result.reason && !/already exists/i.test(result.reason)) {
                        rememberError(jobFields, {
                            line: row.line, name: row.name, sectionId, reason: result.reason,
                        });
                    } else {
                        jobFields.skippedCount += 1;
                    }
                } else {
                    counters.createdStaff += 1;
                    if (result.warning) {
                        jobFields.rowErrors.push({
                            line: row.line, name: row.name, sectionId, reason: result.warning,
                        });
                    }
                }
            } catch (err) {
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: err.message || "Staff create failed",
                });
            }
            await markRowApplied(jobId, sectionId, row.line);
            await heartbeat(jobId, {
                sectionIndex: sectionOrdinal,
                rowIndex: i + 1,
                processedRows: jobFields.processedRows,
            });
        }
        return;
    }

    if (section.entityType === "sessions") {
        for (let i = startRowIndex; i < rows.length; i += 1) {
            const row = rows[i];
            if (await wasRowApplied(jobId, sectionId, row.line)) {
                jobFields.processedRows += 1;
                continue;
            }
            jobFields.processedRows += 1;
            try {
                let categoryId = null;
                if (row.category) {
                    let cat = await SessionCategory.findOne({
                        name: new RegExp(`^${row.category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
                    });
                    if (!cat) {
                        cat = await SessionCategory.create({
                            _id: await ledger.willCreate("SessionCategory", sectionId),
                            name: row.category,
                            createdBy: userId,
                            isActive: true,
                        });
                    }
                    categoryId = cat._id;
                }
                const exists = await SessionModel.findOne({
                    name: new RegExp(`^${String(row.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
                }).select("_id").lean();
                if (exists) {
                    jobFields.skippedCount += 1;
                } else {
                    await SessionModel.create({
                        _id: await ledger.willCreate("Session", sectionId),
                        name: row.name,
                        categoryId,
                        description: row.description || null,
                        defaultDurationMinutes: Number(row.duration) || 60,
                        defaultCapacity: Number(row.capacity) || 20,
                        dropInPrice: row.dropInPrice ?? null,
                        isActive: true,
                        createdBy: userId,
                    });
                    counters.createdSessions += 1;
                }
            } catch (err) {
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: err.message || "Session create failed",
                });
            }
            await markRowApplied(jobId, sectionId, row.line);
            await heartbeat(jobId, {
                sectionIndex: sectionOrdinal,
                rowIndex: i + 1,
                processedRows: jobFields.processedRows,
            });
        }
        return;
    }

    if (section.entityType === "products") {
        for (let i = startRowIndex; i < rows.length; i += 1) {
            const row = rows[i];
            if (await wasRowApplied(jobId, sectionId, row.line)) {
                jobFields.processedRows += 1;
                continue;
            }
            jobFields.processedRows += 1;
            try {
                const locId = await resolveLocationForRow(row, locationByKey, fallbackLocation);
                if (!locId) {
                    rememberError(jobFields, {
                        line: row.line, name: row.name, sectionId, reason: "No location for products",
                    });
                } else {
                    const { categoryId, vendor } = await ensureImportVendorAndCategory(
                        locId, userId, row.category || "Imported", ledger, sectionId
                    );
                    await upsertProductAtLocation({
                        locationId: locId,
                        name: row.name,
                        sku: row.sku,
                        price: row.amount,
                        stock: row.stock,
                        categoryId,
                        vendor,
                        userId,
                        counters,
                        ledger,
                        sectionId,
                    });
                }
            } catch (err) {
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: err.message || "Product create failed",
                });
            }
            await markRowApplied(jobId, sectionId, row.line);
            await heartbeat(jobId, {
                sectionIndex: sectionOrdinal,
                rowIndex: i + 1,
                processedRows: jobFields.processedRows,
            });
        }
        return;
    }

    if (section.entityType === "retail_sales") {
        for (let i = startRowIndex; i < rows.length; i += 1) {
            const row = rows[i];
            if (await wasRowApplied(jobId, sectionId, row.line)) {
                jobFields.processedRows += 1;
                continue;
            }
            jobFields.processedRows += 1;
            try {
                const locId = await resolveLocationForRow(row, locationByKey, fallbackLocation);
                if (!locId) {
                    rememberError(jobFields, {
                        line: row.line, name: row.name, sectionId, reason: "No location for retail sales",
                    });
                } else {
                    const itemName = String(row.items || row.name || "Imported sale item").trim()
                        || "Imported sale item";
                    const { categoryId, vendor } = await ensureImportVendorAndCategory(
                        locId, userId, row.category || "Imported", ledger, sectionId
                    );
                    const product = await upsertProductAtLocation({
                        locationId: locId,
                        name: itemName,
                        sku: row.sku,
                        price: row.amount,
                        stock: null,
                        categoryId,
                        vendor,
                        userId,
                        counters,
                        ledger,
                        sectionId,
                    });
                    const total = Number(row.amount) || 0;
                    const receiptNumber = Number(String(row.receipt || "").replace(/\D/g, ""))
                        || await nextSequence("retailReceipt", 1000);
                    const method = paymentMethodFromRow(row);
                    await Sale.create({
                        _id: await ledger.willCreate("Sale", sectionId),
                        locationId: locId,
                        receiptNumber,
                        items: [{
                            productId: product._id,
                            name: itemName,
                            categoryId,
                            vendorId: vendor._id,
                            vendorName: vendor.name,
                            unitPrice: total,
                            qty: 1,
                            trackedStock: false,
                            commissionPercent: 100,
                            lineTotal: total,
                            gymShare: total,
                            vendorShare: 0,
                        }],
                        subtotal: total,
                        discount: 0,
                        total,
                        gymShare: total,
                        vendorShare: 0,
                        paymentMethod: method,
                        memberName: row.name || "",
                        note: "Migration import",
                        cashier: userId,
                        status: "completed",
                        createdAt: row.date ? new Date(row.date) : undefined,
                    });
                    counters.createdSales += 1;
                }
            } catch (err) {
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: err.message || "Sale create failed",
                });
            }
            await markRowApplied(jobId, sectionId, row.line);
            await heartbeat(jobId, {
                sectionIndex: sectionOrdinal,
                rowIndex: i + 1,
                processedRows: jobFields.processedRows,
            });
        }
        return;
    }

    // members / contracts / dropins / sales_ledger
    for (let i = startRowIndex; i < rows.length; i += 1) {
        const row = rows[i];
        if (await wasRowApplied(jobId, sectionId, row.line)) {
            jobFields.processedRows += 1;
            continue;
        }
        jobFields.processedRows += 1;

        if (row.status === "needs_review" || row.status === "error") {
            rememberError(jobFields, {
                line: row.line, name: row.name, phone: row.phone, sectionId,
                reason: (row.issues && row.issues[0]) || "Row still needs review",
            });
            await markRowApplied(jobId, sectionId, row.line);
            continue;
        }

        const locationObjectId = await resolveLocationForRow(row, locationByKey, fallbackLocation);
        const rowAssignee = await resolveRowAssignee(
            row, assigneeId, salesmanCache, jobFields, sectionId
        );
        const rowCoach = await resolveRowCoach(
            row, coachCache, jobFields, sectionId
        );

        try {
            const kind = section.entityType === "dropins" ? "dropin"
                : section.entityType === "members" ? "guest"
                    : section.entityType === "contracts" ? "membership"
                        : (row.offerKind || "unknown");

            if (kind === "dropin") {
                const member = await upsertMember({
                    row, assigneeId: rowAssignee, coachId: rowCoach, locationObjectId, userId, capacity, counters, jobFields, sectionId, ledger,
                });
                await createDropInRow(member, {
                    row, locationObjectId, userId, counters, jobFields, sectionId, ledger,
                });
            } else if (kind === "membership" || kind === "session_pack" || kind === "deposit") {
                const member = await upsertMember({
                    row, assigneeId: rowAssignee, coachId: rowCoach, locationObjectId, userId, capacity, counters, jobFields, sectionId, ledger,
                });
                if (!member) {
                    await markRowApplied(jobId, sectionId, row.line);
                    continue;
                }
                const pkgId = row.packageKey ? packageByKey.get(row.packageKey) : null;
                if (!pkgId && kind !== "deposit") {
                    rememberError(jobFields, {
                        line: row.line, name: row.name, phone: row.phone, sectionId,
                        reason: "No package mapping for this offer",
                    });
                } else if (!pkgId && kind === "deposit") {
                    rememberError(jobFields, {
                        line: row.line, name: row.name, phone: row.phone, sectionId,
                        reason: "Deposit needs a package mapping for list price",
                    });
                } else {
                    await attachSubscription(member, {
                        packageId: pkgId,
                        row: { ...row, offerKind: kind === "deposit" ? "deposit" : row.offerKind },
                        assigneeId: rowAssignee,
                        coachId: rowCoach,
                        userId,
                        counters,
                        capacity,
                        locationObjectId,
                        ledger,
                        sectionId,
                    });
                }
            } else {
                const member = await upsertMember({
                    row, assigneeId: rowAssignee, coachId: rowCoach, locationObjectId, userId, capacity, counters, jobFields, sectionId, ledger,
                });
                if (!member) jobFields.skippedCount += 1;
            }
        } catch (err) {
            rememberError(jobFields, {
                line: row.line, name: row.name, phone: row.phone, sectionId,
                reason: err.message || "Could not import row",
            });
        }

        await markRowApplied(jobId, sectionId, row.line);
        if (i % 5 === 0) {
            await heartbeat(jobId, {
                sectionIndex: sectionOrdinal,
                rowIndex: i + 1,
                processedRows: jobFields.processedRows,
                ...Object.fromEntries(Object.entries(counters)),
                skippedCount: jobFields.skippedCount,
                errorCount: jobFields.errorCount,
                rowErrors: jobFields.rowErrors,
            });
        }
    }
}

async function runMigrationJob(jobId, draftId, tenantId, { resume = false } = {}) {
    await runWithTenant({ tenantId: String(tenantId) }, async () => {
        const job = await MigrationJob.findById(jobId);
        const draft = await MigrationDraft.findById(draftId);
        if (!job || !draft) return;

        const counters = {
            createdMembers: job.createdMembers || 0,
            updatedMembers: job.updatedMembers || 0,
            createdSubscriptions: job.createdSubscriptions || 0,
            createdDropIns: job.createdDropIns || 0,
            createdPackages: job.createdPackages || 0,
            createdLocations: job.createdLocations || 0,
            createdStaff: job.createdStaff || 0,
            createdProducts: job.createdProducts || 0,
            createdSales: job.createdSales || 0,
            createdSessions: job.createdSessions || 0,
        };
        const jobFields = {
            errorCount: job.errorCount || 0,
            rowErrors: [...(job.rowErrors || [])],
            skippedCount: job.skippedCount || 0,
            processedRows: job.processedRows || 0,
        };

        try {
            await heartbeat(jobId, { stage: resume ? "Resuming import" : "Importing sections" });

            const sections = [];
            const rawSections = (draft.sections?.length
                ? draft.sections
                : [{
                    id: "legacy",
                    include: true,
                    entityType: "sales_ledger",
                    rows: draft.rows || [],
                    branchMap: draft.branchMap || [],
                    packageMap: draft.packageMap || [],
                }]).filter((s) => s.include !== false && s.status !== "excluded" && s.entityType !== "unknown");

            for (const s of rawSections) {
                const plain = typeof s.toObject === "function" ? s.toObject() : { ...s };
                if (!plain.rows?.length) {
                    plain.rows = await loadSectionRows(draft._id, plain.id);
                }
                sections.push(plain);
            }

            const ordered = [...sections].sort((a, b) => {
                const ai = COMMIT_ORDER.indexOf(a.entityType);
                const bi = COMMIT_ORDER.indexOf(b.entityType);
                return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
            });

            const fallbackLocation = await Location.findOne({}).sort({ createdAt: 1 }).select("_id").lean();
            const assigneeId = draft.assigneeUserId || null;
            const capacity = await remainingCapacity(getTenantId(), "maxMembers");
            const locationByKey = new Map();
            const packageByKey = new Map();
            const salesmanCache = new Map();
            const coachCache = new Map();
            // Only jobs started with a ledger can be undone (older ones have no record).
            const ledger = createImportLedger(job.ledgerVersion >= 1 ? job._id : null);

            const startSection = resume ? (job.sectionIndex || 0) : 0;

            for (let si = startSection; si < ordered.length; si += 1) {
                const section = ordered[si];
                const startRowIndex = (resume && si === startSection) ? (job.rowIndex || 0) : 0;

                await heartbeat(jobId, {
                    stage: `Importing ${section.entityType} (${section.sheetName})`,
                    sectionIndex: si,
                    rowIndex: startRowIndex,
                    processedRows: jobFields.processedRows,
                    ...Object.fromEntries(Object.entries(counters)),
                    skippedCount: jobFields.skippedCount,
                    errorCount: jobFields.errorCount,
                    rowErrors: jobFields.rowErrors,
                });

                await processSection(section, {
                    assigneeId,
                    userId: draft.createdBy,
                    capacity,
                    counters,
                    jobFields,
                    locationByKey,
                    packageByKey,
                    fallbackLocation,
                    salesmanCache,
                    coachCache,
                    jobId,
                    draftId: draft._id,
                    sectionOrdinal: si,
                    startRowIndex,
                    ledger,
                });
            }

            await MigrationJob.updateOne({ _id: jobId }, {
                $set: {
                    status: "completed",
                    stage: "Finished",
                    finishedAt: new Date(),
                    processedRows: jobFields.processedRows,
                    createdMembers: counters.createdMembers,
                    updatedMembers: counters.updatedMembers,
                    createdSubscriptions: counters.createdSubscriptions,
                    createdDropIns: counters.createdDropIns,
                    createdPackages: counters.createdPackages,
                    createdLocations: counters.createdLocations,
                    createdStaff: counters.createdStaff,
                    createdProducts: counters.createdProducts,
                    createdSales: counters.createdSales,
                    createdSessions: counters.createdSessions,
                    skippedCount: jobFields.skippedCount,
                    errorCount: jobFields.errorCount,
                    rowErrors: jobFields.rowErrors,
                    heartbeatAt: new Date(),
                },
            });

            await MigrationDraft.updateOne(
                { _id: draftId },
                { $set: { status: "committed", jobId } }
            );

            try {
                await writeAudit({
                    action: "migration_imported",
                    actor: draft.createdBy,
                    targetType: "other",
                    targetId: String(draftId),
                    meta: { fileName: draft.fileName, ...counters, errors: jobFields.errorCount },
                });
            } catch (auditErr) {
                logger.warn("migration audit failed", { error: auditErr.message });
            }

            invalidateTenantCache(getTenantId(), "members", "revenue", "contracts", "packages");
        } catch (err) {
            logger.error("migration job failed", { jobId: String(jobId), error: err.message });
            await MigrationJob.updateOne({ _id: jobId }, {
                $set: {
                    status: "failed",
                    stage: "Failed",
                    finishedAt: new Date(),
                    errorMessage: err.message || "Migration failed",
                    processedRows: jobFields.processedRows,
                    errorCount: jobFields.errorCount,
                    rowErrors: jobFields.rowErrors,
                    heartbeatAt: new Date(),
                },
            });
            await MigrationDraft.updateOne({ _id: draftId }, { $set: { status: "review" } });
        }
    });
}

function startMigrationJob(jobId, draftId, tenantId, opts = {}) {
    setImmediate(() => {
        runMigrationJob(jobId, draftId, tenantId, opts).catch((err) => {
            logger.error("migration job crashed", { error: err.message });
        });
    });
}

/**
 * On boot: resume jobs with stale heartbeat, fail only those with no draft.
 */
async function resumeStaleMigrationJobs() {
    // Async ALS callbacks: sync () => Model.find() returns a thenable and
    // exits tenantStorage.run before Mongoose executes the query.
    const cutoff = new Date(Date.now() - HEARTBEAT_STALE_MS);
    const stale = await runAsPlatform(async () =>
        MigrationJob.find({
            status: "processing",
            $or: [
                { heartbeatAt: { $lte: cutoff } },
                { heartbeatAt: null },
            ],
        }).select("_id draftId tenantId sectionIndex rowIndex").lean()
    );

    for (const job of stale) {
        if (!job.draftId) {
            await runWithTenant({ tenantId: String(job.tenantId) }, async () => {
                await MigrationJob.updateOne({ _id: job._id }, {
                    $set: {
                        status: "failed",
                        stage: "Interrupted",
                        errorMessage: "Server restarted while this import was running. Please confirm the draft again.",
                    },
                });
            });
            continue;
        }
        const draft = await runWithTenant({ tenantId: String(job.tenantId) }, async () =>
            MigrationDraft.findById(job.draftId).select("_id status").lean()
        );
        if (!draft) {
            await runWithTenant({ tenantId: String(job.tenantId) }, async () => {
                await MigrationJob.updateOne({ _id: job._id }, {
                    $set: {
                        status: "failed",
                        stage: "Interrupted",
                        errorMessage: "Draft missing after restart.",
                    },
                });
            });
            continue;
        }
        logger.info("migration", "Resuming stale migration job", { jobId: String(job._id) });
        startMigrationJob(job._id, job.draftId, job.tenantId, { resume: true });
    }
}

/** @deprecated Prefer resumeStaleMigrationJobs — kept for boot compatibility */
async function failInterruptedMigrations() {
    await resumeStaleMigrationJobs();
}

module.exports = {
    presentMigrationJob,
    startMigrationJob,
    runMigrationJob,
    failInterruptedMigrations,
    resumeStaleMigrationJobs,
    namesSoftMatch,
    findOrCreateCoHolder,
    NO_PHONE,
};

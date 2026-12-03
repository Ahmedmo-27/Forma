const mongoose = require("mongoose");
const crypto = require("crypto");
const Member = require("../../models/Member");
const Package = require("../../models/Package");
const Location = require("../../models/Location");
const DropIn = require("../../models/DropIn");
const User = require("../../models/User");
const Product = require("../../models/Product");
const ProductCategory = require("../../models/ProductCategory");
const Vendor = require("../../models/Vendor");
const Sale = require("../../models/Sale");
const ClassModel = require("../../models/Class");
const ClassCategory = require("../../models/ClassCategory");
const MigrationDraft = require("../../models/MigrationDraft");
const MigrationJob = require("../../models/MigrationJob");
const { runWithTenant, getTenantId } = require("../../context/tenantContext");
const { nextSystemId, nextMemberId, nextSubscriptionId, nextSequence } = require("../../utils/sequence");
const { generateBarcode } = require("../../utils/barcodeHelper");
const { buildPackageSnapshot } = require("../../utils/packageSnapshot");
const { calcEndDate, formatPackageDuration } = require("../../utils/packageDuration");
const { normalizeMigrationPhone } = require("./phoneNormalize");
const { remainingCapacity } = require("../planLimitService");
const { writeAudit } = require("../../utils/audit");
const { invalidateTenantCache } = require("../../utils/cacheInvalidator");
const { COMMIT_ORDER } = require("./entityRegistry");
const { hashPassword, normalizeEmail } = require("../../utils/passwordUtils");
const logger = require("../../utils/logger");

const MAX_STORED_ERRORS = 40;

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
            classes: job.createdClasses || 0,
            skipped: job.skippedCount || 0,
            errors: job.errorCount || 0,
            created: (job.createdMembers || 0)
                + (job.createdSubscriptions || 0)
                + (job.createdDropIns || 0)
                + (job.createdStaff || 0)
                + (job.createdProducts || 0)
                + (job.createdSales || 0)
                + (job.createdClasses || 0),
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

async function ensureLocations(branchMap, counters) {
    const resolved = new Map();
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
            const seq = await nextSequence("locationId", 1);
            const locationId = `LOC-${String(seq).padStart(3, "0")}`;
            const created = await Location.create({ name, locationId });
            counters.createdLocations += 1;
            resolved.set(entry.key, String(created._id));
        }
    }
    return resolved;
}

async function ensurePackages(packageMap, userId, counters) {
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
            const doc = await Package.create({
                name: entry.label || "Imported package",
                duration,
                price: Number(parsed.price) || 0,
                freezeLimitDays: Number(parsed.freezeDays) || 0,
                accessType: isSessions ? "sessions" : "unlimited",
                sessionLimit: isSessions ? (Number(parsed.sessionLimit) || 0) : 0,
                isShared: Boolean(parsed.shared),
                sharedMemberCount: parsed.shared ? Math.max(2, Number(parsed.sharedMemberCount) || 2) : 2,
                free_pt_sessions: Number(parsed.ptSessions) || 0,
                description: `Auto-created from migration: ${entry.key}`,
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

async function upsertMember({
    row, assigneeId, locationObjectId, userId, capacity, counters, jobFields, sectionId,
}) {
    const phoneInfo = normalizeMigrationPhone(row.phone || row.phoneKey);
    const phoneKey = phoneInfo.phoneKey || row.phoneKey;
    if (!phoneKey) {
        rememberError(jobFields, {
            line: row.line, name: row.name, phone: row.phone, sectionId,
            reason: "Invalid phone number",
        });
        return null;
    }

    let member = await findMemberByPhoneKey(phoneKey);
    if (member) {
        let dirty = false;
        if (!member.assignedSales && assigneeId) {
            member.assignedSales = assigneeId;
            dirty = true;
        }
        if (locationObjectId && !member.locationId) {
            member.locationId = locationObjectId;
            member.locationIds = [locationObjectId];
            dirty = true;
        }
        if (dirty) await member.save();
        counters.updatedMembers += 1;
        return member;
    }

    if (capacity && capacity.remaining <= 0) {
        rememberError(jobFields, {
            line: row.line, name: row.name, phone: row.phone, sectionId,
            reason: `Plan limit of ${capacity.max} members reached.`,
        });
        return null;
    }

    const systemId = await nextSystemId();
    member = await Member.create({
        systemId,
        name: row.name,
        phones: phoneInfo.display || row.phone,
        phoneKey,
        photo: null,
        status: "guest",
        isMember: false,
        source: row.source || "data entry",
        gender: /^(male|m|ذكر)$/i.test(row.gender || "") ? "male"
            : /^(female|f|انثى|أنثى)$/i.test(row.gender || "") ? "female"
                : undefined,
        assignedSales: assigneeId || null,
        locationId: locationObjectId || null,
        locationIds: locationObjectId ? [locationObjectId] : [],
        createdBy: userId,
    });
    counters.createdMembers += 1;
    if (capacity) capacity.remaining -= 1;
    return member;
}

async function attachSubscription(member, {
    packageId, row, assigneeId, userId, counters,
}) {
    const pkg = await Package.findById(packageId);
    if (!pkg) return;

    const start = row.date ? new Date(row.date) : new Date();
    if (Number.isNaN(start.getTime())) start.setTime(Date.now());
    const endDate = row.endDate ? new Date(row.endDate) : calcEndDate(start, pkg.duration);
    const snapshot = buildPackageSnapshot(pkg);
    const pricePaid = Number(row.amount != null ? row.amount : pkg.price) || 0;
    const subscriptionId = await nextSubscriptionId();

    if (!member.memberId) {
        member.memberId = await nextMemberId();
        member.barcode = generateBarcode(member.memberId);
    }
    member.isMember = true;
    member.status = "active";
    if (assigneeId) member.assignedSales = assigneeId;

    member.subscriptions.push({
        subscriptionId,
        package: pkg._id,
        packageSnapshot: snapshot,
        startDate: start,
        endDate,
        pricePaid,
        discountPercent: 0,
        sessionsUsed: 0,
        subscriptionStatus: "active",
        reviewStatus: "accepted",
        isRenewal: false,
        isUpgrade: false,
        createdBy: userId,
        approvedBy: userId,
        salesManager: assigneeId || null,
    });

    if (row.offerRaw || row.otherNames?.length) {
        const noteParts = [];
        if (row.offerRaw) noteParts.push(row.offerRaw);
        if (row.otherNames?.length) noteParts.push(`Shared with: ${row.otherNames.join(", ")}`);
        member.userlog.push({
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
}) {
    if (!locationObjectId) {
        rememberError(jobFields, {
            line: row.line, name: row.name, phone: row.phone, sectionId,
            reason: "Drop-in needs a branch/location",
        });
        return;
    }
    const amount = Number(row.amount) || 0;
    const method = ["cash", "card", "wallet"].includes(row.paymentMethod) ? row.paymentMethod : "cash";
    const createdAt = row.date ? new Date(row.date) : new Date();

    await DropIn.create({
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
        createdAt,
        updatedAt: createdAt,
    });
    counters.createdDropIns += 1;
}

async function ensureImportVendorAndCategory(locationObjectId, userId) {
    let category = await ProductCategory.findOne({ name: "Imported" }).lean();
    if (!category) {
        category = await ProductCategory.create({
            name: "Imported",
            section: "retail",
            sortOrder: 999,
            active: true,
        });
    }
    let vendor = await Vendor.findOne({ locationId: locationObjectId, name: "Imported" }).lean();
    if (!vendor) {
        vendor = await Vendor.create({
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

async function processSection(section, ctx) {
    const {
        assigneeId, userId, capacity, counters, jobFields,
        locationByKey, packageByKey, fallbackLocation,
    } = ctx;
    const sectionId = section.id;
    const rows = (section.rows || []).filter((r) => r.include !== false && r.status !== "excluded");

    // Merge section maps into shared maps
    const locMap = await ensureLocations(section.branchMap, counters);
    for (const [k, v] of locMap) locationByKey.set(k, v);
    const pkgMap = await ensurePackages(section.packageMap, userId, counters);
    for (const [k, v] of pkgMap) packageByKey.set(k, v);

    if (section.entityType === "locations") {
        for (const row of rows) {
            jobFields.processedRows += 1;
            // already created via branchMap
        }
        return;
    }

    if (section.entityType === "packages") {
        for (const row of rows) {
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
                        price: row.amount,
                    },
                }], userId, counters);
                for (const [k, v] of created) packageByKey.set(k, v);
            }
        }
        return;
    }

    if (section.entityType === "staff") {
        for (const row of rows) {
            jobFields.processedRows += 1;
            try {
                const email = normalizeEmail(row.email);
                if (!email) {
                    rememberError(jobFields, {
                        line: row.line, name: row.name, sectionId, reason: "Missing email",
                    });
                    continue;
                }
                const existing = await User.findOne({ email }).select("_id").lean();
                if (existing) {
                    jobFields.skippedCount += 1;
                    continue;
                }
                const role = row.role && [
                    "Owner", "General Manager", "Receptionist", "Coach", "Head Coach",
                    "Accountant", "Sales", "Sales Manager", "Retail",
                ].includes(row.role) ? row.role : "Sales";
                const temp = crypto.randomBytes(12).toString("hex") + "Aa1!";
                const username = String(email.split("@")[0] || "staff")
                    .toLowerCase()
                    .replace(/[^a-z0-9._-]/g, "")
                    .slice(0, 32) || "staff";
                await User.create({
                    name: row.name || email,
                    email,
                    username: `${username}_${crypto.randomBytes(2).toString("hex")}`,
                    password: await hashPassword(temp),
                    role,
                    mobile_number: row.phone || "",
                });
                counters.createdStaff += 1;
            } catch (err) {
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: err.message || "Staff create failed",
                });
            }
        }
        return;
    }

    if (section.entityType === "classes") {
        for (const row of rows) {
            jobFields.processedRows += 1;
            try {
                let categoryId = null;
                if (row.category) {
                    let cat = await ClassCategory.findOne({
                        name: new RegExp(`^${row.category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
                    });
                    if (!cat) {
                        cat = await ClassCategory.create({
                            name: row.category,
                            createdBy: userId,
                            isActive: true,
                        });
                    }
                    categoryId = cat._id;
                }
                const exists = await ClassModel.findOne({
                    name: new RegExp(`^${String(row.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
                }).select("_id").lean();
                if (exists) {
                    jobFields.skippedCount += 1;
                    continue;
                }
                await ClassModel.create({
                    name: row.name,
                    categoryId,
                    defaultDurationMinutes: Number(row.duration) || 60,
                    defaultCapacity: Number(row.capacity) || 20,
                    isActive: true,
                });
                counters.createdClasses += 1;
            } catch (err) {
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: err.message || "Class create failed",
                });
            }
        }
        return;
    }

    if (section.entityType === "products") {
        const locId = fallbackLocation?._id;
        if (!locId) {
            for (const row of rows) {
                jobFields.processedRows += 1;
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: "No location for products",
                });
            }
            return;
        }
        const { categoryId, vendor } = await ensureImportVendorAndCategory(locId, userId);
        for (const row of rows) {
            jobFields.processedRows += 1;
            try {
                await Product.create({
                    locationId: locId,
                    name: row.name,
                    categoryId,
                    vendorId: vendor._id,
                    price: Number(row.amount) || 0,
                    sku: row.sku || "",
                    trackStock: row.stock != null,
                    stockQty: Number(row.stock) || 0,
                    active: true,
                    createdBy: userId,
                });
                counters.createdProducts += 1;
            } catch (err) {
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: err.message || "Product create failed",
                });
            }
        }
        return;
    }

    if (section.entityType === "retail_sales") {
        const locId = fallbackLocation?._id;
        if (!locId) {
            for (const row of rows) {
                jobFields.processedRows += 1;
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: "No location for retail sales",
                });
            }
            return;
        }
        const { categoryId, vendor } = await ensureImportVendorAndCategory(locId, userId);
        let product = await Product.findOne({ locationId: locId, name: "Imported sale item" });
        if (!product) {
            product = await Product.create({
                locationId: locId,
                name: "Imported sale item",
                categoryId,
                vendorId: vendor._id,
                price: 0,
                active: true,
                createdBy: userId,
            });
        }
        for (const row of rows) {
            jobFields.processedRows += 1;
            try {
                const total = Number(row.amount) || 0;
                const receiptNumber = Number(String(row.receipt || "").replace(/\D/g, ""))
                    || await nextSequence("retailReceipt", 1000);
                const method = ["cash", "card", "wallet"].includes(String(row.paymentMethod || "").toLowerCase())
                    ? String(row.paymentMethod).toLowerCase()
                    : "cash";
                await Sale.create({
                    locationId: locId,
                    receiptNumber,
                    items: [{
                        productId: product._id,
                        name: row.items || product.name,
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
            } catch (err) {
                rememberError(jobFields, {
                    line: row.line, name: row.name, sectionId, reason: err.message || "Sale create failed",
                });
            }
        }
        return;
    }

    // members / contracts / dropins / sales_ledger
    for (const row of rows) {
        jobFields.processedRows += 1;
        if (row.status === "needs_review" || row.status === "error") {
            rememberError(jobFields, {
                line: row.line, name: row.name, phone: row.phone, sectionId,
                reason: (row.issues && row.issues[0]) || "Row still needs review",
            });
            continue;
        }

        let locationObjectId = null;
        if (row.branchKey && locationByKey.has(row.branchKey)) {
            locationObjectId = new mongoose.Types.ObjectId(locationByKey.get(row.branchKey));
        } else if (fallbackLocation) {
            locationObjectId = fallbackLocation._id;
        }

        try {
            const kind = section.entityType === "dropins" ? "dropin"
                : section.entityType === "members" ? "guest"
                    : section.entityType === "contracts" ? "membership"
                        : (row.offerKind || "unknown");

            if (kind === "dropin") {
                const member = await upsertMember({
                    row, assigneeId, locationObjectId, userId, capacity, counters, jobFields, sectionId,
                });
                await createDropInRow(member, {
                    row, locationObjectId, userId, counters, jobFields, sectionId,
                });
            } else if (kind === "membership" || kind === "session_pack") {
                const member = await upsertMember({
                    row, assigneeId, locationObjectId, userId, capacity, counters, jobFields, sectionId,
                });
                if (!member) continue;
                const pkgId = row.packageKey ? packageByKey.get(row.packageKey) : null;
                if (!pkgId) {
                    rememberError(jobFields, {
                        line: row.line, name: row.name, phone: row.phone, sectionId,
                        reason: "No package mapping for this offer",
                    });
                    continue;
                }
                await attachSubscription(member, {
                    packageId: pkgId, row, assigneeId, userId, counters,
                });
            } else if (kind === "deposit") {
                const member = await upsertMember({
                    row, assigneeId, locationObjectId, userId, capacity, counters, jobFields, sectionId,
                });
                if (member) {
                    member.userlog.push({
                        type: "other",
                        text: `Migration deposit note: ${row.offerRaw || row.amount || ""}`,
                        createdBy: userId,
                    });
                    await member.save();
                }
            } else {
                const member = await upsertMember({
                    row, assigneeId, locationObjectId, userId, capacity, counters, jobFields, sectionId,
                });
                if (!member) jobFields.skippedCount += 1;
            }
        } catch (err) {
            rememberError(jobFields, {
                line: row.line, name: row.name, phone: row.phone, sectionId,
                reason: err.message || "Could not import row",
            });
        }
    }
}

async function runMigrationJob(jobId, draftId, tenantId) {
    await runWithTenant({ tenantId: String(tenantId) }, async () => {
        const job = await MigrationJob.findById(jobId);
        const draft = await MigrationDraft.findById(draftId);
        if (!job || !draft) return;

        const counters = {
            createdMembers: 0,
            updatedMembers: 0,
            createdSubscriptions: 0,
            createdDropIns: 0,
            createdPackages: 0,
            createdLocations: 0,
            createdStaff: 0,
            createdProducts: 0,
            createdSales: 0,
            createdClasses: 0,
        };
        const jobFields = {
            errorCount: 0,
            rowErrors: [],
            skippedCount: 0,
            processedRows: 0,
        };

        try {
            const sections = (draft.sections?.length
                ? draft.sections
                : [{
                    id: "legacy",
                    include: true,
                    entityType: "sales_ledger",
                    rows: draft.rows || [],
                    branchMap: draft.branchMap || [],
                    packageMap: draft.packageMap || [],
                }]).filter((s) => s.include !== false && s.status !== "excluded" && s.entityType !== "unknown");

            const ordered = [...sections].sort((a, b) => {
                const ai = COMMIT_ORDER.indexOf(a.entityType);
                const bi = COMMIT_ORDER.indexOf(b.entityType);
                return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
            });

            await MigrationJob.updateOne({ _id: jobId }, { $set: { stage: "Importing sections" } });

            const fallbackLocation = await Location.findOne({}).sort({ createdAt: 1 }).select("_id").lean();
            const assigneeId = draft.assigneeUserId || null;
            const capacity = await remainingCapacity(getTenantId(), "maxMembers");
            const locationByKey = new Map();
            const packageByKey = new Map();

            const ctx = {
                assigneeId,
                userId: draft.createdBy,
                capacity,
                counters,
                jobFields,
                locationByKey,
                packageByKey,
                fallbackLocation,
            };

            for (const section of ordered) {
                await MigrationJob.updateOne({ _id: jobId }, {
                    $set: {
                        stage: `Importing ${section.entityType} (${section.sheetName})`,
                        processedRows: jobFields.processedRows,
                        ...Object.fromEntries(
                            Object.entries(counters).map(([k, v]) => [k, v])
                        ),
                        skippedCount: jobFields.skippedCount,
                        errorCount: jobFields.errorCount,
                        rowErrors: jobFields.rowErrors,
                    },
                });
                await processSection(section, ctx);
            }

            await MigrationJob.updateOne({ _id: jobId }, {
                $set: {
                    status: "completed",
                    stage: "Finished",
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
                    createdClasses: counters.createdClasses,
                    skippedCount: jobFields.skippedCount,
                    errorCount: jobFields.errorCount,
                    rowErrors: jobFields.rowErrors,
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
                    errorMessage: err.message || "Migration failed",
                    processedRows: jobFields.processedRows,
                    errorCount: jobFields.errorCount,
                    rowErrors: jobFields.rowErrors,
                },
            });
            await MigrationDraft.updateOne({ _id: draftId }, { $set: { status: "review" } });
        }
    });
}

function startMigrationJob(jobId, draftId, tenantId) {
    setImmediate(() => {
        runMigrationJob(jobId, draftId, tenantId).catch((err) => {
            logger.error("migration job crashed", { error: err.message });
        });
    });
}

async function failInterruptedMigrations() {
    await MigrationJob.updateMany(
        { status: "processing" },
        {
            $set: {
                status: "failed",
                stage: "Interrupted",
                errorMessage: "Server restarted while this import was running. Please confirm the draft again.",
            },
        }
    );
}

module.exports = {
    presentMigrationJob,
    startMigrationJob,
    runMigrationJob,
    failInterruptedMigrations,
};

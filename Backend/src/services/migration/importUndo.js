const mongoose = require("mongoose");
const Member = require("../../models/Member");
const Package = require("../../models/Package");
const Location = require("../../models/Location");
const DropIn = require("../../models/DropIn");
const User = require("../../models/User");
const Product = require("../../models/Product");
const ProductCategory = require("../../models/ProductCategory");
const Vendor = require("../../models/Vendor");
const Sale = require("../../models/Sale");
const StockMovement = require("../../models/StockMovement");
const SessionModel = require("../../models/Session");
const SessionCategory = require("../../models/SessionCategory");
const SessionSlot = require("../../models/SessionSlot");
const SessionSeries = require("../../models/SessionSeries");
const SlotBooking = require("../../models/SlotBooking");
const MemberOrder = require("../../models/MemberOrder");
const MemberPortalAccount = require("../../models/MemberPortalAccount");
const WaitlistEntry = require("../../models/WaitlistEntry");
const SharedPackageGroup = require("../../models/SharedPackageGroup");
const PasswordSetupToken = require("../../models/PasswordSetupToken");
const MigrationJob = require("../../models/MigrationJob");
const MigrationDraft = require("../../models/MigrationDraft");
const MigrationAppliedRow = require("../../models/MigrationAppliedRow");
const ImportLedgerEntry = require("../../models/ImportLedgerEntry");
const { getTenantId } = require("../../context/tenantContext");
const { writeAudit } = require("../../utils/audit");
const { invalidateTenantCache } = require("../../utils/cacheInvalidator");
const { presentMigrationJob } = require("./commitRunner");
const logger = require("../../utils/logger");

const LIST_LIMIT = 10;
const MAX_CONFLICTS = 25;
/** An undo that has not finished after this long is treated as crashed and may be retried. */
const STALE_UNDO_MS = 15 * 60 * 1000;

/** Models in the order undo deletes them: dependants first, foundations last. */
const DELETE_ORDER = [
    "Sale",
    "DropIn",
    "Member",
    "Product",
    "Vendor",
    "ProductCategory",
    "Session",
    "SessionCategory",
    "User",
    "Package",
    "Location",
];

const MODELS = {
    Sale,
    DropIn,
    Member,
    Product,
    Vendor,
    ProductCategory,
    Session: SessionModel,
    SessionCategory,
    User,
    Package,
    Location,
};

function httpError(statusCode, message, extra = {}) {
    const error = new Error(message);
    error.statusCode = statusCode;
    Object.assign(error, extra);
    return error;
}

function ids(list) {
    return list.map((id) => new mongoose.Types.ObjectId(String(id)));
}

function draftFiles(draft) {
    if (!draft) return [];
    const sections = (draft.sections || []).filter(
        (s) => s.include !== false && s.status !== "excluded" && s.entityType !== "unknown"
    );
    if (!sections.length) return draft.fileName ? [{ name: draft.fileName, entityType: "" }] : [];
    return sections.map((s) => ({ name: s.sheetName || draft.fileName || "", entityType: s.entityType || "" }));
}

function presentUndoable(job, draft) {
    const base = presentMigrationJob(job);
    return {
        jobId: base.jobId,
        status: base.status,
        fileName: base.fileName,
        files: draftFiles(draft),
        createdAt: job.createdAt,
        finishedAt: job.finishedAt || job.updatedAt,
        summary: base.summary,
        undoStatus: job.undo?.status || null,
    };
}

/** The caller's own imports that can still be undone, newest first. */
async function listUndoableImports(userId) {
    const jobs = await MigrationJob.find({
        createdBy: userId,
        ledgerVersion: { $gte: 1 },
        status: { $in: ["completed", "failed"] },
        "undo.status": { $ne: "done" },
    })
        .sort({ createdAt: -1 })
        .limit(LIST_LIMIT)
        .lean();
    if (!jobs.length) return [];

    const drafts = await MigrationDraft.find({ _id: { $in: jobs.map((j) => j.draftId).filter(Boolean) } })
        .select("fileName sections.sheetName sections.entityType sections.include sections.status")
        .lean();
    const draftById = new Map(drafts.map((d) => [String(d._id), d]));
    return jobs.map((job) => presentUndoable(job, draftById.get(String(job.draftId))));
}

/** Group the job's not-yet-reverted ledger entries into what undo needs. */
function readLedger(entries) {
    const created = Object.fromEntries(DELETE_ORDER.map((model) => [model, []]));
    const touchedMembers = new Map();
    const pushes = [];
    const sharedSubscriptionIds = [];
    const jobSubscriptionIds = new Set();
    const jobUserlogIds = new Set();
    const docIds = new Set();

    for (const entry of entries) {
        if (entry.docId) docIds.add(String(entry.docId));
        if (entry.op === "create" && created[entry.model]) {
            created[entry.model].push(String(entry.docId));
        } else if (entry.op === "memberBefore") {
            touchedMembers.set(String(entry.docId), entry.before || { fields: {}, missing: [] });
        } else if (entry.op === "memberPush") {
            pushes.push(entry);
            for (const id of entry.subscriptionIds || []) jobSubscriptionIds.add(Number(id));
            for (const id of entry.userlogIds || []) jobUserlogIds.add(String(id));
        } else if (entry.op === "sharedGroup") {
            for (const id of entry.subscriptionIds || []) {
                sharedSubscriptionIds.push(Number(id));
                jobSubscriptionIds.add(Number(id));
            }
        }
    }
    return { created, touchedMembers, pushes, sharedSubscriptionIds, jobSubscriptionIds, jobUserlogIds, docIds };
}

function memberLabel(member) {
    return member.name || (member.systemId != null ? `#${member.systemId}` : String(member._id));
}

/**
 * Anything added to the imported records after the import ran.
 * Deleting through it would lose real data, so undo stops and lists it instead.
 */
async function findConflicts(ledger, { jobId, startedAt, finishedAt }) {
    const conflicts = [];
    const add = (reason, name = "") => {
        if (conflicts.length < MAX_CONFLICTS) conflicts.push({ reason, name });
    };

    // A newer import that is still in place changed the same records: its own
    // snapshot assumes this one happened, so it has to be undone first.
    if (ledger.docIds.size && jobId) {
        const newer = await ImportLedgerEntry.exists({
            jobId: { $ne: jobId },
            revertedAt: null,
            docId: { $in: ids([...ledger.docIds]) },
            createdAt: { $gt: startedAt },
        });
        if (newer) add("A newer import changed the same records. Undo it first.");
    }
    const { created, touchedMembers, jobSubscriptionIds, jobUserlogIds } = ledger;
    const jobSubs = [...jobSubscriptionIds];
    const createdMemberIds = ids(created.Member);
    const touchedMemberIds = ids([...touchedMembers.keys()]);

    // New members: only the import's own subscriptions and log rows may be on them.
    if (createdMemberIds.length) {
        const members = await Member.find({ _id: { $in: createdMemberIds } })
            .select("name systemId subscriptions.subscriptionId userlog._id pt_subscriptions._id")
            .lean();
        for (const member of members) {
            const extraSub = (member.subscriptions || []).some((s) => !jobSubscriptionIds.has(Number(s.subscriptionId)));
            const extraLog = (member.userlog || []).some((l) => !jobUserlogIds.has(String(l._id)));
            if (extraSub) add("Member has a subscription added after the import", memberLabel(member));
            else if (extraLog) add("Member has check-ins or notes added after the import", memberLabel(member));
            else if ((member.pt_subscriptions || []).length) add("Member has PT sessions added after the import", memberLabel(member));
        }

        const dropIns = await DropIn.find({
            memberId: { $in: createdMemberIds },
            _id: { $nin: ids(created.DropIn) },
        }).select("memberName").limit(MAX_CONFLICTS).lean();
        for (const d of dropIns) add("Member has a drop-in added after the import", d.memberName);

        const linked = [
            [SlotBooking, "memberId", "Member has a class booking"],
            [WaitlistEntry, "memberId", "Member is on a class waitlist"],
            [MemberOrder, "memberId", "Member has an app order"],
            [MemberPortalAccount, "member", "Member has a member-app account"],
        ];
        for (const [Model, field, reason] of linked) {
            const rows = await Model.find({ [field]: { $in: createdMemberIds } }).select(field).limit(MAX_CONFLICTS).lean();
            for (const row of rows) {
                const member = members.find((m) => String(m._id) === String(row[field]));
                add(reason, member ? memberLabel(member) : "");
            }
        }
    }

    // Members that existed before: only the import's changes may come after it.
    if (touchedMemberIds.length && finishedAt) {
        const members = await Member.find({ _id: { $in: touchedMemberIds } })
            .select("name systemId subscriptions.subscriptionId subscriptions.createdAt userlog._id userlog.createdAt")
            .lean();
        for (const member of members) {
            const laterSub = (member.subscriptions || []).some(
                (s) => !jobSubscriptionIds.has(Number(s.subscriptionId)) && s.createdAt && new Date(s.createdAt) > finishedAt
            );
            const laterLog = (member.userlog || []).some(
                (l) => !jobUserlogIds.has(String(l._id)) && l.createdAt && new Date(l.createdAt) > finishedAt
            );
            if (laterSub || laterLog) add("Existing member was changed after the import", memberLabel(member));
        }

        // Undo would take back the member ID the import gave them, breaking anything built on it since.
        const linkedLater = [
            [SlotBooking, "memberId", "Member has a class booking"],
            [WaitlistEntry, "memberId", "Member is on a class waitlist"],
            [MemberOrder, "memberId", "Member has an app order"],
            [MemberPortalAccount, "member", "Member has a member-app account"],
        ];
        for (const [Model, field, reason] of linkedLater) {
            const rows = await Model.find({ [field]: { $in: touchedMemberIds }, createdAt: { $gt: finishedAt } })
                .select(field).limit(MAX_CONFLICTS).lean();
            for (const row of rows) {
                const member = members.find((m) => String(m._id) === String(row[field]));
                add(reason, member ? memberLabel(member) : "");
            }
        }
    }

    const excludeMembers = [...createdMemberIds, ...touchedMemberIds];

    if (created.Package.length) {
        const rows = await Member.find({
            _id: { $nin: excludeMembers },
            subscriptions: { $elemMatch: { package: { $in: ids(created.Package) } } },
        }).select("name systemId").limit(MAX_CONFLICTS).lean();
        for (const m of rows) add("An imported package was sold to another member", memberLabel(m));
        const laterOnOurs = await Member.find({
            _id: { $in: excludeMembers },
            subscriptions: {
                $elemMatch: { package: { $in: ids(created.Package) }, subscriptionId: { $nin: jobSubs } },
            },
        }).select("name systemId").limit(MAX_CONFLICTS).lean();
        for (const m of laterOnOurs) add("An imported package was sold again after the import", memberLabel(m));
    }

    if (created.Location.length) {
        const locIds = ids(created.Location);
        const checks = [
            [Sale, { locationId: { $in: locIds }, _id: { $nin: ids(created.Sale) } }, "A sale was made at an imported branch"],
            [DropIn, { locationId: { $in: locIds }, _id: { $nin: ids(created.DropIn) } }, "A drop-in was made at an imported branch"],
            [Product, { locationId: { $in: locIds }, _id: { $nin: ids(created.Product) } }, "A product was added to an imported branch"],
            [Vendor, { locationId: { $in: locIds }, _id: { $nin: ids(created.Vendor) } }, "A vendor was added to an imported branch"],
            [SessionSlot, { locationId: { $in: locIds } }, "A class was scheduled at an imported branch"],
            [User, { allowedLocationIds: { $in: locIds }, _id: { $nin: ids(created.User) } }, "A staff member was given an imported branch"],
            [Member, { "userlog.locationId": { $in: locIds } }, "A member checked in at an imported branch"],
            [Member, {
                subscriptions: { $elemMatch: { locationId: { $in: locIds }, subscriptionId: { $nin: jobSubs } } },
            }, "A subscription was sold at an imported branch"],
        ];
        for (const [Model, filter, reason] of checks) {
            if (await Model.exists(filter)) add(reason);
        }
    }

    if (created.Product.length) {
        if (await Sale.exists({ "items.productId": { $in: ids(created.Product) }, _id: { $nin: ids(created.Sale) } })) {
            add("An imported product was sold after the import");
        }
        if (await StockMovement.exists({ productId: { $in: ids(created.Product) } })) {
            add("Stock of an imported product was changed after the import");
        }
    }
    if (created.ProductCategory.length
        && await Product.exists({ categoryId: { $in: ids(created.ProductCategory) }, _id: { $nin: ids(created.Product) } })) {
        add("A product was added to an imported category");
    }
    if (created.Vendor.length
        && await Product.exists({ vendorId: { $in: ids(created.Vendor) }, _id: { $nin: ids(created.Product) } })) {
        add("A product was added to an imported vendor");
    }
    if (created.Session.length) {
        const sessionIds = ids(created.Session);
        if (await SessionSlot.exists({ sessionId: { $in: sessionIds } })
            || await SessionSeries.exists({ sessionId: { $in: sessionIds } })) {
            add("An imported class was scheduled after the import");
        }
    }
    if (created.SessionCategory.length
        && await SessionModel.exists({ categoryId: { $in: ids(created.SessionCategory) }, _id: { $nin: ids(created.Session) } })) {
        add("A class was added to an imported class category");
    }

    if (created.User.length) {
        const userIds = ids(created.User);
        const signedIn = await PasswordSetupToken.find({ userId: { $in: userIds }, usedAt: { $ne: null } })
            .select("userId").lean();
        if (signedIn.length) {
            const users = await User.find({ _id: { $in: signedIn.map((t) => t.userId) } }).select("name email").lean();
            for (const u of users) add("Imported staff member has already set up their account", u.name || u.email);
        }
        const assigned = await Member.find({
            _id: { $nin: excludeMembers },
            $or: [{ assignedSales: { $in: userIds } }, { current_couch: { $in: userIds } }],
        }).select("name systemId").limit(MAX_CONFLICTS).lean();
        for (const m of assigned) add("A member was assigned to imported staff after the import", memberLabel(m));
    }

    return conflicts;
}

async function revertLedger(ledger) {
    const { created, touchedMembers, pushes, sharedSubscriptionIds } = ledger;
    const createdMembers = new Set(created.Member);
    const counts = {};

    if (sharedSubscriptionIds.length) {
        const res = await SharedPackageGroup.deleteMany({ "holders.subscriptionId": { $in: sharedSubscriptionIds } });
        counts.SharedPackageGroup = res.deletedCount || 0;
    }

    // Members that existed before: take the import's rows off, then restore their fields.
    for (const push of pushes) {
        if (createdMembers.has(String(push.docId))) continue;
        const pull = {};
        if (push.subscriptionIds?.length) pull.subscriptions = { subscriptionId: { $in: push.subscriptionIds.map(Number) } };
        if (push.userlogIds?.length) pull.userlog = { _id: { $in: push.userlogIds } };
        if (Object.keys(pull).length) await Member.updateOne({ _id: push.docId }, { $pull: pull });
    }
    for (const [memberId, before] of touchedMembers) {
        if (createdMembers.has(memberId)) continue;
        const update = {};
        if (before.fields && Object.keys(before.fields).length) update.$set = before.fields;
        if (before.missing?.length) update.$unset = Object.fromEntries(before.missing.map((f) => [f, ""]));
        if (Object.keys(update).length) await Member.updateOne({ _id: memberId }, update);
    }
    counts.membersRestored = [...touchedMembers.keys()].filter((id) => !createdMembers.has(id)).length;

    for (const model of DELETE_ORDER) {
        if (!created[model].length) continue;
        const res = await MODELS[model].deleteMany({ _id: { $in: ids(created[model]) } });
        counts[model] = res.deletedCount || 0;
    }
    if (created.User.length) {
        await PasswordSetupToken.deleteMany({ userId: { $in: ids(created.User) }, tenantId: getTenantId() });
    }
    return counts;
}

/**
 * Reverse one of the caller's imports. Throws 409 with `conflicts` when data
 * was added on top of the imported records after the import.
 */
async function undoImport(jobId, userId) {
    if (!mongoose.Types.ObjectId.isValid(jobId)) throw httpError(404, "Import not found");
    const job = await MigrationJob.findOne({ _id: jobId, createdBy: userId }).lean();
    if (!job) throw httpError(404, "Import not found");
    if (!(job.ledgerVersion >= 1)) {
        throw httpError(400, "This import was made before undo was available, so it cannot be undone.");
    }
    if (job.status === "processing") throw httpError(409, "This import is still running. Wait for it to finish.");
    if (job.undo?.status === "done") throw httpError(409, "This import was already undone.");
    if (await MigrationJob.exists({ status: "processing" })) {
        throw httpError(409, "An import is running for this gym. Wait for it to finish, then try again.");
    }

    const staleBefore = new Date(Date.now() - STALE_UNDO_MS);
    const locked = await MigrationJob.findOneAndUpdate(
        {
            _id: jobId,
            $or: [
                { "undo.status": { $in: [null, "failed"] } },
                { "undo.status": "running", "undo.startedAt": { $lt: staleBefore } },
            ],
        },
        { $set: { "undo.status": "running", "undo.startedAt": new Date(), "undo.by": userId, "undo.error": null } },
        { returnDocument: "after" }
    ).lean();
    if (!locked) throw httpError(409, "This import is already being undone.");

    try {
        const entries = await ImportLedgerEntry.find({ jobId, revertedAt: null }).lean();
        const ledger = readLedger(entries);
        const finishedAt = job.finishedAt ? new Date(job.finishedAt) : new Date(job.updatedAt);

        const conflicts = await findConflicts(ledger, {
            jobId: job._id,
            startedAt: new Date(job.createdAt),
            finishedAt,
        });
        if (conflicts.length) {
            await MigrationJob.updateOne({ _id: jobId }, { $set: { "undo.status": null, "undo.startedAt": null } });
            throw httpError(
                409,
                "Some imported records were used after the import. Remove those changes first, then undo again.",
                { conflicts }
            );
        }

        const counts = await revertLedger(ledger);
        await ImportLedgerEntry.updateMany({ jobId, revertedAt: null }, { $set: { revertedAt: new Date() } });
        await MigrationAppliedRow.deleteMany({ jobId });
        await MigrationJob.updateOne({ _id: jobId }, {
            $set: { "undo.status": "done", "undo.finishedAt": new Date() },
        });

        try {
            await writeAudit({
                action: "migration_undone",
                actor: userId,
                targetType: "other",
                targetId: String(job.draftId || jobId),
                meta: { jobId: String(jobId), fileName: job.fileName, ...counts },
            });
        } catch (auditErr) {
            logger.warn("migration undo audit failed", { error: auditErr.message });
        }
        invalidateTenantCache(getTenantId(), "members", "revenue", "contracts", "packages");
        return { jobId: String(jobId), undone: true, counts };
    } catch (error) {
        if (!error.conflicts) {
            logger.error("migration undo failed", { jobId: String(jobId), error: error.message });
            await MigrationJob.updateOne({ _id: jobId }, {
                $set: { "undo.status": "failed", "undo.error": error.message || "Undo failed" },
            });
        }
        throw error;
    }
}

module.exports = {
    listUndoableImports,
    undoImport,
    readLedger,
    findConflicts,
    revertLedger,
};

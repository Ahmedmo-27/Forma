const mongoose = require("mongoose");
const ImportLedgerEntry = require("../../models/ImportLedgerEntry");

/** Member fields an import can change on a member that already existed. */
const MEMBER_SNAPSHOT_FIELDS = [
    "isMember",
    "status",
    "memberId",
    "barcode",
    "assignedSales",
    "current_couch",
    "couch_subscription_status",
    "PT_sessions",
    "freezeDaysUsed",
    "invitationsUsed",
    "phones",
];

function snapshotMember(member) {
    const before = {};
    const missing = [];
    for (const field of MEMBER_SNAPSHOT_FIELDS) {
        const value = typeof member.get === "function" ? member.get(field) : member[field];
        if (value === undefined) missing.push(field);
        else before[field] = value;
    }
    return { fields: before, missing };
}

/**
 * Records what one import job writes, entry first, then the write itself.
 * `null` jobId gives a no-op recorder (used by callers outside an import).
 */
function createImportLedger(jobId) {
    if (!jobId) return noopLedger();
    const createdMembers = new Set();
    const snapshotted = new Set();

    async function wasCreatedByJob(memberId) {
        const key = String(memberId);
        if (createdMembers.has(key)) return true;
        // After a resume the in-memory set is empty: ask the ledger.
        const hit = await ImportLedgerEntry.findOne({
            jobId, op: "create", model: "Member", docId: memberId,
        }).select("_id").lean();
        if (hit) createdMembers.add(key);
        return Boolean(hit);
    }

    return {
        jobId,

        /** Reserve an _id for a document this import is about to create. */
        async willCreate(model, sectionId = "") {
            const docId = new mongoose.Types.ObjectId();
            await ImportLedgerEntry.create({ jobId, sectionId, op: "create", model, docId });
            if (model === "Member") createdMembers.add(String(docId));
            return docId;
        },

        /** Call before changing a member: snapshots it once if it existed before this import. */
        async beforeMemberChange(member, sectionId = "") {
            const key = String(member._id);
            if (snapshotted.has(key)) return;
            if (await wasCreatedByJob(member._id)) return;
            const already = await ImportLedgerEntry.findOne({
                jobId, op: "memberBefore", docId: member._id,
            }).select("_id").lean();
            snapshotted.add(key);
            if (already) return;
            await ImportLedgerEntry.create({
                jobId, sectionId, op: "memberBefore", model: "Member", docId: member._id,
                before: snapshotMember(member),
            });
        },

        /**
         * Call before saving subscriptions / userlog rows pushed onto a member.
         * Recorded for new members too: undo uses it to tell import rows from later activity.
         */
        async memberPush(member, { subscriptionIds = [], userlogIds = [] } = {}, sectionId = "") {
            await ImportLedgerEntry.create({
                jobId, sectionId, op: "memberPush", model: "Member", docId: member._id,
                subscriptionIds: subscriptionIds.filter((id) => id != null).map(Number),
                userlogIds,
            });
        },

        /** Call before creating a SharedPackageGroup for these holder subscriptions. */
        async sharedGroup(subscriptionIds, sectionId = "") {
            await ImportLedgerEntry.create({
                jobId, sectionId, op: "sharedGroup", model: "SharedPackageGroup",
                subscriptionIds: subscriptionIds.filter((id) => id != null).map(Number),
            });
        },
    };
}

function noopLedger() {
    return {
        jobId: null,
        async willCreate() { return new mongoose.Types.ObjectId(); },
        async beforeMemberChange() {},
        async memberPush() {},
        async sharedGroup() {},
    };
}

module.exports = {
    createImportLedger,
    MEMBER_SNAPSHOT_FIELDS,
    snapshotMember,
};

const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * One write an import made, so "Undo import" can reverse it.
 *
 * Entries are written BEFORE the write they describe (ids are generated up
 * front). A crash between the two leaves an entry pointing at nothing, which
 * undo treats as already gone.
 *
 * op:
 *  - "create"       a document the import created (model + docId) → deleted on undo
 *  - "memberBefore" an existing member the import changed → fields restored from `before`
 *  - "memberPush"   subscriptions / userlog rows pushed onto an existing member → pulled
 *  - "sharedGroup"  a SharedPackageGroup made for shared contracts (found by subscriptionIds)
 */
const importLedgerEntrySchema = new mongoose.Schema({
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: "MigrationJob", required: true },
    sectionId: { type: String, default: "" },
    op: {
        type: String,
        enum: ["create", "memberBefore", "memberPush", "sharedGroup"],
        required: true,
    },
    model: { type: String, required: true },
    docId: { type: mongoose.Schema.Types.ObjectId, default: null },
    before: { type: mongoose.Schema.Types.Mixed, default: null },
    subscriptionIds: { type: [Number], default: [] },
    userlogIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    revertedAt: { type: Date, default: null },
}, { timestamps: true });

importLedgerEntrySchema.plugin(tenantPlugin);
importLedgerEntrySchema.index({ tenantId: 1, jobId: 1, op: 1, model: 1 });
// Undo looks for newer imports that touched the same documents.
importLedgerEntrySchema.index({ tenantId: 1, docId: 1 });

module.exports = mongoose.model("ImportLedgerEntry", importLedgerEntrySchema);

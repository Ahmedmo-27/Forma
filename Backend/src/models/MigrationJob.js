const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const importErrorSchema = new mongoose.Schema({
    line: { type: Number, default: null },
    name: { type: String, default: "" },
    phone: { type: String, default: "" },
    sectionId: { type: String, default: "" },
    reason: { type: String, required: true },
}, { _id: false });

const migrationJobSchema = new mongoose.Schema({
    type: {
        type: String,
        enum: ["sales_sheet", "guest_csv"],
        default: "sales_sheet",
    },
    status: {
        type: String,
        enum: ["processing", "completed", "failed"],
        default: "processing",
    },
    stage: { type: String, default: "Validating" },
    fileName: { type: String, default: "" },
    draftId: { type: mongoose.Schema.Types.ObjectId, ref: "MigrationDraft", default: null },
    totalRows: { type: Number, default: 0 },
    processedRows: { type: Number, default: 0 },
    createdMembers: { type: Number, default: 0 },
    updatedMembers: { type: Number, default: 0 },
    createdSubscriptions: { type: Number, default: 0 },
    createdDropIns: { type: Number, default: 0 },
    createdPackages: { type: Number, default: 0 },
    createdLocations: { type: Number, default: 0 },
    createdStaff: { type: Number, default: 0 },
    createdProducts: { type: Number, default: 0 },
    createdSales: { type: Number, default: 0 },
    createdSessions: { type: Number, default: 0 },
    skippedCount: { type: Number, default: 0 },
    errorCount: { type: Number, default: 0 },
    rowErrors: { type: [importErrorSchema], default: [] },
    errorMessage: { type: String, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    assigneeUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    /** Resume cursor */
    sectionIndex: { type: Number, default: 0 },
    rowIndex: { type: Number, default: 0 },
    heartbeatAt: { type: Date, default: null },
    leaseOwner: { type: String, default: null },
    finishedAt: { type: Date, default: null },
    /** 1 = every write is recorded in ImportLedgerEntry, so the job can be undone. */
    ledgerVersion: { type: Number, default: 0 },
    undo: {
        status: { type: String, enum: [null, "running", "done", "failed"], default: null },
        startedAt: { type: Date, default: null },
        finishedAt: { type: Date, default: null },
        by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        error: { type: String, default: null },
    },
}, { timestamps: true });

migrationJobSchema.plugin(tenantPlugin);

migrationJobSchema.index(
    { tenantId: 1 },
    { unique: true, partialFilterExpression: { status: "processing" }, name: "one_processing_migration_per_tenant" }
);

module.exports = mongoose.model("MigrationJob", migrationJobSchema);

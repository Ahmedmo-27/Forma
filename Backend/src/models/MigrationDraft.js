const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const columnSchema = new mongoose.Schema({
    index: { type: Number, required: true },
    header: { type: String, default: null },
    role: { type: String, default: "ignore" },
    score: { type: Number, default: 0 },
    confidence: { type: String, enum: ["high", "medium", "low"], default: "low" },
    excluded: { type: Boolean, default: true },
    sampleValues: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { _id: false });

const branchMapSchema = new mongoose.Schema({
    sheetValue: { type: String, required: true },
    key: { type: String, required: true },
    action: { type: String, enum: ["match", "create", "ignore"], default: "create" },
    createName: { type: String, default: "" },
    locationId: { type: String, default: null },
}, { _id: false });

const packageMapSchema = new mongoose.Schema({
    key: { type: String, required: true },
    label: { type: String, default: "" },
    action: { type: String, enum: ["match", "create", "ignore"], default: "create" },
    packageId: { type: String, default: null },
    parsed: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { _id: false });

const rowSchema = new mongoose.Schema({
    line: { type: Number, required: true },
    include: { type: Boolean, default: true },
    status: {
        type: String,
        enum: ["ready", "needs_review", "excluded", "error"],
        default: "needs_review",
    },
    confidence: { type: String, enum: ["high", "medium", "low"], default: "medium" },
    issues: { type: [String], default: [] },
    name: { type: String, default: "" },
    otherNames: { type: [String], default: [] },
    phone: { type: String, default: "" },
    phoneKey: { type: String, default: "" },
    email: { type: String, default: "" },
    role: { type: String, default: "" },
    gender: { type: String, default: "" },
    source: { type: String, default: "" },
    statusValue: { type: String, default: "" },
    offerRaw: { type: String, default: "" },
    offerKind: { type: String, default: "unknown" },
    offer: { type: mongoose.Schema.Types.Mixed, default: {} },
    amount: { type: Number, default: null },
    branch: { type: String, default: "" },
    branchKey: { type: String, default: "" },
    date: { type: String, default: null },
    endDate: { type: String, default: null },
    salesman: { type: String, default: "" },
    packageKey: { type: String, default: null },
    paymentMethod: { type: String, default: "cash" },
    duration: { type: String, default: "" },
    freezeDays: { type: Number, default: 0 },
    sessionLimit: { type: Number, default: 0 },
    locationCode: { type: String, default: "" },
    sku: { type: String, default: "" },
    stock: { type: Number, default: null },
    category: { type: String, default: "" },
    receipt: { type: String, default: "" },
    items: { type: String, default: "" },
    capacity: { type: Number, default: 0 },
    raw: { type: mongoose.Schema.Types.Mixed, default: null },
}, { _id: false });

const sectionSchema = new mongoose.Schema({
    id: { type: String, required: true },
    sheetName: { type: String, default: "" },
    sheetIndex: { type: Number, default: 0 },
    startRow: { type: Number, default: 1 },
    endRow: { type: Number, default: 1 },
    detection: {
        type: String,
        enum: ["worksheet", "stacked_table", "mixed_rows"],
        default: "worksheet",
    },
    entityType: { type: String, default: "unknown" },
    entityConfidence: { type: String, enum: ["high", "medium", "low"], default: "low" },
    entityScore: { type: Number, default: 0 },
    include: { type: Boolean, default: true },
    status: {
        type: String,
        enum: ["ready", "needs_review", "excluded"],
        default: "needs_review",
    },
    columnMap: { type: mongoose.Schema.Types.Mixed, default: {} },
    columns: { type: [columnSchema], default: [] },
    branchMap: { type: [branchMapSchema], default: [] },
    packageMap: { type: [packageMapSchema], default: [] },
    /** Parsed rows may live in MigrationDraftRows chunks; keep empty or preview here. */
    rows: { type: [rowSchema], default: [] },
    rowsPreview: { type: [rowSchema], default: [] },
    sourceHeaders: { type: [mongoose.Schema.Types.Mixed], default: null },
    sourceRows: { type: [mongoose.Schema.Types.Mixed], default: [] },
    columnCount: { type: Number, default: 0 },
    roleBlocked: { type: Boolean, default: false },
    roleBlockReason: { type: String, default: "" },
    summary: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { _id: false });

const migrationDraftSchema = new mongoose.Schema({
    status: {
        type: String,
        enum: ["review", "confirmed", "committed", "cancelled"],
        default: "review",
    },
    fileName: { type: String, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    assigneeUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Legacy flat fields kept for older drafts (ignored when sections present)
    columnMap: { type: mongoose.Schema.Types.Mixed, default: {} },
    columns: { type: [columnSchema], default: [] },
    branchMap: { type: [branchMapSchema], default: [] },
    packageMap: { type: [packageMapSchema], default: [] },
    rows: { type: [rowSchema], default: [] },
    sections: { type: [sectionSchema], default: [] },
    summary: { type: mongoose.Schema.Types.Mixed, default: {} },
    globalSummary: { type: mongoose.Schema.Types.Mixed, default: {} },
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: "MigrationJob", default: null },
    expiresAt: {
        type: Date,
        default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
}, { timestamps: true });

migrationDraftSchema.plugin(tenantPlugin);
migrationDraftSchema.index({ tenantId: 1, createdBy: 1, createdAt: -1 });
migrationDraftSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("MigrationDraft", migrationDraftSchema);

const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const migrationAppliedRowSchema = new mongoose.Schema({
    jobId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "MigrationJob",
        required: true,
    },
    sectionId: { type: String, required: true },
    line: { type: Number, required: true },
    appliedAt: { type: Date, default: Date.now },
}, { timestamps: true });

migrationAppliedRowSchema.plugin(tenantPlugin);
migrationAppliedRowSchema.index(
    { tenantId: 1, jobId: 1, sectionId: 1, line: 1 },
    { unique: true }
);

module.exports = mongoose.model("MigrationAppliedRow", migrationAppliedRowSchema);

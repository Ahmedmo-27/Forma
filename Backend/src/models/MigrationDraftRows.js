const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const ROW_CHUNK_SIZE = 200;

const migrationDraftRowsSchema = new mongoose.Schema({
    draftId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "MigrationDraft",
        required: true,
    },
    sectionId: { type: String, required: true },
    chunkIndex: { type: Number, required: true, default: 0 },
    rows: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { timestamps: true });

migrationDraftRowsSchema.plugin(tenantPlugin);
migrationDraftRowsSchema.index(
    { tenantId: 1, draftId: 1, sectionId: 1, chunkIndex: 1 },
    { unique: true }
);

module.exports = mongoose.model("MigrationDraftRows", migrationDraftRowsSchema);
module.exports.ROW_CHUNK_SIZE = ROW_CHUNK_SIZE;

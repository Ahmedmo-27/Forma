const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * A physical access card (RFID / NFC) linked to a member. `code` is the UID or
 * number the reader sends, trimmed and upper-cased so the same card always
 * matches. A code belongs to one card per gym forever (a revoked card cannot be
 * re-issued to someone else by accident: issue a new card instead), and a
 * member holds at most one ACTIVE card at a time.
 */
const ACCESS_CARD_STATUSES = ["ACTIVE", "REVOKED"];

function normalizeCardCode(value) {
    return String(value ?? "").trim().replace(/\s+/g, "").toUpperCase();
}

const accessCardSchema = new mongoose.Schema(
    {
        code: { type: String, required: true, trim: true, uppercase: true, maxlength: 128 },
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        status: { type: String, enum: ACCESS_CARD_STATUSES, default: "ACTIVE" },
        issuedAt: { type: Date, default: Date.now },
        issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        revokedAt: { type: Date, default: null },
        revokedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        revokeReason: { type: String, trim: true, maxlength: 300, default: "" },
    },
    { timestamps: true }
);

accessCardSchema.plugin(tenantPlugin);
accessCardSchema.index({ tenantId: 1, code: 1 }, { unique: true });
accessCardSchema.index(
    { tenantId: 1, memberId: 1 },
    { unique: true, partialFilterExpression: { status: "ACTIVE" }, name: "one_active_card_per_member" }
);
accessCardSchema.index({ tenantId: 1, memberId: 1, issuedAt: -1 });

module.exports = mongoose.models.AccessCard || mongoose.model("AccessCard", accessCardSchema);
module.exports.ACCESS_CARD_STATUSES = ACCESS_CARD_STATUSES;
module.exports.normalizeCardCode = normalizeCardCode;

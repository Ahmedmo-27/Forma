const mongoose = require("mongoose");

/**
 * One-time password setup / reset tokens.
 * Intentionally WITHOUT tenantPlugin: public redeem must look the token up by hash
 * before a tenant AsyncLocalStorage context exists. Always set tenantId via
 * passwordSetupService.issueToken (required). Only the SHA-256 hash is stored.
 */
const passwordSetupTokenSchema = new mongoose.Schema(
    {
        tokenHash: { type: String, required: true, unique: true },
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", required: true },
        email: { type: String, required: true, lowercase: true, trim: true },
        purpose: { type: String, enum: ["invite", "reset"], required: true },
        expiresAt: { type: Date, required: true },
        usedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

passwordSetupTokenSchema.index({ userId: 1, usedAt: 1, purpose: 1 });
// Auto-delete expired tokens 7 days after expiresAt to keep a short audit window without unbounded growth.
passwordSetupTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

module.exports = mongoose.models.PasswordSetupToken
    || mongoose.model("PasswordSetupToken", passwordSetupTokenSchema);

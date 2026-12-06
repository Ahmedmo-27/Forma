const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * Member portal login, one per member.
 *
 * Kept apart from Member so the password hash never rides along in member
 * aggregates, exports or lean reads that staff screens use.
 *
 * Username is "<gym slug>.<memberId>", worked out at login, not stored, so a
 * member keeps the same login for as long as their member ID does.
 */
const memberPortalAccountSchema = new mongoose.Schema(
    {
        member: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Member",
            required: true,
        },
        passwordHash: { type: String, required: true },
        // Bumped on every new or changed password so older sessions stop working.
        tokenVersion: { type: Number, default: 0 },
        // True while the member still uses the password staff generated.
        mustChangePassword: { type: Boolean, default: true },
        issuedAt: { type: Date, default: null },
        issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        lastSentAt: { type: Date, default: null },
        passwordChangedAt: { type: Date, default: null },
        lastLoginAt: { type: Date, default: null },
        disabled: { type: Boolean, default: false },
    },
    { timestamps: true }
);

memberPortalAccountSchema.plugin(tenantPlugin);
memberPortalAccountSchema.index({ tenantId: 1, member: 1 }, { unique: true });

module.exports = mongoose.models.MemberPortalAccount
    || mongoose.model("MemberPortalAccount", memberPortalAccountSchema);

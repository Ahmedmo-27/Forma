const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * Per-tenant usage meters. Queried from tenant requests (auto-scoped) or
 * platform ops under runAsPlatform with an explicit tenantId filter/upsert.
 */
const tenantUsageSchema = new mongoose.Schema(
    {
        tenantId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Tenant",
            required: true,
            unique: true,
        },
        memberCount: {
            type: Number,
            default: 0,
        },
        staffCount: {
            type: Number,
            default: 0,
        },
        branchCount: {
            type: Number,
            default: 1,
        },
        storageBytes: {
            type: Number,
            default: 0,
        },
        monthlyWhatsAppMessages: {
            type: Number,
            default: 0,
        },
        lastActivityAt: {
            type: Date,
            default: null,
        },
        refreshedAt: {
            type: Date,
            default: Date.now,
        },
    },
    { timestamps: true }
);

tenantUsageSchema.plugin(tenantPlugin);

module.exports = mongoose.models.TenantUsage || mongoose.model("TenantUsage", tenantUsageSchema);

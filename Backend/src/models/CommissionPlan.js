const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * Reusable commission table. One flat rate, picked by target achievement, is
 * paid on the whole month's net sales. A tier runs up to the next tier's
 * minimum, so tiers cannot overlap or leave a gap.
 */
const commissionPlanSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 120 },
        basis: { type: String, enum: ["net_sales"], default: "net_sales" },
        tiers: [{
            _id: false,
            minAchievementPct: { type: Number, required: true, min: 0 },
            ratePct: { type: Number, required: true, min: 0, max: 100 },
        }],
    },
    { timestamps: true }
);

commissionPlanSchema.plugin(tenantPlugin);
commissionPlanSchema.index({ tenantId: 1, name: 1 }, { unique: true });

module.exports = mongoose.models.CommissionPlan || mongoose.model("CommissionPlan", commissionPlanSchema);

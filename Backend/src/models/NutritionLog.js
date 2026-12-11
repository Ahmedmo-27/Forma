const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * What a member ticked for one nutrition plan on one day (docs/COACHING_PLANS_PLAN.md §3.6). Written by the
 * member app; one document per member, plan and date (upsert). `date` is "YYYY-MM-DD", gym-local.
 */
const nutritionLogSchema = new mongoose.Schema(
    {
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        planId: { type: mongoose.Schema.Types.ObjectId, ref: "NutritionPlan", required: true },
        planVersion: { type: Number, required: true },
        dayTypeKey: { type: String, required: true },
        date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
        meals: {
            type: [new mongoose.Schema({
                mealIdx: { type: Number, min: 0, required: true },
                done: { type: Boolean, default: false },
                itemsDone: { type: [{ type: Number, min: 0 }], default: [] },
            }, { _id: false })],
            default: [],
        },
    },
    { timestamps: true }
);

nutritionLogSchema.plugin(tenantPlugin);
nutritionLogSchema.index({ tenantId: 1, memberId: 1, planId: 1, date: 1 }, { unique: true });
nutritionLogSchema.index({ tenantId: 1, memberId: 1, date: -1 });

module.exports = mongoose.models.NutritionLog || mongoose.model("NutritionLog", nutritionLogSchema);

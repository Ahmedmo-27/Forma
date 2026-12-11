const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const NutritionPlan = require("./NutritionPlan");

/**
 * A reusable nutrition plan shape, shared by every coach in the gym (docs/COACHING_PLANS_PLAN.md §5 C3).
 * `content` has exactly the shape of a plan's draft (targets, day types, meals, items with their snapshots),
 * so a new plan made from a template starts from the same numbers. The member is never stored here.
 */

// Reuse the plan's own content schema, so templates and plans can't drift apart.
const contentSchema = NutritionPlan.schema.path("draft").schema;

const nutritionTemplateSchema = new mongoose.Schema(
    {
        name: { type: String, trim: true, required: true, maxlength: 120 },
        description: { type: String, trim: true, maxlength: 500, default: "" },
        content: { type: contentSchema, default: () => ({}) },
        sourcePlanId: { type: mongoose.Schema.Types.ObjectId, ref: "NutritionPlan", default: null },
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

nutritionTemplateSchema.plugin(tenantPlugin);
nutritionTemplateSchema.index({ tenantId: 1, createdAt: -1 });
nutritionTemplateSchema.index({ tenantId: 1, createdBy: 1 });

module.exports = mongoose.models.NutritionTemplate || mongoose.model("NutritionTemplate", nutritionTemplateSchema);

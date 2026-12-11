const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { planLifecycleFields, applyPlanIndexes, PLAN_GOALS } = require("./coachingPlanSchemas");

/**
 * A coach's nutrition plan for one PT member (docs/COACHING_PLANS_PLAN.md §3.4).
 * `draft` is what the coach edits; `published` is the copy the member app shows (see coachingPlanSchemas.js).
 *
 * Snapshot rule: each item stores the food's per-100 g values and its computed nutrients when it was added, so
 * edits to the food database never silently change a plan.
 */

const DAY_MODES = ["same", "training_rest", "per_weekday"];

const targetsFields = {
    kcal: { type: Number, min: 0, max: 20000, default: null },
    proteinG: { type: Number, min: 0, max: 2000, default: null },
    carbsG: { type: Number, min: 0, max: 3000, default: null },
    fatG: { type: Number, min: 0, max: 1000, default: null },
    fiberG: { type: Number, min: 0, max: 500, default: null },
    waterL: { type: Number, min: 0, max: 20, default: null },
};
const targetsSchema = new mongoose.Schema(targetsFields, { _id: false });

const nutrientFields = {
    kcal: { type: Number, default: 0 },
    proteinG: { type: Number, default: 0 },
    carbsG: { type: Number, default: 0 },
    fatG: { type: Number, default: 0 },
    fiberG: { type: Number, default: 0 },
};

const itemFields = {
    foodKind: { type: String, enum: ["reference", "custom"], required: true },
    foodId: { type: mongoose.Schema.Types.ObjectId, required: true },
    nameSnapshot: { en: { type: String, default: null }, ar: { type: String, default: null } },
    per100gSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    quantity: { type: Number, min: 0, max: 100000, required: true }, // in `unitLabel`
    unitLabel: { type: String, trim: true, maxlength: 60, default: "g" }, // "g" or a serving name
    grams: { type: Number, min: 0, max: 100000, required: true },
    ...nutrientFields,
};

const alternativeSchema = new mongoose.Schema(itemFields, { _id: true });
const mealItemSchema = new mongoose.Schema(
    { ...itemFields, alternatives: { type: [alternativeSchema], default: [] } },
    { _id: true }
);

const mealSchema = new mongoose.Schema(
    {
        name: { type: String, trim: true, maxlength: 60, required: true },
        time: { type: String, trim: true, match: /^([01]\d|2[0-3]):[0-5]\d$/, default: null },
        notes: { type: String, trim: true, maxlength: 500, default: "" },
        items: { type: [mealItemSchema], default: [] },
    },
    { _id: true }
);

const dayTypeSchema = new mongoose.Schema(
    {
        key: { type: String, required: true, trim: true, maxlength: 40 }, // stable id
        name: { type: String, trim: true, maxlength: 60, required: true }, // "Every day", "Training", "Sat"
        weekdays: { type: [{ type: Number, min: 0, max: 6 }], default: [] },
        targets: { type: targetsSchema, default: null }, // overrides the plan targets when set
        meals: { type: [mealSchema], default: [] },
    },
    { _id: false }
);

const nutritionContentFields = {
    goal: { type: String, enum: PLAN_GOALS, default: "general" },
    targets: { type: targetsSchema, default: () => ({}) },
    tolerancePct: { type: Number, min: 0, max: 50, default: 5 },
    dayMode: { type: String, enum: DAY_MODES, default: "same" },
    dayTypes: { type: [dayTypeSchema], default: [] },
};

const nutritionPlanSchema = new mongoose.Schema(
    {
        ...planLifecycleFields(),
        draft: { type: new mongoose.Schema(nutritionContentFields, { _id: false }), default: () => ({}) },
        published: { type: new mongoose.Schema(nutritionContentFields, { _id: false }), default: null },
    },
    { timestamps: true }
);

nutritionPlanSchema.plugin(tenantPlugin);
applyPlanIndexes(nutritionPlanSchema);

module.exports = mongoose.models.NutritionPlan || mongoose.model("NutritionPlan", nutritionPlanSchema);
module.exports.DAY_MODES = DAY_MODES;

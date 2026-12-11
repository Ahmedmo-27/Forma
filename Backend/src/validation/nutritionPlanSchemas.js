const { z } = require("zod");

/**
 * Request bodies for /api/coaching/nutrition-plans (C3). Shapes follow models/NutritionPlan.js.
 * Item nutrients and snapshots are never taken from the client: services/coaching/nutritionPlans.js recomputes
 * them from the food database, so only the food reference, quantity and unit are accepted here.
 */

const LIMITS = { dayTypes: 7, mealsPerDay: 8, itemsPerMeal: 25, alternativesPerItem: 5 };
const PLAN_GOALS = ["hypertrophy", "fat_loss", "strength", "general", "endurance", "mobility"];
const DAY_MODES = ["same", "training_rest", "per_weekday"];
const ACTIVITY_LEVELS = ["sedentary", "light", "moderate", "active", "very_active"];

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const optionalObjectId = objectId.optional().nullable();
const nullableNumber = (max) => z.preprocess(
    (v) => (v === "" || v === undefined ? null : v),
    z.coerce.number().min(0).max(max).nullable()
);
const dateish = z.preprocess(
    (v) => (v === "" ? null : v),
    z.coerce.date().nullable().optional()
);

const targetsSchema = z.object({
    kcal: nullableNumber(20000).optional(),
    proteinG: nullableNumber(2000).optional(),
    carbsG: nullableNumber(3000).optional(),
    fatG: nullableNumber(1000).optional(),
    fiberG: nullableNumber(500).optional(),
    waterL: nullableNumber(20).optional(),
});

const itemBase = {
    _id: optionalObjectId,
    foodKind: z.enum(["reference", "custom"]),
    foodId: objectId,
    quantity: z.coerce.number().positive("Quantity must be more than 0").max(100000),
    unitLabel: z.string().trim().min(1).max(60).default("g"),
};

const alternativeSchema = z.object(itemBase);
const itemSchema = z.object({
    ...itemBase,
    alternatives: z.array(alternativeSchema).max(LIMITS.alternativesPerItem, `At most ${LIMITS.alternativesPerItem} alternatives per item`).default([]),
});

const mealSchema = z.object({
    _id: optionalObjectId,
    name: z.string().trim().min(1, "Meal name is required").max(60),
    time: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM").nullable().optional()),
    notes: z.string().trim().max(500).optional().default(""),
    items: z.array(itemSchema).max(LIMITS.itemsPerMeal, `At most ${LIMITS.itemsPerMeal} items per meal`).default([]),
});

const dayTypeSchema = z.object({
    key: z.string().trim().min(1).max(40),
    name: z.string().trim().min(1, "Day type name is required").max(60),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    targets: targetsSchema.nullable().optional(),
    meals: z.array(mealSchema).max(LIMITS.mealsPerDay, `At most ${LIMITS.mealsPerDay} meals per day type`).default([]),
});

/** dayMode rules: same → one day type; training_rest → "training" and "rest"; per_weekday → no weekday twice. */
function checkDayMode(content, ctx) {
    const { dayMode, dayTypes } = content;
    if (!dayMode || !dayTypes) return;
    const keys = dayTypes.map((d) => d.key);
    if (new Set(keys).size !== keys.length) {
        ctx.addIssue({ code: "custom", path: ["dayTypes"], message: "Day type keys must be unique" });
    }
    if (dayMode === "same" && dayTypes.length !== 1) {
        ctx.addIssue({ code: "custom", path: ["dayTypes"], message: "\"Same every day\" needs exactly one day type" });
    }
    if (dayMode === "training_rest") {
        const sorted = [...keys].sort().join(",");
        if (sorted !== "rest,training") {
            ctx.addIssue({ code: "custom", path: ["dayTypes"], message: "Training/rest mode needs exactly a \"training\" and a \"rest\" day type" });
        }
    }
    if (dayMode === "per_weekday") {
        const seen = new Set();
        for (const d of dayTypes) {
            for (const w of d.weekdays || []) {
                if (seen.has(w)) {
                    ctx.addIssue({ code: "custom", path: ["dayTypes"], message: "Each weekday can belong to only one day type" });
                    return;
                }
                seen.add(w);
            }
        }
    }
}

const contentSchema = z.object({
    goal: z.enum(PLAN_GOALS).optional(),
    targets: targetsSchema.optional(),
    tolerancePct: z.coerce.number().min(0).max(50).optional(),
    dayMode: z.enum(DAY_MODES).optional(),
    dayTypes: z.array(dayTypeSchema).max(LIMITS.dayTypes, `At most ${LIMITS.dayTypes} day types`).optional(),
}).superRefine((content, ctx) => {
    if ((content.dayMode && !content.dayTypes) || (!content.dayMode && content.dayTypes)) {
        ctx.addIssue({ code: "custom", path: ["dayMode"], message: "Send dayMode and dayTypes together" });
        return;
    }
    checkDayMode(content, ctx);
});

const metaSchema = z.object({
    title: z.string().trim().min(1, "Title is required").max(120).optional(),
    notes: z.string().trim().max(2000).optional(),
    startDate: dateish,
    endDate: dateish,
});

const createNutritionPlanSchema = z.object({
    memberId: objectId,
    title: z.string().trim().min(1, "Title is required").max(120),
    notes: z.string().trim().max(2000).optional().default(""),
    startDate: dateish,
    endDate: dateish,
    goal: z.enum(PLAN_GOALS).optional(),
    fromTemplateId: optionalObjectId,
    copyFromPlanId: optionalObjectId,
}).refine((b) => !(b.fromTemplateId && b.copyFromPlanId), { message: "Choose a template or a previous plan, not both", path: ["fromTemplateId"] });

const updateNutritionPlanSchema = z.object({
    meta: metaSchema.optional(),
    draft: contentSchema.optional(),
}).refine((b) => b.meta || b.draft, { message: "Nothing to save" });

const suggestTargetsSchema = z.object({
    memberId: optionalObjectId,
    weightKg: nullableNumber(400).optional(),
    heightCm: nullableNumber(260).optional(),
    age: nullableNumber(120).optional(),
    sex: z.enum(["male", "female"]).nullable().optional(),
    bodyFatPct: nullableNumber(80).optional(),
    bmrKcal: nullableNumber(6000).optional(),
    activity: z.enum(ACTIVITY_LEVELS).default("moderate"),
    goal: z.enum(PLAN_GOALS).default("general"),
});

const saveNutritionTemplateSchema = z.object({
    planId: objectId,
    name: z.string().trim().min(1, "Template name is required").max(120),
    description: z.string().trim().max(500).optional().default(""),
});

module.exports = {
    LIMITS,
    ACTIVITY_LEVELS,
    contentSchema,
    createNutritionPlanSchema,
    updateNutritionPlanSchema,
    suggestTargetsSchema,
    saveNutritionTemplateSchema,
};

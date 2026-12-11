const { z } = require("zod");

/**
 * Request bodies and queries for the member app coaching API (routes/memberCoachingRoutes.js).
 * docs/COACHING_PLANS_PLAN.md §5 C5–C6.
 */

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, "Invalid date");
const idx = z.number().int().min(0).max(999);
const nullableNumber = (min, max) => z.number().min(min).max(max).nullable().optional();

const todayQuerySchema = z.object({
    date: dateKey.optional(),
    dayKey: z.string().trim().min(1).max(40).optional(),
});

const historyQuerySchema = z.object({
    from: dateKey.optional(),
    to: dateKey.optional(),
});

const workoutLogSchema = z.object({
    planId: objectId,
    planVersion: z.number().int().min(1),
    dayKey: z.string().trim().min(1).max(40),
    date: dateKey,
    entries: z
        .array(
            z.object({
                exerciseIdx: idx,
                setIdx: idx,
                done: z.boolean().default(false),
                actualReps: nullableNumber(0, 1000),
                actualWeightKg: nullableNumber(0, 1000),
            })
        )
        .max(1000),
});

const nutritionLogSchema = z.object({
    planId: objectId,
    planVersion: z.number().int().min(1),
    dayTypeKey: z.string().trim().min(1).max(40),
    date: dateKey,
    meals: z
        .array(
            z.object({
                mealIdx: idx,
                done: z.boolean().default(false),
                itemsDone: z.array(idx).max(200).default([]),
            })
        )
        .max(50),
});

const measurementSchema = z.object({
    measuredAt: z.coerce.date().optional(),
    weightKg: z.number().min(20).max(400),
    skeletalMuscleMassKg: nullableNumber(0, 200),
    bodyFatMassKg: nullableNumber(0, 300),
    bodyFatPct: nullableNumber(0, 80),
    bmi: nullableNumber(5, 100),
    visceralFatLevel: nullableNumber(0, 60),
    bmrKcal: nullableNumber(0, 6000),
    totalBodyWaterL: nullableNumber(0, 150),
    proteinKg: nullableNumber(0, 100),
    mineralKg: nullableNumber(0, 50),
    inbodyScore: nullableNumber(0, 120),
    notes: z.string().trim().max(1000).optional(),
});

module.exports = {
    todayQuerySchema,
    historyQuerySchema,
    workoutLogSchema,
    nutritionLogSchema,
    measurementSchema,
};

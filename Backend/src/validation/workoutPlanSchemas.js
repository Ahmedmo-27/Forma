const { z } = require("zod");
const { PLAN_GOALS } = require("../models/coachingPlanSchemas");
const { SET_TYPES } = require("../models/WorkoutPlan");

/**
 * Request bodies for the workout plan builder (routes/workoutPlanRoutes.js).
 * Limits: at most 7 days, 20 exercises per day and 12 sets per exercise.
 */

const MAX_DAYS = 7;
const MAX_EXERCISES_PER_DAY = 20;
const MAX_SETS_PER_EXERCISE = 12;

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const emptyToNull = (v) => (v === "" || (typeof v === "string" && !v.trim()) ? null : v);
const nullableObjectId = z.preprocess(emptyToNull, objectId.nullable().optional());
const num = (min, max) => z.preprocess(emptyToNull, z.coerce.number().min(min).max(max).nullable().optional());
const int = (min, max) => z.preprocess(emptyToNull, z.coerce.number().int().min(min).max(max).nullable().optional());
const text = (max) => z.preprocess((v) => (v == null ? "" : v), z.string().trim().max(max));
const nullableText = (max) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional());
const date = z.preprocess(emptyToNull, z.coerce.date().nullable().optional());

const setSchema = z
    .object({
        type: z.enum(SET_TYPES).default("working"),
        reps: int(0, 500),
        repsMax: int(0, 500),
        durationSec: int(0, 36000),
        distanceM: num(0, 100000),
        targetWeightKg: num(0, 1000),
        targetRpe: num(1, 10),
    })
    .refine((s) => s.repsMax == null || s.reps == null || s.repsMax >= s.reps, {
        message: "The top of a rep range must be at least the bottom",
        path: ["repsMax"],
    });

const exerciseSchema = z.object({
    exerciseKind: z.enum(["reference", "custom"]),
    exerciseId: objectId,
    equipmentId: nullableObjectId,
    equipmentLabel: nullableText(120),
    supersetGroup: z.preprocess(emptyToNull, z.string().trim().regex(/^[A-Za-z]{1,3}$/, "Use letters, such as A").nullable().optional()),
    restSec: int(0, 3600),
    tempo: nullableText(20),
    notes: text(500),
    sets: z.array(setSchema).max(MAX_SETS_PER_EXERCISE, `At most ${MAX_SETS_PER_EXERCISE} sets per exercise`).default([]),
});

const daySchema = z.object({
    key: z.string().trim().min(1).max(40).regex(/^[\w-]+$/, "Invalid day key").optional(),
    name: z.string().trim().min(1, "Name the day").max(80),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]).transform((w) => [...new Set(w)].sort((a, b) => a - b)),
    notes: text(1000),
    exercises: z.array(exerciseSchema).max(MAX_EXERCISES_PER_DAY, `At most ${MAX_EXERCISES_PER_DAY} exercises per day`).default([]),
});

const workoutContentSchema = z
    .object({
        goal: z.enum(PLAN_GOALS).default("general"),
        days: z.array(daySchema).max(MAX_DAYS, `At most ${MAX_DAYS} days`).default([]),
    })
    .refine((c) => {
        const keys = c.days.map((d) => d.key).filter(Boolean);
        return new Set(keys).size === keys.length;
    }, { message: "Two days have the same key", path: ["days"] });

const datesInOrder = (b) => !b.startDate || !b.endDate || b.endDate >= b.startDate;
const DATES_MESSAGE = { message: "The end date is before the start date", path: ["endDate"] };

const workoutPlanCreateSchema = z
    .object({
        memberId: objectId,
        title: z.string().trim().min(1, "Give the plan a title").max(120),
        notes: text(2000).optional(),
        goal: z.enum(PLAN_GOALS).optional(),
        startDate: date,
        endDate: date,
        fromTemplateId: nullableObjectId,
        copyFromPlanId: nullableObjectId,
    })
    .refine((b) => !(b.fromTemplateId && b.copyFromPlanId), { message: "Pick a template or a previous plan, not both", path: ["fromTemplateId"] })
    .refine(datesInOrder, DATES_MESSAGE);

const workoutPlanUpdateSchema = z
    .object({
        title: z.string().trim().min(1, "Give the plan a title").max(120).optional(),
        notes: text(2000).optional(),
        startDate: date,
        endDate: date,
        draft: workoutContentSchema.optional(),
    })
    .refine(datesInOrder, DATES_MESSAGE);

const workoutTemplateCreateSchema = z.object({
    planId: objectId,
    name: z.string().trim().min(1, "Name the template").max(120),
    goal: z.enum(PLAN_GOALS).optional(),
    notes: text(2000).optional(),
});

module.exports = {
    MAX_DAYS,
    MAX_EXERCISES_PER_DAY,
    MAX_SETS_PER_EXERCISE,
    workoutContentSchema,
    workoutPlanCreateSchema,
    workoutPlanUpdateSchema,
    workoutTemplateCreateSchema,
};

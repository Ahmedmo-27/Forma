const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { planLifecycleFields, applyPlanIndexes, PLAN_GOALS } = require("./coachingPlanSchemas");

/**
 * A coach's workout plan for one PT member (docs/COACHING_PLANS_PLAN.md §3.3).
 * `draft` is what the coach edits; `published` is the copy the member app shows (see coachingPlanSchemas.js).
 * Exercises keep a snapshot of their name and muscle, so later library edits never change a plan.
 */

const SET_TYPES = ["warmup", "working", "dropset", "failure"];

const setSchema = new mongoose.Schema(
    {
        type: { type: String, enum: SET_TYPES, default: "working" },
        reps: { type: Number, min: 0, max: 500, default: null },
        repsMax: { type: Number, min: 0, max: 500, default: null }, // with `reps`: a range such as 8–12
        durationSec: { type: Number, min: 0, max: 36000, default: null },
        distanceM: { type: Number, min: 0, max: 100000, default: null },
        targetWeightKg: { type: Number, min: 0, max: 1000, default: null },
        targetRpe: { type: Number, min: 1, max: 10, default: null },
    },
    { _id: false }
);

const planExerciseSchema = new mongoose.Schema(
    {
        exerciseKind: { type: String, enum: ["reference", "custom"], required: true },
        exerciseId: { type: mongoose.Schema.Types.ObjectId, required: true },
        nameSnapshot: { en: { type: String, default: null }, ar: { type: String, default: null } },
        primaryMuscle: { type: String, default: null },
        trackingType: { type: String, default: "reps_weight" },
        thumbnailUrl: { type: String, default: null },
        // A machine in this gym (MaintenanceItem), optional.
        equipmentId: { type: mongoose.Schema.Types.ObjectId, ref: "MaintenanceItem", default: null },
        equipmentLabel: { type: String, trim: true, maxlength: 120, default: null },
        // Exercises with the same group letter in a day are done back to back (superset / circuit).
        supersetGroup: { type: String, trim: true, maxlength: 3, default: null },
        restSec: { type: Number, min: 0, max: 3600, default: null },
        tempo: { type: String, trim: true, maxlength: 20, default: null },
        notes: { type: String, trim: true, maxlength: 500, default: "" },
        sets: { type: [setSchema], default: [] },
    },
    { _id: true }
);

const workoutDaySchema = new mongoose.Schema(
    {
        key: { type: String, required: true, trim: true, maxlength: 40 }, // stable id used by WorkoutLog
        name: { type: String, trim: true, maxlength: 80, required: true }, // "Day A – Push"
        weekdays: { type: [{ type: Number, min: 0, max: 6 }], default: [] }, // 0 = Sunday
        notes: { type: String, trim: true, maxlength: 1000, default: "" },
        exercises: { type: [planExerciseSchema], default: [] },
    },
    { _id: false }
);

const workoutContentFields = {
    goal: { type: String, enum: PLAN_GOALS, default: "general" },
    days: { type: [workoutDaySchema], default: [] },
};

const workoutPlanSchema = new mongoose.Schema(
    {
        ...planLifecycleFields(),
        draft: { type: new mongoose.Schema(workoutContentFields, { _id: false }), default: () => ({}) },
        published: { type: new mongoose.Schema(workoutContentFields, { _id: false }), default: null },
    },
    { timestamps: true }
);

workoutPlanSchema.plugin(tenantPlugin);
applyPlanIndexes(workoutPlanSchema);

module.exports = mongoose.models.WorkoutPlan || mongoose.model("WorkoutPlan", workoutPlanSchema);
module.exports.SET_TYPES = SET_TYPES;

const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const coachFeedbackSchema = require("./coachFeedbackSchema");

/**
 * What a member ticked for one workout plan on one day (docs/COACHING_PLANS_PLAN.md §3.6). Written by the
 * member app; one document per member, plan and date, so offline ticks sync idempotently (upsert).
 * `date` is the gym-local calendar day as "YYYY-MM-DD".
 */
const workoutLogSchema = new mongoose.Schema(
    {
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        planId: { type: mongoose.Schema.Types.ObjectId, ref: "WorkoutPlan", required: true },
        planVersion: { type: Number, required: true },
        dayKey: { type: String, required: true },
        date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
        entries: {
            type: [new mongoose.Schema({
                exerciseIdx: { type: Number, min: 0, required: true },
                setIdx: { type: Number, min: 0, required: true },
                done: { type: Boolean, default: false },
                actualReps: { type: Number, min: 0, max: 1000, default: null },
                actualWeightKg: { type: Number, min: 0, max: 1000, default: null },
            }, { _id: false })],
            default: [],
        },
        completedAt: { type: Date, default: null },
        coachFeedback: { type: coachFeedbackSchema, default: null },
    },
    { timestamps: true }
);

workoutLogSchema.plugin(tenantPlugin);
workoutLogSchema.index({ tenantId: 1, memberId: 1, planId: 1, date: 1 }, { unique: true });
workoutLogSchema.index({ tenantId: 1, memberId: 1, date: -1 });

module.exports = mongoose.models.WorkoutLog || mongoose.model("WorkoutLog", workoutLogSchema);

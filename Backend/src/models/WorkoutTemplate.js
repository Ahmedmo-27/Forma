const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const WorkoutPlan = require("./WorkoutPlan");
const { PLAN_GOALS } = require("./coachingPlanSchemas");

/**
 * A gym-wide workout template: the days of a plan, saved by a coach so any coach in the gym can start a new
 * client's plan from it and adjust the weights afterwards (docs/COACHING_PLANS_PLAN.md §5 C2).
 * The days use the same shape as WorkoutPlan.draft.days, exercise snapshots included.
 */

// The plan's own day schema, so a template and a plan can never drift apart.
const workoutDaySchema = WorkoutPlan.schema.path("draft").schema.path("days").schema;

const workoutTemplateSchema = new mongoose.Schema(
    {
        name: { type: String, trim: true, required: true, maxlength: 120 },
        goal: { type: String, enum: PLAN_GOALS, default: "general" },
        notes: { type: String, trim: true, maxlength: 2000, default: "" },
        days: { type: [workoutDaySchema], default: [] },
        sourcePlanId: { type: mongoose.Schema.Types.ObjectId, ref: "WorkoutPlan", default: null },
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

workoutTemplateSchema.plugin(tenantPlugin);

workoutTemplateSchema.index({ tenantId: 1, name: 1 });
workoutTemplateSchema.index({ tenantId: 1, createdBy: 1, createdAt: -1 });

module.exports = mongoose.models.WorkoutTemplate || mongoose.model("WorkoutTemplate", workoutTemplateSchema);

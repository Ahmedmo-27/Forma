const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { TRACKING_TYPES } = require("./exerciseSchemas");
const coachFeedbackSchema = require("./coachFeedbackSchema");

/**
 * A workout a member logged on their own in My training (no coach plan). Ticks on a coach's plan live in
 * WorkoutLog. `clientId` is made on the phone, so a workout saved offline and sent twice stays one document.
 * Staff may read these only while the member has an active PT period (utils/coachingAccess activePtSubscription).
 * `date` is the gym-local calendar day as "YYYY-MM-DD".
 */
const setSchema = new mongoose.Schema({
    reps: { type: Number, min: 0, max: 1000, default: null },
    weightKg: { type: Number, min: 0, max: 1000, default: null },
    durationSec: { type: Number, min: 0, max: 86400, default: null },
    distanceM: { type: Number, min: 0, max: 1000000, default: null },
}, { _id: false });

const selfWorkoutLogSchema = new mongoose.Schema(
    {
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        clientId: { type: String, required: true, maxlength: 64 },
        date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
        title: { type: String, default: "", trim: true, maxlength: 80 },
        notes: { type: String, default: "", trim: true, maxlength: 500 },
        exercises: {
            type: [new mongoose.Schema({
                exerciseId: { type: mongoose.Schema.Types.ObjectId, ref: "ReferenceExercise", required: true },
                nameSnapshot: { en: { type: String, default: null }, ar: { type: String, default: null } },
                primaryMuscle: { type: String, default: null },
                trackingType: { type: String, enum: TRACKING_TYPES, default: "reps_weight" },
                sets: { type: [setSchema], default: [] },
            }, { _id: false })],
            default: [],
        },
        coachFeedback: { type: coachFeedbackSchema, default: null },
    },
    { timestamps: true }
);

selfWorkoutLogSchema.plugin(tenantPlugin);
selfWorkoutLogSchema.index({ tenantId: 1, memberId: 1, clientId: 1 }, { unique: true });
selfWorkoutLogSchema.index({ tenantId: 1, memberId: 1, date: -1 });

module.exports = mongoose.models.SelfWorkoutLog || mongoose.model("SelfWorkoutLog", selfWorkoutLogSchema);

const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const coachFeedbackSchema = require("./coachFeedbackSchema");

/**
 * A PT client's weekly check-in from the app (services/coaching/weeklyCheckIn): how the week went, answered by the
 * coach with a note. One per member per week (weekKey = the Saturday the gym week starts, Cairo time); sending it
 * again the same week updates it.
 */
const weeklyCheckInSchema = new mongoose.Schema(
    {
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        weekKey: { type: String, required: true },
        weightKg: { type: Number, default: null, min: 20, max: 400 },
        energy: { type: Number, required: true, min: 1, max: 5 },
        sleep: { type: Number, required: true, min: 1, max: 5 },
        stress: { type: Number, required: true, min: 1, max: 5 },
        comment: { type: String, default: "", trim: true, maxlength: 300 },
        coachFeedback: { type: coachFeedbackSchema, default: null },
    },
    { timestamps: true }
);

weeklyCheckInSchema.plugin(tenantPlugin);
weeklyCheckInSchema.index({ tenantId: 1, memberId: 1, weekKey: 1 }, { unique: true });

module.exports = mongoose.models.WeeklyCheckIn || mongoose.model("WeeklyCheckIn", weeklyCheckInSchema);

const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * A copy of what a coaching plan looked like when each version was published. Members' phones can log ticks
 * offline against an older version; with this copy the server can tell which exercise, set, meal or food a
 * tick meant and move it onto the current version (services/coaching/logRemap.js) instead of refusing it.
 */
const coachingPlanVersionSchema = new mongoose.Schema(
    {
        kind: { type: String, enum: ["workout", "nutrition"], required: true },
        planId: { type: mongoose.Schema.Types.ObjectId, required: true },
        version: { type: Number, required: true, min: 1 },
        content: { type: mongoose.Schema.Types.Mixed, required: true },
        publishedAt: { type: Date, default: Date.now },
    },
    { timestamps: false }
);

coachingPlanVersionSchema.plugin(tenantPlugin);
coachingPlanVersionSchema.index({ tenantId: 1, planId: 1, version: 1 }, { unique: true });

module.exports = mongoose.models.CoachingPlanVersion || mongoose.model("CoachingPlanVersion", coachingPlanVersionSchema);

const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * One InBody (or manual) body measurement for a member (docs/COACHING_PLANS_PLAN.md §3.5).
 * Recorded by the member in the app, by a coach, or by reception. Progress charts span every PT period.
 * `photoKey` is a private object in the gym's storage (a photo of the printout), served only through an
 * authorised route.
 */

const segmentFields = {
    leftArm: { type: Number, min: 0, max: 100, default: null },
    rightArm: { type: Number, min: 0, max: 100, default: null },
    trunk: { type: Number, min: 0, max: 200, default: null },
    leftLeg: { type: Number, min: 0, max: 100, default: null },
    rightLeg: { type: Number, min: 0, max: 100, default: null },
};
const circumferenceFields = {
    waist: { type: Number, min: 0, max: 400, default: null },
    hip: { type: Number, min: 0, max: 400, default: null },
    chest: { type: Number, min: 0, max: 400, default: null },
    arm: { type: Number, min: 0, max: 200, default: null },
    thigh: { type: Number, min: 0, max: 200, default: null },
};

const bodyMeasurementSchema = new mongoose.Schema(
    {
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        measuredAt: { type: Date, required: true },
        recordedBy: {
            kind: { type: String, enum: ["member", "staff"], required: true },
            userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, // staff only
        },
        // The member logged this with no active PT: staff see it only while a PT period is active.
        selfLogged: { type: Boolean, default: false },
        weightKg: { type: Number, min: 20, max: 400, required: true },
        skeletalMuscleMassKg: { type: Number, min: 0, max: 200, default: null },
        bodyFatMassKg: { type: Number, min: 0, max: 300, default: null },
        bodyFatPct: { type: Number, min: 0, max: 80, default: null },
        bmi: { type: Number, min: 5, max: 100, default: null },
        visceralFatLevel: { type: Number, min: 0, max: 60, default: null },
        bmrKcal: { type: Number, min: 0, max: 6000, default: null },
        totalBodyWaterL: { type: Number, min: 0, max: 150, default: null },
        proteinKg: { type: Number, min: 0, max: 100, default: null },
        mineralKg: { type: Number, min: 0, max: 50, default: null },
        inbodyScore: { type: Number, min: 0, max: 120, default: null },
        segmentalLean: { type: new mongoose.Schema(segmentFields, { _id: false }), default: null },
        circumferences: { type: new mongoose.Schema(circumferenceFields, { _id: false }), default: null },
        photoKey: { type: String, default: null },
        notes: { type: String, trim: true, maxlength: 1000, default: "" },
        coachComment: { type: String, trim: true, maxlength: 1000, default: "" },
        deletedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

bodyMeasurementSchema.plugin(tenantPlugin);
bodyMeasurementSchema.index({ tenantId: 1, memberId: 1, measuredAt: -1 });

module.exports = mongoose.models.BodyMeasurement || mongoose.model("BodyMeasurement", bodyMeasurementSchema);

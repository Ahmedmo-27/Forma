const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * The gym's own machines (MaintenanceItem) that fit an exercise, so the workout builder can suggest
 * "Chest press — machine 3, upstairs". One document per gym and exercise, for reference and custom
 * exercises alike. Reference exercises are platform data, so the link lives here and not on the exercise.
 */
const exerciseDeviceLinkSchema = new mongoose.Schema(
    {
        exerciseKind: { type: String, enum: ["reference", "custom"], required: true },
        exerciseId: { type: mongoose.Schema.Types.ObjectId, required: true },
        equipmentIds: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: "MaintenanceItem" }],
            default: [],
            validate: [(list) => list.length <= 20, "At most 20 machines per exercise."],
        },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

exerciseDeviceLinkSchema.plugin(tenantPlugin);
exerciseDeviceLinkSchema.index({ tenantId: 1, exerciseKind: 1, exerciseId: 1 }, { unique: true });

module.exports = mongoose.models.ExerciseDeviceLink || mongoose.model("ExerciseDeviceLink", exerciseDeviceLinkSchema);

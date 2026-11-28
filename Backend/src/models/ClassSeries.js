const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * Recurring weekly class rule.
 * Example: every Tuesday 18:00 with coach X at branch Y.
 * Concrete ClassSession rows are materialized from this rule.
 */
const classSeriesSchema = new mongoose.Schema(
    {
        classId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Class",
            required: true,
        },
        locationId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Location",
            required: true,
        },
        coachIds: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
        }],
        // Free-text coach when the instructor is not a registered Coach user
        guestCoachName: {
            type: String,
            default: "",
            trim: true,
            maxlength: 120,
        },
        // 0 = Sunday … 6 = Saturday (JS getDay / bi time weekday)
        dayOfWeek: {
            type: Number,
            required: true,
            min: 0,
            max: 6,
        },
        // Local wall time "HH:mm" in the tenant timezone
        startTimeLocal: {
            type: String,
            required: true,
            trim: true,
            match: /^([01]\d|2[0-3]):[0-5]\d$/,
        },
        durationMinutes: {
            type: Number,
            required: true,
            min: 15,
            max: 24 * 60,
            default: 60,
        },
        capacity: {
            type: Number,
            required: true,
            min: 1,
            max: 500,
            default: 20,
        },
        effectiveFrom: {
            type: Date,
            required: true,
        },
        // null = open-ended
        effectiveUntil: {
            type: Date,
            default: null,
        },
        isActive: {
            type: Boolean,
            default: true,
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
    },
    { timestamps: true }
);

classSeriesSchema.plugin(tenantPlugin);
classSeriesSchema.index({ tenantId: 1, isActive: 1, dayOfWeek: 1 });
classSeriesSchema.index({ tenantId: 1, classId: 1, locationId: 1 });

module.exports = mongoose.models.ClassSeries || mongoose.model("ClassSeries", classSeriesSchema);

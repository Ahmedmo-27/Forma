const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * Weekly schedule of one staff member. Days before `startsOn` are never absences.
 * shortcut: one current schedule per person, so a change also re-reads this month's
 * absences; add versions like CompensationProfile if gyms change shifts mid-month.
 */
const staffShiftSchema = new mongoose.Schema(
    {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        days: [{
            _id: false,
            weekday: { type: Number, required: true, min: 0, max: 6 }, // 0 = Sunday
            start: { type: String, required: true },
            end: { type: String, required: true },
        }],
        graceMinutes: { type: Number, default: 0, min: 0, max: 240 },
        startsOn: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    },
    { timestamps: true }
);

staffShiftSchema.plugin(tenantPlugin);
staffShiftSchema.index({ tenantId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.models.StaffShift || mongoose.model("StaffShift", staffShiftSchema);

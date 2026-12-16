const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const LATE_PENALTIES = ["per_minute", "per_incident", "tiered"];
const ABSENCE_PENALTIES = ["day_rate", "fixed"];

/** How lateness and absence turn into payslip deductions. */
const attendancePolicySchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 120 },
        latePenalty: { type: String, enum: LATE_PENALTIES, default: "per_incident" },
        // per_minute and per_incident
        lateAmount: { type: Number, default: 0, min: 0 },
        // tiered: the highest tier reached by that day's late minutes
        lateTiers: [{
            _id: false,
            fromMinutes: { type: Number, required: true, min: 0 },
            amount: { type: Number, required: true, min: 0 },
        }],
        freeLateIncidents: { type: Number, default: 0, min: 0 },
        absencePenalty: { type: String, enum: ABSENCE_PENALTIES, default: "day_rate" },
        // fixed only; day_rate is base salary / scheduled days in the month
        absenceAmount: { type: Number, default: 0, min: 0 },
    },
    { timestamps: true }
);

attendancePolicySchema.plugin(tenantPlugin);
attendancePolicySchema.index({ tenantId: 1, name: 1 }, { unique: true });

module.exports = mongoose.models.AttendancePolicy || mongoose.model("AttendancePolicy", attendancePolicySchema);
module.exports.LATE_PENALTIES = LATE_PENALTIES;
module.exports.ABSENCE_PENALTIES = ABSENCE_PENALTIES;

const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const ATTENDANCE_STATUSES = ["present", "late", "absent", "excused", "leave"];

/** One staff member's working day (Cairo day of the clock-in). */
const staffAttendanceSchema = new mongoose.Schema(
    {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
        clockIn: { type: Date, default: null },
        clockOut: { type: Date, default: null },
        status: { type: String, enum: ATTENDANCE_STATUSES, required: true },
        lateMinutes: { type: Number, default: 0, min: 0 },
        source: { type: String, enum: ["self", "manager"], required: true },
        locationId: { type: mongoose.Schema.Types.ObjectId, ref: "Location", default: null },
        note: { type: String, default: "", trim: true, maxlength: 300 },
        correctedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

staffAttendanceSchema.plugin(tenantPlugin);
staffAttendanceSchema.index({ tenantId: 1, userId: 1, date: 1 }, { unique: true });
staffAttendanceSchema.index({ tenantId: 1, date: 1 });

module.exports = mongoose.models.StaffAttendance || mongoose.model("StaffAttendance", staffAttendanceSchema);
module.exports.ATTENDANCE_STATUSES = ATTENDANCE_STATUSES;

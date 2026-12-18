const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * A member's place in a coach's PT slot (services/coaching/ptBooking). Booking only holds the time: the session is
 * used at the desk check-in ("attended"), or when the coach marks a late cancel or no-show as used ("used").
 * One active booking per member per gym day, because the desk takes one PT session a day.
 */
const ptBookingSchema = new mongoose.Schema(
    {
        slotId: { type: mongoose.Schema.Types.ObjectId, ref: "PtSlot", required: true },
        coachId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        startAt: { type: Date, required: true },
        // Gym day (Africa/Cairo, as the desk counts it), YYYY-MM-DD.
        dayKey: { type: String, required: true },
        status: { type: String, enum: ["booked", "cancelled", "attended", "used"], default: "booked" },
        bookedBy: { type: String, enum: ["member", "coach"], default: "member" },
        cancelledAt: { type: Date, default: null },
        // Cancelled after the gym's cut-off (by the coach); the coach may then mark the session used.
        lateCancel: { type: Boolean, default: false },
        usedLogId: { type: mongoose.Schema.Types.ObjectId, default: null },
        // Set when the "your session is soon" push went out (services/coaching/ptBooking.runPtReminders).
        remindedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

ptBookingSchema.plugin(tenantPlugin);
ptBookingSchema.index({ tenantId: 1, slotId: 1, status: 1 });
ptBookingSchema.index({ tenantId: 1, memberId: 1, startAt: -1 });
// The reminder job looks across gyms for booked sessions starting soon.
ptBookingSchema.index({ status: 1, startAt: 1 });
// A double tap, or a second PT booking the same day, is refused here.
ptBookingSchema.index({ tenantId: 1, memberId: 1, dayKey: 1 }, { unique: true, partialFilterExpression: { status: "booked" } });

module.exports = mongoose.models.PtBooking || mongoose.model("PtBooking", ptBookingSchema);

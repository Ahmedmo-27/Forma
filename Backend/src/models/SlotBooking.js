const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * A member's or guest's place in a scheduled class, booked from the member app.
 *
 * The seat is counted on the slot (SessionSlot.bookedCount) from the moment it
 * is booked until the person checks in (they then become an attendee), cancels,
 * or the booking expires. `active` is true while the seat is held, so one person
 * holds at most one active booking per slot (partial unique index below).
 *
 *   confirmed  covered by the member's package (the session is used at check-in),
 *              or a drop-in that is paid; still has to check in
 *   reserved   drop-in not paid yet (MemberOrder kind slot_drop_in)
 *   attended   checked in to the class
 *   cancelled  by the member (before the cut-off) or by staff
 *   no_show    the class ended without a check-in
 */
const BOOKING_STATUSES = ["reserved", "confirmed", "attended", "cancelled", "no_show"];
const ACTIVE_BOOKING_STATUSES = ["reserved", "confirmed"];

const slotBookingSchema = new mongoose.Schema(
    {
        slotId: { type: mongoose.Schema.Types.ObjectId, ref: "SessionSlot", required: true },
        sessionId: { type: mongoose.Schema.Types.ObjectId, ref: "Session", required: true },
        locationId: { type: mongoose.Schema.Types.ObjectId, ref: "Location", required: true },
        // Copied from the slot so lists sort and filter without a join.
        startAt: { type: Date, required: true },
        endAt: { type: Date, required: true },
        sessionName: { type: String, default: "", trim: true, maxlength: 160 },
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        memberName: { type: String, default: "", trim: true, maxlength: 160 },
        viewer: { type: String, enum: ["member", "guest"], default: "member" },
        status: { type: String, enum: BOOKING_STATUSES, required: true },
        active: { type: Boolean, default: true },
        coveredBy: { type: String, enum: ["package", "drop_in"], required: true },
        subscriptionId: { type: mongoose.Schema.Types.ObjectId, default: null },
        orderId: { type: mongoose.Schema.Types.ObjectId, ref: "MemberOrder", default: null },
        attendedAt: { type: Date, default: null },
        cancelledAt: { type: Date, default: null },
        cancelledBy: { type: String, enum: ["member", "staff", "system", null], default: null },
        cancelledByUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

slotBookingSchema.plugin(tenantPlugin);
slotBookingSchema.index(
    { tenantId: 1, slotId: 1, memberId: 1 },
    { unique: true, partialFilterExpression: { active: true } }
);
slotBookingSchema.index({ tenantId: 1, memberId: 1, active: 1, startAt: 1 });
slotBookingSchema.index({ tenantId: 1, slotId: 1, active: 1 });
slotBookingSchema.index({ tenantId: 1, active: 1, endAt: 1 });

module.exports = mongoose.models.SlotBooking || mongoose.model("SlotBooking", slotBookingSchema);
module.exports.BOOKING_STATUSES = BOOKING_STATUSES;
module.exports.ACTIVE_BOOKING_STATUSES = ACTIVE_BOOKING_STATUSES;

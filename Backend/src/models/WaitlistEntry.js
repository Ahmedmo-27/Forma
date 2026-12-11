const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * A member's place in the queue for a full class (SessionSlot).
 *
 *   WAITING    in the queue
 *   NOTIFIED   a seat opened and is held for this member until reservationExpiresAt
 *              (the held seat is counted on SessionSlot.bookedCount)
 *   BOOKED     the member took the seat (a SlotBooking now holds it)
 *   EXPIRED    the hold ran out, or the class started while still waiting
 *   CANCELLED  left the queue (member or staff), or the class was cancelled
 *
 * `position` only orders the queue (ties broken by joinedAt); the place shown
 * to the member is their rank among the WAITING entries.
 */
const WAITLIST_STATUSES = ["WAITING", "NOTIFIED", "BOOKED", "EXPIRED", "CANCELLED"];
const ACTIVE_WAITLIST_STATUSES = ["WAITING", "NOTIFIED"];

const waitlistEntrySchema = new mongoose.Schema(
    {
        slotId: { type: mongoose.Schema.Types.ObjectId, ref: "SessionSlot", required: true },
        sessionId: { type: mongoose.Schema.Types.ObjectId, ref: "Session", required: true },
        locationId: { type: mongoose.Schema.Types.ObjectId, ref: "Location", required: true },
        // Copied from the slot so entries of started classes close without a join.
        startAt: { type: Date, required: true },
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        memberName: { type: String, default: "", trim: true, maxlength: 160 },
        position: { type: Number, required: true, min: 1 },
        status: { type: String, enum: WAITLIST_STATUSES, default: "WAITING" },
        joinedAt: { type: Date, default: Date.now },
        notifiedAt: { type: Date, default: null },
        reservationExpiresAt: { type: Date, default: null },
        bookingId: { type: mongoose.Schema.Types.ObjectId, ref: "SlotBooking", default: null },
        isManual: { type: Boolean, default: false },
        addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        closedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

waitlistEntrySchema.plugin(tenantPlugin);
waitlistEntrySchema.index(
    { tenantId: 1, slotId: 1, memberId: 1 },
    { unique: true, partialFilterExpression: { status: { $in: ACTIVE_WAITLIST_STATUSES } } }
);
waitlistEntrySchema.index({ tenantId: 1, slotId: 1, status: 1, position: 1, joinedAt: 1 });
waitlistEntrySchema.index({ tenantId: 1, memberId: 1, status: 1, startAt: 1 });
waitlistEntrySchema.index({ tenantId: 1, status: 1, reservationExpiresAt: 1 });

module.exports = mongoose.models.WaitlistEntry || mongoose.model("WaitlistEntry", waitlistEntrySchema);
module.exports.WAITLIST_STATUSES = WAITLIST_STATUSES;
module.exports.ACTIVE_WAITLIST_STATUSES = ACTIVE_WAITLIST_STATUSES;

const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * A time a coach offers for 1:1 PT (services/coaching/ptBooking). Kept apart from class SessionSlots so private
 * sessions never reach the class schedule, QR check-in or reports. `max` (null = no limit) is shown on the dashboard
 * only; with `allowOverMax` members may book past it, otherwise only the coach adds people to a full slot.
 */
const ptSlotSchema = new mongoose.Schema(
    {
        coachId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        locationId: { type: mongoose.Schema.Types.ObjectId, ref: "Location", default: null },
        startAt: { type: Date, required: true },
        endAt: { type: Date, required: true },
        max: { type: Number, default: null, min: 1, max: 50 },
        allowOverMax: { type: Boolean, default: false },
        status: { type: String, enum: ["open", "closed"], default: "open" },
        bookedCount: { type: Number, default: 0, min: 0 },
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

ptSlotSchema.plugin(tenantPlugin);
ptSlotSchema.index({ tenantId: 1, coachId: 1, startAt: 1 });

module.exports = mongoose.models.PtSlot || mongoose.model("PtSlot", ptSlotSchema);

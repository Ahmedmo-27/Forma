const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * One concrete session occurrence on the timetable.
 * Usually generated from a SessionSeries; may be a one-off (seriesId null).
 */
const sessionSlotSchema = new mongoose.Schema(
    {
        seriesId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "SessionSeries",
            default: null,
        },
        sessionId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Session",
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
        startAt: {
            type: Date,
            required: true,
        },
        endAt: {
            type: Date,
            required: true,
        },
        capacity: {
            type: Number,
            required: true,
            min: 1,
            max: 500,
            default: 20,
        },
        status: {
            type: String,
            enum: ["scheduled", "cancelled"],
            default: "scheduled",
        },
        // When true, series rematerialization must not overwrite this row
        seriesLocked: {
            type: Boolean,
            default: false,
        },
        attendees: [{
            memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member" },
            memberName: { type: String, default: "" },
            method: {
                type: String,
                enum: ["package", "drop_in", "comp"],
                default: "package",
            },
            // Snapshot of the membership package used for a package check-in
            packageName: { type: String, default: "", trim: true, maxlength: 160 },
            subscriptionId: { type: mongoose.Schema.Types.ObjectId, default: null },
            dropInId: { type: mongoose.Schema.Types.ObjectId, ref: "DropIn", default: null },
            checkedInAt: { type: Date, default: null },
            createdAt: { type: Date, default: Date.now },
        }],
        // Seats held by member app bookings (SlotBooking) that have not checked in
        // yet. Seats taken = attendees + bookedCount; moved atomically with $inc.
        bookedCount: {
            type: Number,
            default: 0,
            min: 0,
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
    },
    { timestamps: true }
);

sessionSlotSchema.plugin(tenantPlugin);
sessionSlotSchema.index({ tenantId: 1, startAt: 1, locationId: 1 });
sessionSlotSchema.index({ tenantId: 1, status: 1, startAt: 1, locationId: 1 });
sessionSlotSchema.index({ tenantId: 1, seriesId: 1, startAt: 1 });
sessionSlotSchema.index({ tenantId: 1, "attendees.memberId": 1, startAt: -1 });
sessionSlotSchema.index(
    { tenantId: 1, sessionId: 1, locationId: 1, startAt: 1 },
    { unique: true }
);

module.exports = mongoose.models.SessionSlot || mongoose.model("SessionSlot", sessionSlotSchema, "classsessions"); // keeps the existing collection

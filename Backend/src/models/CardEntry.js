const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * One tap of an access card on a branch reader, kept as an audit trail.
 *
 * RECORDED         the tap became a check-in (automatically, by the member or by staff)
 * AWAITING_CHOICE  the member can check in for more than one thing; their app was asked
 * UNANSWERED       the choice window ran out; the desk may still pick or dismiss it
 * CANCELLED        staff (or the member) dismissed the tap
 * FAILED           nothing to check in for, or the check-in was refused
 */
const CARD_ENTRY_STATUSES = ["RECORDED", "AWAITING_CHOICE", "UNANSWERED", "CANCELLED", "FAILED"];
const CARD_OPTION_TYPES = ["CLASS", "PT", "OPEN_GYM"];
const OPEN_CARD_ENTRY_STATUSES = ["AWAITING_CHOICE", "UNANSWERED"];

const optionSchema = new mongoose.Schema(
    {
        key: { type: String, required: true },
        type: { type: String, enum: CARD_OPTION_TYPES, required: true },
        slotId: { type: mongoose.Schema.Types.ObjectId, ref: "SessionSlot", default: null },
        // Membership category for OPEN_GYM ("gym", "crossfit", …).
        activityType: { type: String, default: null },
        title: { type: String, default: "" },
        startAt: { type: Date, default: null },
    },
    { _id: false }
);

const cardEntrySchema = new mongoose.Schema(
    {
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", default: null },
        cardId: { type: mongoose.Schema.Types.ObjectId, ref: "AccessCard", default: null },
        // Raw code from the reader, kept for unknown cards.
        code: { type: String, default: "" },
        locationId: { type: mongoose.Schema.Types.ObjectId, ref: "Location", required: true },
        // Desk / reader account the tap came through. A member's later choice is
        // recorded on their behalf under this account.
        tappedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        tappedAt: { type: Date, default: Date.now },
        status: { type: String, enum: CARD_ENTRY_STATUSES, required: true },
        options: { type: [optionSchema], default: [] },
        chosenKey: { type: String, default: null },
        resolvedBy: { type: String, enum: ["AUTO", "MEMBER", "STAFF", null], default: null },
        resolvedByUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        resolvedAt: { type: Date, default: null },
        expiresAt: { type: Date, default: null },
        errorCode: { type: String, default: null },
        message: { type: String, default: "" },
        // Set while a choice is being turned into a check-in, so two answers
        // (the member's phone and the desk) cannot both record it.
        resolving: { type: Boolean, default: false },
        // The desk hid a FAILED tap from its list (the entry itself stays FAILED).
        dismissedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

cardEntrySchema.plugin(tenantPlugin);
cardEntrySchema.index({ tenantId: 1, locationId: 1, tappedAt: -1 });
cardEntrySchema.index({ tenantId: 1, memberId: 1, status: 1, tappedAt: -1 });
cardEntrySchema.index({ tenantId: 1, status: 1, expiresAt: 1 });

module.exports = mongoose.models.CardEntry || mongoose.model("CardEntry", cardEntrySchema);
module.exports.CARD_ENTRY_STATUSES = CARD_ENTRY_STATUSES;
module.exports.CARD_OPTION_TYPES = CARD_OPTION_TYPES;
module.exports.OPEN_CARD_ENTRY_STATUSES = OPEN_CARD_ENTRY_STATUSES;

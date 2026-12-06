const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const PAYMENT_METHODS = ["cash", "card", "wallet"];

/**
 * Paid walk-in / day-use for open gym or a class session.
 */
const dropInSchema = new mongoose.Schema(
    {
        kind: {
            type: String,
            enum: ["open_gym", "class"],
            required: true,
        },
        locationId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Location",
            required: true,
        },
        memberId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Member",
            default: null,
        },
        memberName: {
            type: String,
            default: "",
            trim: true,
        },
        guestName: {
            type: String,
            default: "",
            trim: true,
            maxlength: 120,
        },
        classId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Class",
            default: null,
        },
        sessionId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "ClassSession",
            default: null,
        },
        amount: {
            type: Number,
            required: true,
            min: 0,
        },
        // Snapshot of list price before optional override
        listPrice: {
            type: Number,
            required: true,
            min: 0,
        },
        paymentMethod: {
            type: String,
            enum: PAYMENT_METHODS,
            default: "cash",
        },
        note: {
            type: String,
            default: "",
            trim: true,
            maxlength: 300,
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        // Sales / Sales Manager credited toward their monthly target.
        // The seller who recorded it, else the member's / guest's assigned rep.
        soldBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
    },
    { timestamps: true }
);

dropInSchema.plugin(tenantPlugin);
dropInSchema.index({ tenantId: 1, createdAt: -1 });
dropInSchema.index({ tenantId: 1, kind: 1, locationId: 1, createdAt: -1 });
dropInSchema.index({ tenantId: 1, memberId: 1, createdAt: -1 });
dropInSchema.index({ tenantId: 1, soldBy: 1, createdAt: -1 });

module.exports = mongoose.models.DropIn || mongoose.model("DropIn", dropInSchema);
module.exports.PAYMENT_METHODS = PAYMENT_METHODS;

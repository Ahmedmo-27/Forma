const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * A member's request from the app that staff approve or deny.
 *
 *   freeze      pause the active package. Approving applies the normal staff
 *               freeze (same limits and shared-package rules).
 *   pt_session  ask for a personal training session. Staff arrange it and
 *               approve or deny with a note.
 *   pt_interest "I'm interested in PT" from My training. The head coach picks
 *               a coach (services/memberApp/ptInterest); never in the App inbox.
 */
const REQUEST_TYPES = ["freeze", "pt_session", "pt_interest"];
const REQUEST_STATUSES = ["pending", "approved", "denied", "cancelled"];

const memberRequestSchema = new mongoose.Schema(
    {
        type: { type: String, enum: REQUEST_TYPES, required: true },
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        memberName: { type: String, default: "", trim: true, maxlength: 160 },
        status: { type: String, enum: REQUEST_STATUSES, default: "pending" },
        freeze: {
            startDate: { type: Date, default: null },
            days: { type: Number, default: null, min: 1, max: 365 },
        },
        pt: {
            preferredTime: { type: String, default: "", trim: true, maxlength: 120 },
        },
        note: { type: String, default: "", trim: true, maxlength: 500 },
        // pt_interest only: a PT client asking to renew (services/memberApp/ptInterest), kept out of PT conversion.
        renew: { type: Boolean, default: undefined },
        staffNote: { type: String, default: "", trim: true, maxlength: 500 },
        reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        reviewedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

memberRequestSchema.plugin(tenantPlugin);
memberRequestSchema.index({ tenantId: 1, memberId: 1, createdAt: -1 });
memberRequestSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
// One open request of each type per member.
memberRequestSchema.index(
    { tenantId: 1, memberId: 1, type: 1 },
    { unique: true, partialFilterExpression: { status: "pending" } }
);

module.exports = mongoose.models.MemberRequest || mongoose.model("MemberRequest", memberRequestSchema);
module.exports.REQUEST_TYPES = REQUEST_TYPES;
module.exports.REQUEST_STATUSES = REQUEST_STATUSES;

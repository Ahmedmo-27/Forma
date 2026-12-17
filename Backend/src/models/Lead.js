const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const LEAD_TYPES = ["new_guest", "renewal", "upgrade", "pt_interest", "win_back", "referral"];
const OPEN_STAGES = ["new", "contacted", "visit_booked", "negotiating"];
const LEAD_STAGES = [...OPEN_STAGES, "won", "lost"];
const LOST_REASONS = ["price", "moved_away", "schedule", "another_gym", "health", "other"];
const ACTIVITY_OUTCOMES = ["no_answer", "call_back", "interested", "not_interested"];

/**
 * One sales opportunity for one person. A member can have several open leads
 * (a renewal and PT interest, say), but only one open lead of each type.
 *
 * `owner` copies Member.assignedSales while the lead is open (services/leadService
 * keeps it in step) and is frozen when the lead closes, so a later transfer does
 * not rewrite who won or lost it. To reassign a lead, reassign the member.
 */
const leadSchema = new mongoose.Schema({
    member: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
    type: { type: String, enum: LEAD_TYPES, required: true },
    stage: { type: String, enum: LEAD_STAGES, default: "new" },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Gym-local day (YYYY-MM-DD) of the next follow-up. Always set while open, null once closed.
    nextStepOn: {
        type: String,
        default: null,
        required: [function () { return OPEN_STAGES.includes(this.stage); }, "An open lead needs a next-step date"],
    },
    lostReason: {
        type: String,
        enum: [...LOST_REASONS, null],
        default: null,
        required: [function () { return this.stage === "lost"; }, "Pick a reason for losing this lead"],
    },
    closedAt: { type: Date, default: null },
    // null = created by the system from a guest record
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Calls and visits, and every stage change. `by` is null when the system moved the lead.
    activities: [{
        kind: { type: String, enum: ["call", "visit", "stage"], required: true },
        outcome: { type: String, enum: ACTIVITY_OUTCOMES },
        stage: { type: String, enum: LEAD_STAGES },
        note: { type: String, default: "", trim: true, maxlength: 500 },
        by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        at: { type: Date, default: Date.now },
    }],
}, { timestamps: true });

leadSchema.plugin(tenantPlugin);
leadSchema.index(
    { tenantId: 1, member: 1, type: 1 },
    { unique: true, partialFilterExpression: { stage: { $in: OPEN_STAGES } } }
);
leadSchema.index({ tenantId: 1, stage: 1, nextStepOn: 1 });
leadSchema.index({ tenantId: 1, owner: 1, stage: 1, nextStepOn: 1 });

module.exports = mongoose.models.Lead || mongoose.model("Lead", leadSchema);
Object.assign(module.exports, { LEAD_TYPES, OPEN_STAGES, LEAD_STAGES, LOST_REASONS, ACTIVITY_OUTCOMES });

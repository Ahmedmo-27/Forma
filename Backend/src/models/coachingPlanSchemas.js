const mongoose = require("mongoose");

/**
 * What workout and nutrition plans share: who it is for, the PT period it was made in, and its lifecycle.
 *
 * Lifecycle (services/coaching/planLifecycle.js is the only code that changes these fields):
 *   - The coach edits `draft`. Members never see a draft.
 *   - Publishing copies `draft` into `published`, bumps `version` and sets status "published". Later edits go
 *     to `draft` again and reach the member only when published again (`hasUnpublishedChanges`).
 *   - `visibleToMember` hides a published plan from the member app without deleting it. The daily PT-expiry job
 *     hides plans with hiddenReason "pt_expired"; a coach's unhide sets `manuallyUnhidden`, and the job never
 *     hides that plan again.
 *   - "archived" plans are history: read-only and never shown to the member. Unarchiving a published plan
 *     brings it back hidden; the coach shows it again.
 *
 * docs/COACHING_PLANS_PLAN.md §3.3–3.4 and §6.2.
 */

const PLAN_STATUSES = ["draft", "published", "archived"];
const HIDDEN_REASONS = ["pt_expired", "coach", "replaced"];
const PLAN_GOALS = ["hypertrophy", "fat_loss", "strength", "general", "endurance", "mobility"];

function planLifecycleFields() {
    return {
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        coachId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        // The Member.pt_subscriptions[] entry that was active when the plan was made, if any.
        ptSubscriptionId: { type: mongoose.Schema.Types.ObjectId, default: null },
        title: { type: String, trim: true, required: true, maxlength: 120 },
        notes: { type: String, trim: true, maxlength: 2000, default: "" },
        startDate: { type: Date, default: null },
        endDate: { type: Date, default: null },

        status: { type: String, enum: PLAN_STATUSES, default: "draft" },
        version: { type: Number, default: 0 },
        publishedAt: { type: Date, default: null },
        publishedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        hasUnpublishedChanges: { type: Boolean, default: true },

        visibleToMember: { type: Boolean, default: true },
        hiddenReason: { type: String, enum: [...HIDDEN_REASONS, null], default: null },
        hiddenNote: { type: String, trim: true, maxlength: 300, default: null },
        hiddenBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        hiddenAt: { type: Date, default: null },
        manuallyUnhidden: { type: Boolean, default: false },

        archivedAt: { type: Date, default: null },
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    };
}

/** Indexes every plan collection needs. */
function applyPlanIndexes(schema) {
    schema.index({ tenantId: 1, memberId: 1, status: 1, createdAt: -1 });
    schema.index({ tenantId: 1, coachId: 1, status: 1 });
    schema.index({ tenantId: 1, status: 1, visibleToMember: 1, ptSubscriptionId: 1 });
}

/** True when the member app may show this plan's published content today. */
function isVisibleToMember(plan, now = new Date()) {
    if (!plan || plan.status !== "published" || !plan.visibleToMember || !plan.version) return false;
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    if (plan.startDate && new Date(plan.startDate) > now) return false;
    if (plan.endDate) {
        const end = new Date(plan.endDate);
        end.setHours(23, 59, 59, 999);
        if (end < day) return false;
    }
    return true;
}

module.exports = { PLAN_STATUSES, HIDDEN_REASONS, PLAN_GOALS, planLifecycleFields, applyPlanIndexes, isVisibleToMember };

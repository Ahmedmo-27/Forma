const mongoose = require("mongoose");
const Member = require("../../models/Member");
const Tenant = require("../../models/Tenant");
const WorkoutPlan = require("../../models/WorkoutPlan");
const NutritionPlan = require("../../models/NutritionPlan");
const { assertCoachAccess, canCoachMember, PT_MEMBER_FIELDS } = require("../../utils/coachingAccess");
const { isVisibleToMember } = require("../../models/coachingPlanSchemas");
const { runAsPlatform } = require("../../context/tenantContext");
const auditLog = require("../../utils/audit");
const coachingNotify = require("./coachingNotify");
const CoachingPlanVersion = require("../../models/CoachingPlanVersion");
const logger = require("../../utils/logger");

/**
 * The one place a coaching plan's lifecycle changes: load with access checks, publish, hide, unhide, archive, unarchive.
 * Workout and nutrition plans share it; their content (`draft`) is edited by their own controllers
 * (workoutPlanController / nutritionPlanController), which call `loadPlanForEdit` first.
 *
 * Rules: utils/coachingAccess.js and docs/COACHING_PLANS_PLAN.md §4 and §6.2.
 */

const PLAN_MODELS = { workout: WorkoutPlan, nutrition: NutritionPlan };
const MEMBER_FIELDS = `name memberId phone couch_subscription_status PT_sessions_expDate ${PT_MEMBER_FIELDS}`;

function httpError(status, message, code) {
    const err = new Error(message);
    err.status = status;
    if (code) err.code = code;
    return err;
}

function planModel(kind) {
    const Model = PLAN_MODELS[kind];
    if (!Model) throw httpError(400, "Unknown plan kind", "COACHING_UNKNOWN_KIND");
    return Model;
}

function assertObjectId(id, what = "id") {
    if (!mongoose.Types.ObjectId.isValid(String(id))) throw httpError(400, `Invalid ${what}`);
}

/** The gym's coaching options for canCoachMember. */
async function coachingOptions(tenantId) {
    if (!tenantId) return { allowWithoutActivePt: false };
    const tenant = await runAsPlatform(() => Tenant.findById(tenantId).select("settings.coaching").lean());
    return { allowWithoutActivePt: Boolean(tenant?.settings?.coaching?.allowPlansWithoutActivePt) };
}

async function loadMember(memberId) {
    assertObjectId(memberId, "member id");
    const member = await Member.findById(memberId).select(MEMBER_FIELDS).lean();
    if (!member) throw httpError(404, "Member not found");
    return member;
}

/**
 * Loads the member and checks `action` ("view" | "edit" | "visibility") for this user.
 * @returns {{ member, access, options }}
 */
async function loadMemberForCoaching(user, memberId, action) {
    const member = await loadMember(memberId);
    const options = await coachingOptions(user.tenantId);
    const access = assertCoachAccess(user, member, action, options);
    return { member, access, options };
}

/**
 * Loads a plan (a Mongoose document) and its member, and checks `action` for this user.
 * Archived plans are never editable.
 */
async function loadPlan(user, kind, planId, action = "view") {
    const Model = planModel(kind);
    assertObjectId(planId, "plan id");
    const plan = await Model.findById(planId);
    if (!plan) throw httpError(404, "Plan not found");
    const { member, access, options } = await loadMemberForCoaching(user, plan.memberId, action);
    if (action === "edit" && plan.status === "archived") throw httpError(409, "Archived plans can't be changed", "COACHING_PLAN_ARCHIVED");
    return { plan, member, access, options };
}

/** For a draft edit: the caller changes `plan.draft`, then calls `saveDraft`. */
function loadPlanForEdit(user, kind, planId) {
    return loadPlan(user, kind, planId, "edit");
}

/**
 * New plan for a member. `content` is the kind's draft content. The PT period active today is recorded, and the
 * plan runs until it ends unless dates are given.
 */
async function createPlan(user, kind, memberId, { title, notes, startDate, endDate, content }) {
    const Model = planModel(kind);
    const { member, access } = await loadMemberForCoaching(user, memberId, "edit");
    const plan = new Model({
        memberId: member._id,
        coachId: member.current_couch || user.id,
        ptSubscriptionId: access.activePt?._id || null,
        title,
        notes: notes || "",
        startDate: startDate || access.activePt?.startDate || new Date(),
        endDate: endDate === undefined ? access.activePt?.endDate || null : endDate,
        draft: content || {},
        createdBy: user.id,
        updatedBy: user.id,
    });
    await plan.save();
    await audit(user, "coaching_plan_created", plan, kind);
    return plan;
}

/** Saves a draft edit and marks the plan as having unpublished changes. */
async function saveDraft(user, kind, plan, { fields = [] } = {}) {
    plan.hasUnpublishedChanges = true;
    plan.updatedBy = user.id;
    plan.markModified("draft");
    await plan.save();
    await audit(user, "coaching_plan_updated", plan, kind, { fields });
    return plan;
}

/** Copies the draft to the member-facing copy and bumps the version. */
async function publishPlan(user, kind, planId) {
    const { plan, member } = await loadPlanForEdit(user, kind, planId);
    const draft = plan.draft?.toObject ? plan.draft.toObject() : plan.draft;
    plan.published = draft;
    plan.version = (plan.version || 0) + 1;
    plan.status = "published";
    plan.publishedAt = new Date();
    plan.publishedBy = user.id;
    plan.hasUnpublishedChanges = false;
    plan.updatedBy = user.id;
    await plan.save();
    // Kept so ticks a phone logged offline against this version can be matched onto later versions.
    await CoachingPlanVersion.updateOne(
        { planId: plan._id, version: plan.version },
        { $set: { kind, content: draft || {}, publishedAt: plan.publishedAt } },
        { upsert: true }
    ).catch((error) => logger.warn("coaching", "Could not keep a copy of the published plan", { planId: String(plan._id), error: error.message }));
    await audit(user, "coaching_plan_published", plan, kind, { version: plan.version });
    coachingNotify.planPublished({ kind, plan, member }).catch(() => {});
    return plan;
}

/** Hides a plan from the member app. Allowed after the PT period ends. */
async function hidePlan(user, kind, planId, { note } = {}) {
    const { plan } = await loadPlan(user, kind, planId, "visibility");
    if (plan.visibleToMember) {
        plan.visibleToMember = false;
        plan.hiddenReason = "coach";
        plan.hiddenNote = note || null;
        plan.hiddenBy = user.id;
        plan.hiddenAt = new Date();
        plan.manuallyUnhidden = false;
        await plan.save();
        await audit(user, "coaching_plan_hidden", plan, kind, { note: note || null });
    }
    return plan;
}

/** Shows a hidden plan again. The PT-expiry job never hides it again on its own. */
async function unhidePlan(user, kind, planId) {
    const { plan } = await loadPlan(user, kind, planId, "visibility");
    if (!plan.visibleToMember) {
        const wasReason = plan.hiddenReason;
        plan.visibleToMember = true;
        plan.hiddenReason = null;
        plan.hiddenNote = null;
        plan.hiddenBy = null;
        plan.hiddenAt = null;
        plan.manuallyUnhidden = true;
        await plan.save();
        await audit(user, "coaching_plan_unhidden", plan, kind, { wasReason });
    }
    return plan;
}

/** Archives a plan: read-only history, never shown to the member. Allowed after the PT period ends. */
async function archivePlan(user, kind, planId) {
    const { plan } = await loadPlan(user, kind, planId, "visibility");
    if (plan.status !== "archived") {
        plan.status = "archived";
        plan.archivedAt = new Date();
        plan.updatedBy = user.id;
        await plan.save();
        await audit(user, "coaching_plan_archived", plan, kind);
    }
    return plan;
}

/**
 * Brings an archived plan back: a draft if it was never published, otherwise published but hidden, so an old plan
 * never reappears in the member app until the coach shows it. Allowed after the PT period ends.
 */
async function unarchivePlan(user, kind, planId) {
    const { plan } = await loadPlan(user, kind, planId, "visibility");
    if (plan.status === "archived") {
        plan.status = plan.version ? "published" : "draft";
        if (plan.version && plan.visibleToMember) {
            plan.visibleToMember = false;
            plan.hiddenReason = "coach";
            plan.hiddenNote = null;
            plan.hiddenBy = user.id;
            // The member stopped seeing it when it was archived; adherence ends the plan's window on this date.
            plan.hiddenAt = plan.archivedAt || new Date();
            plan.manuallyUnhidden = false;
        }
        plan.archivedAt = null;
        plan.updatedBy = user.id;
        await plan.save();
        await audit(user, "coaching_plan_unarchived", plan, kind);
    }
    return plan;
}

/** The list-row shape both plan kinds share. Kind controllers add their own detail. */
function serializePlanSummary(plan, kind, { access } = {}) {
    const p = plan.toObject ? plan.toObject() : plan;
    return {
        id: String(p._id),
        kind,
        memberId: String(p.memberId),
        coachId: p.coachId ? String(p.coachId._id || p.coachId) : null,
        coachName: p.coachId?.name || null,
        title: p.title,
        notes: p.notes || "",
        goal: p.draft?.goal || p.published?.goal || "general",
        startDate: p.startDate,
        endDate: p.endDate,
        status: p.status,
        version: p.version || 0,
        publishedAt: p.publishedAt,
        hasUnpublishedChanges: Boolean(p.hasUnpublishedChanges),
        visibleToMember: Boolean(p.visibleToMember),
        hiddenReason: p.hiddenReason || null,
        hiddenNote: p.hiddenNote || null,
        hiddenAt: p.hiddenAt || null,
        liveForMember: isVisibleToMember(p),
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        ...(access ? { canEdit: Boolean(access.canEdit) && p.status !== "archived", canToggleVisibility: Boolean(access.canToggleVisibility) } : {}),
    };
}

/** One kind's plans for one member, newest first, with what this user may do. */
async function listMemberPlans(user, memberId, kind) {
    const Model = planModel(kind);
    const { member, access } = await loadMemberForCoaching(user, memberId, "view");
    const heavy = kind === "workout" ? "-draft.days -published.days" : "-draft.dayTypes -published.dayTypes";
    const rows = await Model.find({ memberId: member._id }).select(heavy).populate("coachId", "name").sort({ createdAt: -1 }).lean();
    return {
        member: { id: String(member._id), name: member.name, memberId: member.memberId ?? null },
        access: { canEdit: access.canEdit, canToggleVisibility: access.canToggleVisibility, reason: access.reason, activePt: access.activePt || null },
        plans: rows.map((p) => serializePlanSummary(p, kind, { access })),
    };
}

function audit(user, action, plan, kind, meta = {}) {
    return auditLog.writeAudit({
        action,
        actor: user.id,
        actorRole: user.role,
        targetType: "coaching_plan",
        targetId: plan._id,
        meta: { kind, title: plan.title, memberId: String(plan.memberId), ...meta },
    });
}

module.exports = {
    PLAN_MODELS,
    planModel,
    httpError,
    assertObjectId,
    coachingOptions,
    loadMember,
    loadMemberForCoaching,
    loadPlan,
    loadPlanForEdit,
    createPlan,
    saveDraft,
    publishPlan,
    hidePlan,
    unhidePlan,
    archivePlan,
    unarchivePlan,
    listMemberPlans,
    serializePlanSummary,
    canCoachMember,
};

const crypto = require("crypto");
const ReferenceExercise = require("../../models/ReferenceExercise");
const CustomExercise = require("../../models/CustomExercise");
const MaintenanceItem = require("../../models/MaintenanceItem");
const WorkoutTemplate = require("../../models/WorkoutTemplate");
const lifecycle = require("./planLifecycle");
const { serializeImage } = require("../../utils/exerciseMedia");
const auditLog = require("../../utils/audit");
const { hasAccess } = require("../../utils/accessControl");

/**
 * Workout plan builder (docs/COACHING_PLANS_PLAN.md §5 C2): create, read and edit a plan's draft, gym templates,
 * and copying a member's previous plan. Access checks and the lifecycle live in planLifecycle.js.
 *
 * Every exercise row keeps a snapshot of its exercise (names, primary muscle, tracking type, thumbnail), so later
 * library edits never change a plan. A draft save refreshes the snapshot from the library. An exercise that has
 * since been archived or deleted keeps the snapshot the plan already holds; a new row must use a live exercise.
 */

const KIND = "workout";
const SNAPSHOT_FIELDS = "name primaryMuscle trackingType images archived";

const exerciseKey = (kind, id) => `${kind}:${String(id)}`;
const plain = (doc) => (doc?.toObject ? doc.toObject() : doc);

function newDayKey(taken) {
    let key;
    do key = `d${crypto.randomBytes(4).toString("hex")}`; while (taken.has(key));
    taken.add(key);
    return key;
}

/** Library exercises by "<kind>:<id>", archived ones included (the caller decides what they may do). */
async function resolveExercises(rows) {
    const ids = { reference: new Set(), custom: new Set() };
    for (const row of rows) ids[row.exerciseKind]?.add(String(row.exerciseId));
    const [reference, custom] = await Promise.all([
        ids.reference.size ? ReferenceExercise.find({ _id: { $in: [...ids.reference] } }).select(SNAPSHOT_FIELDS).lean() : [],
        ids.custom.size ? CustomExercise.find({ _id: { $in: [...ids.custom] } }).select(SNAPSHOT_FIELDS).lean() : [],
    ]);
    const out = new Map();
    for (const e of reference) out.set(exerciseKey("reference", e._id), { exercise: e, kind: "reference" });
    for (const e of custom) out.set(exerciseKey("custom", e._id), { exercise: e, kind: "custom" });
    return out;
}

/** This gym's machines by id (tenant scoped by the plugin). Inactive ones are included, for rows that hold them. */
async function resolveMachines(rows) {
    const ids = [...new Set(rows.map((r) => r.equipmentId).filter(Boolean).map(String))];
    if (!ids.length) return new Map();
    const items = await MaintenanceItem.find({ _id: { $in: ids } }).select("title active").lean();
    return new Map(items.map((i) => [String(i._id), i]));
}

function snapshotOf({ exercise, kind }) {
    const image = (exercise.images || []).map((img) => serializeImage(img, { exerciseId: kind === "custom" ? String(exercise._id) : null })).find(Boolean);
    return {
        nameSnapshot: { en: exercise.name?.en || null, ar: exercise.name?.ar || null },
        primaryMuscle: exercise.primaryMuscle || null,
        trackingType: exercise.trackingType || "reps_weight",
        thumbnailUrl: image?.url || null,
    };
}

/** Rows already in the plan (draft and published), so archived exercises and removed machines keep working. */
function existingRows(plan) {
    const byExercise = new Map();
    const machines = new Set();
    for (const content of [plan?.draft, plan?.published]) {
        for (const day of plain(content)?.days || []) {
            for (const row of day.exercises || []) {
                const key = exerciseKey(row.exerciseKind, row.exerciseId);
                if (!byExercise.has(key)) byExercise.set(key, row);
                if (row.equipmentId) machines.add(String(row.equipmentId));
            }
        }
    }
    return { byExercise, machines };
}

/**
 * Turns a validated draft (validation/workoutPlanSchemas.js) into stored content: fresh snapshots, machine labels
 * and day keys. Throws 400 for an exercise or machine this plan may not use.
 */
async function buildDraft(input, plan) {
    const rows = input.days.flatMap((d) => d.exercises);
    const [library, machines] = await Promise.all([resolveExercises(rows), resolveMachines(rows)]);
    const existing = existingRows(plan);
    const taken = new Set(input.days.map((d) => d.key).filter(Boolean));

    const days = input.days.map((day) => ({
        key: day.key || newDayKey(taken),
        name: day.name,
        weekdays: day.weekdays || [],
        notes: day.notes || "",
        exercises: day.exercises.map((row) => {
            const key = exerciseKey(row.exerciseKind, row.exerciseId);
            const found = library.get(key);
            const previous = existing.byExercise.get(key);
            let snapshot;
            if (found && !found.exercise.archived) snapshot = snapshotOf(found);
            else if (previous) {
                snapshot = {
                    nameSnapshot: plain(previous.nameSnapshot) || { en: null, ar: null },
                    primaryMuscle: previous.primaryMuscle || null,
                    trackingType: previous.trackingType || "reps_weight",
                    thumbnailUrl: previous.thumbnailUrl || null,
                };
            } else {
                throw lifecycle.httpError(400, "An exercise in this plan is no longer in the library. Pick another one", "WORKOUT_UNKNOWN_EXERCISE");
            }

            let equipmentId = row.equipmentId || null;
            let equipmentLabel = row.equipmentLabel || null;
            if (equipmentId) {
                const machine = machines.get(String(equipmentId));
                const keptFromBefore = existing.machines.has(String(equipmentId));
                if (machine && (machine.active || keptFromBefore)) equipmentLabel = equipmentLabel || machine.title;
                else if (!keptFromBefore) throw lifecycle.httpError(400, "That machine isn't in this gym", "WORKOUT_UNKNOWN_MACHINE");
            }

            return {
                exerciseKind: row.exerciseKind,
                exerciseId: row.exerciseId,
                ...snapshot,
                equipmentId,
                equipmentLabel,
                supersetGroup: row.supersetGroup ? row.supersetGroup.toUpperCase() : null,
                restSec: row.restSec ?? null,
                tempo: row.tempo || null,
                notes: row.notes || "",
                sets: (row.sets || []).map((s) => ({
                    type: s.type || "working",
                    reps: s.reps ?? null,
                    repsMax: s.repsMax ?? null,
                    durationSec: s.durationSec ?? null,
                    distanceM: s.distanceM ?? null,
                    targetWeightKg: s.targetWeightKg ?? null,
                    targetRpe: s.targetRpe ?? null,
                })),
            };
        }),
    }));
    return { goal: input.goal || "general", days };
}

/** Stored days copied for a new plan or template: new row ids, same snapshots. */
function cloneDays(days) {
    return (plain(days) || []).map((day) => ({
        key: day.key,
        name: day.name,
        weekdays: [...(day.weekdays || [])],
        notes: day.notes || "",
        exercises: (day.exercises || []).map((row) => {
            const { _id, ...rest } = plain(row);
            return { ...rest, sets: (rest.sets || []).map((s) => ({ ...plain(s) })) };
        }),
    }));
}

function serializeContent(content) {
    const c = plain(content);
    if (!c) return null;
    return {
        goal: c.goal || "general",
        days: (c.days || []).map((day) => ({
            key: day.key,
            name: day.name,
            weekdays: day.weekdays || [],
            notes: day.notes || "",
            exercises: (day.exercises || []).map((row) => ({
                id: row._id ? String(row._id) : null,
                exerciseKind: row.exerciseKind,
                exerciseId: String(row.exerciseId),
                nameSnapshot: { en: row.nameSnapshot?.en || null, ar: row.nameSnapshot?.ar || null },
                primaryMuscle: row.primaryMuscle || null,
                trackingType: row.trackingType || "reps_weight",
                thumbnailUrl: row.thumbnailUrl || null,
                equipmentId: row.equipmentId ? String(row.equipmentId) : null,
                equipmentLabel: row.equipmentLabel || null,
                supersetGroup: row.supersetGroup || null,
                restSec: row.restSec ?? null,
                tempo: row.tempo || null,
                notes: row.notes || "",
                sets: (row.sets || []).map((s) => ({
                    type: s.type || "working",
                    reps: s.reps ?? null,
                    repsMax: s.repsMax ?? null,
                    durationSec: s.durationSec ?? null,
                    distanceM: s.distanceM ?? null,
                    targetWeightKg: s.targetWeightKg ?? null,
                    targetRpe: s.targetRpe ?? null,
                })),
            })),
        })),
    };
}

function serializeAccess(access) {
    return {
        canEdit: Boolean(access?.canEdit),
        canToggleVisibility: Boolean(access?.canToggleVisibility),
        reason: access?.reason || null,
        activePt: access?.activePt || null,
    };
}

/** The builder's view of a plan: summary, draft, published copy, member and what this user may do. */
function serializeFullPlan(plan, { member, access }) {
    const summary = lifecycle.serializePlanSummary(plan, KIND, { access });
    return {
        plan: {
            ...summary,
            ptSubscriptionId: plan.ptSubscriptionId ? String(plan.ptSubscriptionId) : null,
            draft: serializeContent(plan.draft) || { goal: "general", days: [] },
            published: serializeContent(plan.published),
        },
        member: member ? { id: String(member._id), name: member.name, memberId: member.memberId ?? null } : null,
        access: serializeAccess(access),
    };
}

async function getWorkoutPlan(user, planId) {
    const { plan, member, access } = await lifecycle.loadPlan(user, KIND, planId, "view");
    return serializeFullPlan(plan, { member, access });
}

/** The template's content, for a new plan. */
async function templateContent(templateId) {
    lifecycle.assertObjectId(templateId, "template id");
    const template = await WorkoutTemplate.findById(templateId).lean();
    if (!template) throw lifecycle.httpError(404, "Template not found");
    return { template, content: { goal: template.goal || "general", days: cloneDays(template.days) } };
}

/** A previous plan of the same member, for a new plan (for example the last PT period's). */
async function previousPlanContent(user, planId, memberId) {
    const { plan } = await lifecycle.loadPlan(user, KIND, planId, "view");
    if (String(plan.memberId) !== String(memberId)) {
        throw lifecycle.httpError(400, "You can only copy a plan of the same member", "WORKOUT_COPY_OTHER_MEMBER");
    }
    const source = plain(plan.draft)?.days?.length ? plain(plan.draft) : plain(plan.published) || plain(plan.draft) || {};
    return { plan, content: { goal: source.goal || "general", days: cloneDays(source.days) } };
}

/** POST /api/coaching/workout-plans: blank, from a gym template, or copied from the member's previous plan. */
async function createWorkoutPlan(user, body) {
    // Check the member first, so nobody learns about templates or plans through a refused request.
    await lifecycle.loadMemberForCoaching(user, body.memberId, "edit");
    let content = { goal: body.goal || "general", days: [] };
    let source = null;
    if (body.fromTemplateId) {
        const { template, content: c } = await templateContent(body.fromTemplateId);
        content = { ...c, goal: body.goal || c.goal };
        source = { fromTemplateId: String(template._id) };
    } else if (body.copyFromPlanId) {
        const { plan, content: c } = await previousPlanContent(user, body.copyFromPlanId, body.memberId);
        content = { ...c, goal: body.goal || c.goal };
        source = { copyFromPlanId: String(plan._id) };
    }
    const plan = await lifecycle.createPlan(user, KIND, body.memberId, {
        title: body.title,
        notes: body.notes,
        startDate: body.startDate || undefined,
        endDate: body.endDate === null ? undefined : body.endDate,
        content,
    });
    if (source) {
        await audit(user, "coaching_plan_updated", { targetType: "coaching_plan", targetId: plan._id, meta: { kind: KIND, title: plan.title, memberId: String(plan.memberId), ...source } });
    }
    return getWorkoutPlan(user, plan._id);
}

/** PATCH /api/coaching/workout-plans/:id: plan details and the draft. */
async function updateWorkoutPlan(user, planId, body) {
    const { plan } = await lifecycle.loadPlanForEdit(user, KIND, planId);
    const fields = [];
    for (const field of ["title", "notes", "startDate", "endDate"]) {
        if (body[field] === undefined) continue;
        plan[field] = body[field];
        fields.push(field);
    }
    if (plan.startDate && plan.endDate && new Date(plan.endDate) < new Date(plan.startDate)) {
        throw lifecycle.httpError(400, "The end date is before the start date");
    }
    if (body.draft) {
        plan.draft = await buildDraft(body.draft, plan);
        fields.push("draft");
    }
    await lifecycle.saveDraft(user, KIND, plan, { fields });
    return getWorkoutPlan(user, plan._id);
}

// ── Templates ────────────────────────────────────────────────────────────────

function serializeTemplate(t, user) {
    const days = t.days || [];
    return {
        id: String(t._id),
        name: t.name,
        goal: t.goal || "general",
        notes: t.notes || "",
        dayCount: days.length,
        exerciseCount: days.reduce((n, d) => n + (d.exercises?.length || 0), 0),
        dayNames: days.map((d) => d.name),
        createdBy: t.createdBy ? String(t.createdBy._id || t.createdBy) : null,
        createdByName: t.createdBy?.name || null,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        canDelete: canDeleteTemplate(user, t),
    };
}

function canDeleteTemplate(user, template) {
    const creator = String(template.createdBy?._id || template.createdBy || "");
    return creator === String(user.id) || hasAccess(user, "coach_templates_delete");
}

/** Every template in the gym, by name. */
async function listTemplates(user) {
    const rows = await WorkoutTemplate.find({}).select("name goal notes days.name days.exercises.exerciseId createdBy createdAt updatedAt")
        .populate("createdBy", "name").sort({ name: 1 }).limit(500).lean();
    return { templates: rows.map((t) => serializeTemplate(t, user)) };
}

/** Saves a plan's draft as a gym template. Anyone who can open the plan can do this. */
async function saveTemplate(user, { planId, name, goal, notes }) {
    const { plan } = await lifecycle.loadPlan(user, KIND, planId, "view");
    const draft = plain(plan.draft) || {};
    if (!draft.days?.length) throw lifecycle.httpError(400, "Add at least one day before saving a template", "WORKOUT_TEMPLATE_EMPTY");
    const template = await WorkoutTemplate.create({
        name,
        goal: goal || draft.goal || "general",
        notes: notes || "",
        days: cloneDays(draft.days),
        sourcePlanId: plan._id,
        createdBy: user.id,
        updatedBy: user.id,
    });
    await audit(user, "coaching_template_saved", { targetType: "coaching_plan", targetId: template._id, meta: { kind: KIND, name, planId: String(plan._id) } });
    return { template: serializeTemplate(plain(template), user) };
}

/** Deletes a template: its creator, or anyone with the coach_templates_delete access key. Plans made from it are not affected. */
async function deleteTemplate(user, templateId) {
    lifecycle.assertObjectId(templateId, "template id");
    const template = await WorkoutTemplate.findById(templateId).select("name createdBy").lean();
    if (!template) throw lifecycle.httpError(404, "Template not found");
    if (!canDeleteTemplate(user, template)) throw lifecycle.httpError(403, "Only the coach who saved this template, or someone allowed to delete any template, can delete it", "WORKOUT_TEMPLATE_NOT_YOURS");
    await WorkoutTemplate.deleteOne({ _id: template._id });
    await audit(user, "coaching_template_deleted", { targetType: "coaching_plan", targetId: template._id, meta: { kind: "workout", name: template.name } });
    return { deleted: true };
}

function audit(user, action, { targetType, targetId, meta }) {
    return auditLog.writeAudit({ action, actor: user.id, actorRole: user.role, targetType, targetId, meta });
}

module.exports = {
    buildDraft,
    cloneDays,
    serializeContent,
    serializeFullPlan,
    getWorkoutPlan,
    createWorkoutPlan,
    updateWorkoutPlan,
    listTemplates,
    saveTemplate,
    deleteTemplate,
    canDeleteTemplate,
};

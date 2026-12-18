const Member = require("../../models/Member");
const BodyMeasurement = require("../../models/BodyMeasurement");
const ReferenceFood = require("../../models/ReferenceFood");
const CustomFood = require("../../models/CustomFood");
const NutritionTemplate = require("../../models/NutritionTemplate");
const lifecycle = require("./planLifecycle");
const auditLog = require("../../utils/audit");
const { staffMeasurementFilter } = require("../../utils/coachingAccess");
const { hasAccess } = require("../../utils/accessControl");
const math = require("./nutritionMath");

/**
 * Nutrition plan content (C3): create, read and edit drafts, the targets helper, and gym-wide templates.
 * Access and lifecycle always go through planLifecycle.js; this file never decides who may act.
 *
 * Item rule (snapshot rule, docs/COACHING_PLANS_PLAN.md §3.4): the server recomputes every item. The client
 * sends only { foodKind, foodId, quantity, unitLabel }. A new item (or a changed food) is looked up and its name
 * and per-100 g values are snapshotted; an existing item whose food didn't change keeps its snapshot, so later
 * edits to the food database never change it. grams = quantity × serving grams (or quantity when the unit is g);
 * nutrients = per-100 g × grams / 100.
 */

const KIND = "nutrition";
const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const SNAPSHOT_KEYS = ["kcal", "protein", "carbs", "fat", "fiber", "sugar", "satFat", "sodiumMg"];

const { httpError } = lifecycle;
const round1 = (v) => Math.round(v * 10) / 10;
const plain = (doc) => (doc?.toObject ? doc.toObject() : doc);

/** Deep copy without Mongo `_id`s, so copied content gets fresh ids. */
function stripIds(value) {
    if (Array.isArray(value)) return value.map(stripIds);
    if (value && typeof value === "object" && !(value instanceof Date)) {
        if (value._bsontype === "ObjectId" || value.constructor?.name === "ObjectId") return String(value);
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (k === "_id" || k === "id") continue;
            out[k] = stripIds(v);
        }
        return out;
    }
    return value;
}

function defaultContent(goal = "general") {
    return {
        goal,
        targets: {},
        tolerancePct: 5,
        dayMode: "same",
        dayTypes: [{ key: "all", name: "Every day", weekdays: ALL_WEEKDAYS, meals: [] }],
    };
}

// ---------------------------------------------------------------- item recompute

const isGrams = (unit) => !unit || String(unit).trim().toLowerCase() === "g";
const foodKey = (kind, id) => `${kind}:${id}`;

function eachItem(dayTypes, fn) {
    for (const dt of dayTypes || []) {
        for (const meal of dt.meals || []) {
            for (const item of meal.items || []) {
                fn(item, meal, false);
                for (const alt of item.alternatives || []) fn(alt, meal, true);
            }
        }
    }
}

/** Existing items and alternatives of a stored draft, by id. */
function indexExisting(draft) {
    const map = new Map();
    eachItem(plain(draft)?.dayTypes, (item) => {
        if (item?._id) map.set(String(item._id), item);
    });
    return map;
}

function sameFood(existing, item) {
    return existing && existing.foodKind === item.foodKind && String(existing.foodId) === String(item.foodId);
}

function findServing(food, unitLabel) {
    const wanted = String(unitLabel).trim().toLowerCase();
    return (food?.servings || []).find((s) =>
        [s.label?.en, s.label?.ar].some((l) => l && String(l).trim().toLowerCase() === wanted)
    );
}

function snapshotPer100g(per100g) {
    const out = {};
    for (const k of SNAPSHOT_KEYS) out[k] = per100g?.[k] ?? null;
    return out;
}

async function loadFoods(refs) {
    const byKind = { reference: new Set(), custom: new Set() };
    for (const { kind, id } of refs) byKind[kind].add(String(id));
    const select = "name per100g servings archived";
    const [reference, custom] = await Promise.all([
        byKind.reference.size ? ReferenceFood.find({ _id: { $in: [...byKind.reference] } }).select(select).lean() : [],
        byKind.custom.size ? CustomFood.find({ _id: { $in: [...byKind.custom] } }).select(select).lean() : [],
    ]);
    const foods = new Map();
    for (const f of reference || []) foods.set(foodKey("reference", f._id), f);
    for (const f of custom || []) foods.set(foodKey("custom", f._id), f);
    return foods;
}

/** Grams for one unit of `unitLabel`, from the food's servings. */
function unitGramsFromFood(food, unitLabel, mealName) {
    if (isGrams(unitLabel)) return 1;
    const serving = findServing(food, unitLabel);
    if (!serving) throw httpError(400, `Unknown serving "${unitLabel}" in ${mealName}`, "NUTRITION_UNKNOWN_UNIT");
    return Number(serving.grams);
}

/**
 * Recomputes every item and alternative of `dayTypes` (validated request data) against the stored draft.
 * @returns the dayTypes ready to store.
 */
async function recomputeDayTypes(dayTypes, existingDraft) {
    const existing = indexExisting(existingDraft);

    // Pass 1: which foods must be read from the database?
    const needed = [];
    eachItem(dayTypes, (item) => {
        const old = item._id ? existing.get(String(item._id)) : null;
        const keep = sameFood(old, item);
        const unitChanged = keep && !isGrams(item.unitLabel) && item.unitLabel !== old.unitLabel;
        if (!keep || unitChanged) needed.push({ kind: item.foodKind, id: item.foodId });
    });
    const foods = needed.length ? await loadFoods(needed) : new Map();

    // Pass 2: build stored items.
    const build = (item, meal) => {
        const old = item._id ? existing.get(String(item._id)) : null;
        const keep = sameFood(old, item);
        const food = foods.get(foodKey(item.foodKind, item.foodId));
        const unitLabel = isGrams(item.unitLabel) ? "g" : item.unitLabel.trim();

        let nameSnapshot;
        let per100gSnapshot;
        let unitGrams;
        if (keep) {
            nameSnapshot = { en: old.nameSnapshot?.en ?? null, ar: old.nameSnapshot?.ar ?? null };
            per100gSnapshot = old.per100gSnapshot;
            if (isGrams(unitLabel)) unitGrams = 1;
            else if (unitLabel === old.unitLabel && Number(old.quantity) > 0) unitGrams = Number(old.grams) / Number(old.quantity);
            else if (food) unitGrams = unitGramsFromFood(food, unitLabel, meal.name);
            else throw httpError(400, `The food for this item is no longer available; use grams (${meal.name})`, "NUTRITION_UNKNOWN_UNIT");
        } else {
            if (!food) throw httpError(400, `Unknown food in ${meal.name}`, "NUTRITION_UNKNOWN_FOOD");
            nameSnapshot = { en: food.name?.en || null, ar: food.name?.ar || null };
            per100gSnapshot = snapshotPer100g(food.per100g);
            unitGrams = unitGramsFromFood(food, unitLabel, meal.name);
        }

        const grams = round1(Number(item.quantity) * unitGrams);
        return {
            ...(item._id ? { _id: item._id } : {}),
            foodKind: item.foodKind,
            foodId: item.foodId,
            nameSnapshot,
            per100gSnapshot,
            quantity: item.quantity,
            unitLabel,
            grams,
            ...math.itemNutrients(per100gSnapshot, grams),
        };
    };

    return dayTypes.map((dt) => ({
        key: dt.key,
        name: dt.name,
        weekdays: [...new Set(dt.weekdays || [])].sort(),
        targets: dt.targets && Object.values(dt.targets).some((v) => v != null) ? dt.targets : null,
        meals: (dt.meals || []).map((meal) => ({
            ...(meal._id ? { _id: meal._id } : {}),
            name: meal.name,
            time: meal.time || null,
            notes: meal.notes || "",
            items: (meal.items || []).map((item) => ({
                ...build(item, meal),
                alternatives: (item.alternatives || []).map((alt) => build(alt, meal)),
            })),
        })),
    }));
}

// ---------------------------------------------------------------- serialisation

function accessView(access, plan) {
    return {
        canEdit: Boolean(access?.canEdit) && plan.status !== "archived",
        canToggleVisibility: Boolean(access?.canToggleVisibility),
        reason: access?.reason || null,
        activePt: access?.activePt || null,
    };
}

function serializeDetail(planDoc, member, access) {
    const plan = plain(planDoc);
    const draft = plan.draft || null;
    const published = plan.published || null;
    return {
        plan: lifecycle.serializePlanSummary(plan, KIND, { access }),
        member: member ? { id: String(member._id), name: member.name, memberId: member.memberId ?? null } : null,
        access: accessView(access, plan),
        draft,
        published,
        totals: { draft: math.computePlanTotals(draft), published: math.computePlanTotals(published) },
    };
}

// ---------------------------------------------------------------- plans

async function createNutritionPlan(user, body) {
    let content;
    if (body.fromTemplateId) {
        lifecycle.assertObjectId(body.fromTemplateId, "template id");
        const template = await NutritionTemplate.findById(body.fromTemplateId).lean();
        if (!template) throw httpError(404, "Template not found");
        content = stripIds(template.content || {});
    } else if (body.copyFromPlanId) {
        const { plan: source } = await lifecycle.loadPlan(user, KIND, body.copyFromPlanId, "view");
        if (String(source.memberId) !== String(body.memberId)) {
            throw httpError(400, "You can only copy a plan of the same member", "NUTRITION_COPY_OTHER_MEMBER");
        }
        content = stripIds(plain(source.draft) || {});
    } else {
        content = defaultContent(body.goal);
    }
    if (body.goal) content.goal = body.goal;
    if (!content.dayTypes?.length) {
        content.dayMode = "same";
        content.dayTypes = defaultContent().dayTypes;
    }

    const plan = await lifecycle.createPlan(user, KIND, body.memberId, {
        title: body.title,
        notes: body.notes,
        startDate: body.startDate ?? undefined,
        endDate: body.endDate === undefined ? undefined : body.endDate,
        content,
    });
    return getNutritionPlan(user, plan._id);
}

async function getNutritionPlan(user, planId) {
    const { plan, member, access } = await lifecycle.loadPlan(user, KIND, planId, "view");
    return serializeDetail(plan, member, access);
}

/** PATCH: `meta` (title, notes, dates) and/or `draft` (goal, targets, tolerance, dayMode + dayTypes). */
async function updateNutritionPlan(user, planId, { meta, draft }) {
    const { plan, member, access } = await lifecycle.loadPlanForEdit(user, KIND, planId);
    const fields = [];

    if (meta) {
        for (const key of ["title", "notes", "startDate", "endDate"]) {
            if (meta[key] !== undefined) {
                plan[key] = meta[key];
                fields.push(key);
            }
        }
        if (plan.startDate && plan.endDate && new Date(plan.endDate) < new Date(plan.startDate)) {
            throw httpError(400, "The end date can't be before the start date");
        }
    }

    if (draft) {
        const current = plain(plan.draft) || {};
        const next = { ...current };
        for (const key of ["goal", "targets", "tolerancePct", "dayMode"]) {
            if (draft[key] !== undefined) {
                next[key] = draft[key];
                fields.push(`draft.${key}`);
            }
        }
        if (draft.dayTypes) {
            next.dayTypes = await recomputeDayTypes(draft.dayTypes, current);
            fields.push("draft.dayTypes");
        }
        plan.draft = next;
    }

    await lifecycle.saveDraft(user, KIND, plan, { fields });
    return serializeDetail(plan, member, access);
}

// ---------------------------------------------------------------- targets helper

/**
 * Suggested targets. With a memberId, missing inputs are filled from the member's latest body measurement
 * (weight, body fat %, measured BMR, height from BMI) and profile (sex, age). Values sent by the coach win.
 */
async function suggestTargetsFor(user, body) {
    const prefill = {};
    let measuredAt = null;
    if (body.memberId) {
        const { member } = await lifecycle.loadMemberForCoaching(user, body.memberId, "view");
        const [profile, latest] = await Promise.all([
            Member.findById(body.memberId).select("gender birthdate").lean(),
            BodyMeasurement.findOne({ memberId: body.memberId, deletedAt: null, ...staffMeasurementFilter([member]) }).sort({ measuredAt: -1 }).lean(),
        ]);
        if (profile?.gender) prefill.sex = profile.gender;
        const age = math.ageFromBirthdate(profile?.birthdate);
        if (age) prefill.age = age;
        if (latest) {
            measuredAt = latest.measuredAt || null;
            if (latest.weightKg) prefill.weightKg = latest.weightKg;
            if (latest.bodyFatPct != null) prefill.bodyFatPct = latest.bodyFatPct;
            if (latest.bmrKcal) prefill.bmrKcal = latest.bmrKcal;
            const h = math.heightFromBmi(latest.weightKg, latest.bmi);
            if (h) prefill.heightCm = h;
        }
    }
    const input = { ...prefill };
    for (const key of ["weightKg", "heightCm", "age", "sex", "bodyFatPct", "bmrKcal"]) {
        if (body[key] != null) input[key] = body[key];
    }
    input.activity = body.activity;
    input.goal = body.goal;
    return { input, prefill, measuredAt, suggestion: math.suggestTargets(input) };
}

// ---------------------------------------------------------------- templates

function serializeTemplate(t, user) {
    const content = t.content || {};
    const dayTypes = content.dayTypes || [];
    return {
        id: String(t._id),
        name: t.name,
        description: t.description || "",
        goal: content.goal || "general",
        dayMode: content.dayMode || "same",
        targets: content.targets || {},
        dayTypeCount: dayTypes.length,
        mealCount: dayTypes.reduce((n, d) => n + (d.meals || []).length, 0),
        createdBy: t.createdBy ? String(t.createdBy._id || t.createdBy) : null,
        createdByName: t.createdBy?.name || null,
        createdAt: t.createdAt,
        canDelete: Boolean(user) && (String(t.createdBy?._id || t.createdBy || "") === String(user.id) || hasAccess(user, "coach_templates_delete")),
    };
}

async function listTemplates(user) {
    const rows = await NutritionTemplate.find({}).populate("createdBy", "name").sort({ createdAt: -1 }).limit(200).lean();
    return { templates: rows.map((t) => serializeTemplate(t, user)) };
}

/** Saves a plan's current draft as a gym-wide template. Anyone who may view the plan may save it. */
async function saveTemplate(user, { planId, name, description }) {
    const { plan } = await lifecycle.loadPlan(user, KIND, planId, "view");
    const template = await NutritionTemplate.create({
        name,
        description: description || "",
        content: stripIds(plain(plan.draft) || {}),
        sourcePlanId: plan._id,
        createdBy: user.id,
        updatedBy: user.id,
    });
    await auditLog.writeAudit({
        action: "coaching_template_saved",
        actor: user.id,
        actorRole: user.role,
        targetType: "coaching_plan",
        targetId: plan._id,
        meta: { kind: KIND, templateId: String(template._id), name },
    });
    return { template: serializeTemplate(plain(template), user) };
}

/** Deletes a template: its author, or anyone with the coach_templates_delete access key. */
async function deleteTemplate(user, templateId) {
    lifecycle.assertObjectId(templateId, "template id");
    const template = await NutritionTemplate.findById(templateId).select("name createdBy").lean();
    if (!template) throw httpError(404, "Template not found");
    if (String(template.createdBy) !== String(user.id) && !hasAccess(user, "coach_templates_delete")) {
        throw httpError(403, "Only the template's author, or someone allowed to delete any template, can delete it", "NUTRITION_TEMPLATE_FORBIDDEN");
    }
    await NutritionTemplate.deleteOne({ _id: templateId });
    await auditLog.writeAudit({
        action: "coaching_template_deleted",
        actor: user.id,
        actorRole: user.role,
        targetType: "coaching_plan",
        targetId: template._id,
        meta: { kind: KIND, name: template.name },
    });
    return { ok: true };
}

module.exports = {
    defaultContent,
    stripIds,
    recomputeDayTypes,
    createNutritionPlan,
    getNutritionPlan,
    updateNutritionPlan,
    suggestTargetsFor,
    listTemplates,
    saveTemplate,
    deleteTemplate,
};

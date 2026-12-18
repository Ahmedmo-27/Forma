/**
 * Member app coaching (docs/COACHING_PLANS_PLAN.md §5 C5–C6): today's workout and meals with ticks, plan overview,
 * adherence history, and InBody self-logging. Runs inside the member's tenant context (protectMember), so every
 * query is scoped to the gym by the tenant plugin; every query is also scoped to the signed-in member.
 *
 * Members only ever see a plan's `published` content, and only while coachingPlanSchemas.isVisibleToMember()
 * says so. Drafts are never selected.
 */
const WorkoutPlan = require("../../models/WorkoutPlan");
const NutritionPlan = require("../../models/NutritionPlan");
const WorkoutLog = require("../../models/WorkoutLog");
const NutritionLog = require("../../models/NutritionLog");
const BodyMeasurement = require("../../models/BodyMeasurement");
const Member = require("../../models/Member");
const CoachingPlanVersion = require("../../models/CoachingPlanVersion");
const remap = require("./logRemap");
const { feedbackView } = require("./workoutFeedback");
const { isVisibleToMember } = require("../../models/coachingPlanSchemas");
const { localDateKey, addLocalDays, weekdayOfKey } = require("../bi/time");
const coachingNotify = require("./coachingNotify");
const storageService = require("../storageService");
const { activePtSubscription, PT_MEMBER_FIELDS } = require("../../utils/coachingAccess");
const ReferenceExercise = require("../../models/ReferenceExercise");
const CustomExercise = require("../../models/CustomExercise");
const { serializeExercise, equipmentFor } = require("../exercises/exerciseSearch");
const { serializeImage } = require("../../utils/exerciseMedia");
const logger = require("../../utils/logger");

const DEFAULT_TZ = "Africa/Cairo";
// Ticks may be logged for the last week, and for tomorrow (time zone slack on the phone).
const LOG_PAST_DAYS = 7;
const LOG_FUTURE_DAYS = 1;
const HISTORY_DEFAULT_DAYS = 30;
const HISTORY_MAX_DAYS = 120;
const EXERCISE_IMAGE_URL_SECONDS = 24 * 60 * 60;
const DELETE_WINDOW_MS = 24 * 60 * 60 * 1000;
const PLAN_FIELDS = "memberId title notes startDate endDate status version publishedAt visibleToMember hiddenReason published";
const MEASUREMENT_FIELDS = [
    "weightKg",
    "skeletalMuscleMassKg",
    "bodyFatMassKg",
    "bodyFatPct",
    "bmi",
    "visceralFatLevel",
    "bmrKcal",
    "totalBodyWaterL",
    "proteinKg",
    "mineralKg",
    "inbodyScore",
];
const DELTA_FIELDS = ["weightKg", "skeletalMuscleMassKg", "bodyFatMassKg", "bodyFatPct", "visceralFatLevel"];
const NUTRIENTS = ["kcal", "proteinG", "carbsG", "fatG", "fiberG"];
const TARGET_FIELDS = ["kcal", "proteinG", "carbsG", "fatG", "fiberG", "waterL"];

class CoachingError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function tenantTimeZone(tenant) {
    return tenant?.settings?.locale?.timezone || DEFAULT_TZ;
}

function todayKey(tenant, now = new Date()) {
    return localDateKey(now, tenantTimeZone(tenant));
}

function plain(doc) {
    if (!doc) return doc;
    return typeof doc.toObject === "function" ? doc.toObject() : doc;
}

function round(n, places = 1) {
    const f = 10 ** places;
    return Math.round((Number(n) || 0) * f) / f;
}

// ---------------------------------------------------------------------------------------------------------------
// Plans

/** Published plans of this member, newest first. Never selects `draft`. */
async function loadPublishedPlans(Model, memberId) {
    return Model.find({ memberId, status: "published" })
        .select(PLAN_FIELDS)
        .sort({ publishedAt: -1, _id: -1 })
        .lean()
        .exec();
}

/**
 * Why there is no plan to show, without leaking anything about it:
 * "none" (nothing published), "pt_expired" (hidden when the PT period ended) or "hidden" (hidden by the coach,
 * or outside its dates).
 */
function emptyReason(plans) {
    if (!plans.length) return "none";
    if (plans.some((p) => p.hiddenReason === "pt_expired" && !p.visibleToMember)) return "pt_expired";
    return "hidden";
}

/** The plan the member works from now (newest visible), and the empty-state reason when there is none. */
async function activePlan(Model, memberId, now = new Date()) {
    const plans = await loadPublishedPlans(Model, memberId);
    const visible = plans.find((p) => p.published && isVisibleToMember(p, now));
    return visible ? { plan: visible, reason: null } : { plan: null, reason: emptyReason(plans) };
}

function planHeader(plan) {
    return {
        id: String(plan._id),
        title: plan.title,
        notes: plan.notes || "",
        version: plan.version,
        startDate: plan.startDate || null,
        endDate: plan.endDate || null,
        publishedAt: plan.publishedAt || null,
        goal: plan.published?.goal || "general",
    };
}

/**
 * An exercise's pictures as the app can load them: { url, position }. Gym uploads are private and the app's image
 * widget sends no token, so they get a temporary signed link. A picture that can't be signed is left out.
 */
async function memberImages(exercise) {
    const out = await Promise.all((exercise.images || []).map(async (image) => {
        if (image?.source !== "upload") {
            const shared = serializeImage(image);
            return shared && { url: shared.url, position: shared.position };
        }
        try {
            const url = await storageService.getSignedUrl(String(exercise.tenantId), image.key, EXERCISE_IMAGE_URL_SECONDS);
            return { url, position: image.position || "demo" };
        } catch (error) {
            logger.error("coaching", "Could not sign exercise picture", { exerciseId: String(exercise._id), error: error.message });
            return null;
        }
    }));
    return out.filter(Boolean);
}

/** Current first picture of each custom exercise in these days, by id; the plan's own copy may predate the upload. */
async function customThumbnails(days) {
    const ids = [...new Set(days.flatMap((d) => d.exercises || [])
        .filter((ex) => ex.exerciseKind === "custom" && ex.exerciseId)
        .map((ex) => String(ex.exerciseId)))];
    if (!ids.length) return new Map();
    const exercises = await CustomExercise.find({ _id: { $in: ids } }).select("images tenantId").lean().exec();
    return new Map(await Promise.all(exercises.map(async (ex) => {
        const [first] = await memberImages({ ...ex, images: (ex.images || []).slice(0, 1) });
        return [String(ex._id), first?.url || null];
    })));
}

function exerciseView(ex, thumbnails) {
    return {
        exerciseKind: ex.exerciseKind || null,
        exerciseId: ex.exerciseId ? String(ex.exerciseId) : null,
        name: { en: ex.nameSnapshot?.en || null, ar: ex.nameSnapshot?.ar || null },
        primaryMuscle: ex.primaryMuscle || null,
        trackingType: ex.trackingType || "reps_weight",
        thumbnailUrl: ex.exerciseKind === "custom" ? thumbnails.get(String(ex.exerciseId)) || null : ex.thumbnailUrl || null,
        equipmentLabel: ex.equipmentLabel || null,
        supersetGroup: ex.supersetGroup || null,
        restSec: ex.restSec ?? null,
        tempo: ex.tempo || null,
        notes: ex.notes || "",
        sets: (ex.sets || []).map((s) => ({
            type: s.type || "working",
            reps: s.reps ?? null,
            repsMax: s.repsMax ?? null,
            durationSec: s.durationSec ?? null,
            distanceM: s.distanceM ?? null,
            targetWeightKg: s.targetWeightKg ?? null,
            targetRpe: s.targetRpe ?? null,
        })),
    };
}

function daySummary(day) {
    const exercises = day.exercises || [];
    return {
        key: day.key,
        name: day.name,
        weekdays: day.weekdays || [],
        exerciseCount: exercises.length,
        setCount: exercises.reduce((n, ex) => n + (ex.sets || []).length, 0),
    };
}

function dayView(day, thumbnails) {
    return {
        key: day.key,
        name: day.name,
        weekdays: day.weekdays || [],
        notes: day.notes || "",
        exercises: (day.exercises || []).map((ex) => exerciseView(ex, thumbnails)),
    };
}

/** The workout day scheduled on a weekday (0 = Sunday), or null for a rest day. */
function workoutDayForWeekday(plan, weekday) {
    const days = plan?.published?.days || [];
    return days.find((d) => (d.weekdays || []).includes(weekday)) || null;
}

function sumNutrients(items) {
    const total = Object.fromEntries(NUTRIENTS.map((k) => [k, 0]));
    for (const it of items) for (const k of NUTRIENTS) total[k] += Number(it?.[k]) || 0;
    return Object.fromEntries(NUTRIENTS.map((k) => [k, round(total[k])]));
}

function effectiveTargets(plan, dayType) {
    const base = plain(plan?.published?.targets) || {};
    const own = plain(dayType?.targets) || {};
    const out = {};
    for (const k of TARGET_FIELDS) out[k] = own[k] ?? base[k] ?? null;
    return out;
}

function itemView(it) {
    return {
        name: { en: it.nameSnapshot?.en || null, ar: it.nameSnapshot?.ar || null },
        quantity: it.quantity,
        unitLabel: it.unitLabel || "g",
        grams: it.grams,
        ...Object.fromEntries(NUTRIENTS.map((k) => [k, round(it[k])])),
    };
}

function dayTypeView(plan, dayType) {
    const meals = (dayType.meals || []).map((m) => {
        const items = m.items || [];
        return {
            name: m.name,
            time: m.time || null,
            notes: m.notes || "",
            items: items.map((it) => ({ ...itemView(it), alternatives: (it.alternatives || []).map(itemView) })),
            totals: sumNutrients(items),
        };
    });
    return {
        key: dayType.key,
        name: dayType.name,
        weekdays: dayType.weekdays || [],
        targets: effectiveTargets(plan, dayType),
        meals,
        totals: sumNutrients(meals.map((m) => m.totals)),
    };
}

/**
 * Which nutrition day type applies on a weekday:
 *   same         → the one day type.
 *   training_rest → "training" when a workout day is scheduled (or, with no workout plan, when the coach put the
 *                  weekday on a day type), else "rest".
 *   per_weekday  → the day type that lists the weekday.
 */
function nutritionDayTypeFor(plan, weekday, { trainingDay = null } = {}) {
    const content = plan?.published;
    const types = content?.dayTypes || [];
    if (!types.length) return null;
    const mode = content.dayMode || "same";
    if (mode === "same") return types[0];
    const byWeekday = types.find((t) => (t.weekdays || []).includes(weekday)) || null;
    if (mode === "per_weekday") return byWeekday;

    const isTraining = (t) => t.key === "training" || /train|تمرين/i.test(t.name || "");
    const isRest = (t) => t.key === "rest" || /rest|راحة/i.test(t.name || "");
    const training = types.find(isTraining) || types[0];
    const rest = types.find((t) => t !== training && isRest(t)) || types.find((t) => t !== training) || training;
    if (trainingDay === true) return training;
    if (trainingDay === false) return rest;
    return byWeekday || rest;
}

// ---------------------------------------------------------------------------------------------------------------
// Logs

function workoutLogView(log) {
    if (!log) return { entries: [], completedAt: null, planVersion: null, dayKey: null };
    return {
        dayKey: log.dayKey,
        planVersion: log.planVersion,
        completedAt: log.completedAt || null,
        entries: (log.entries || []).map((e) => ({
            exerciseIdx: e.exerciseIdx,
            setIdx: e.setIdx,
            done: Boolean(e.done),
            actualReps: e.actualReps ?? null,
            actualWeightKg: e.actualWeightKg ?? null,
        })),
    };
}

function nutritionLogView(log) {
    if (!log) return { meals: [], planVersion: null, dayTypeKey: null };
    return {
        dayTypeKey: log.dayTypeKey,
        planVersion: log.planVersion,
        meals: (log.meals || []).map((m) => ({
            mealIdx: m.mealIdx,
            done: Boolean(m.done),
            itemsDone: [...(m.itemsDone || [])],
        })),
    };
}

function workoutProgress(day, log) {
    const exercises = day?.exercises || [];
    let total = 0;
    let working = 0;
    for (const ex of exercises) {
        for (const s of ex.sets || []) {
            total += 1;
            if ((s.type || "working") !== "warmup") working += 1;
        }
    }
    const done = (log?.entries || []).filter(
        (e) => e.done && exercises[e.exerciseIdx] && (exercises[e.exerciseIdx].sets || [])[e.setIdx]
    ).length;
    return { setsDone: Math.min(done, total), setsTotal: total, workingSets: working };
}

/** True when every working set (anything but a warm-up) of the day is ticked. */
function allWorkingSetsDone(day, entries) {
    const done = new Set(entries.filter((e) => e.done).map((e) => `${e.exerciseIdx}:${e.setIdx}`));
    let working = 0;
    for (const [ei, ex] of (day.exercises || []).entries()) {
        for (const [si, s] of (ex.sets || []).entries()) {
            if ((s.type || "working") === "warmup") continue;
            working += 1;
            if (!done.has(`${ei}:${si}`)) return false;
        }
    }
    return working > 0;
}

/** Nutrients eaten: a ticked meal counts whole, otherwise its ticked items. */
function nutritionDone(dayType, log) {
    const meals = dayType?.meals || [];
    const eaten = [];
    let mealsDone = 0;
    for (const m of log?.meals || []) {
        const meal = meals[m.mealIdx];
        if (!meal) continue;
        const items = meal.items || [];
        if (m.done) {
            mealsDone += 1;
            eaten.push(...items);
        } else {
            for (const i of new Set(m.itemsDone || [])) if (items[i]) eaten.push(items[i]);
        }
    }
    return { mealsDone, mealsTotal: meals.length, totals: sumNutrients(eaten) };
}

function assertLogDate(date, tenant, now = new Date()) {
    const today = todayKey(tenant, now);
    if (date > addLocalDays(today, LOG_FUTURE_DAYS)) {
        throw new CoachingError(400, "LOG_DATE_IN_FUTURE", "You can't tick days ahead.");
    }
    if (date < addLocalDays(today, -LOG_PAST_DAYS)) {
        throw new CoachingError(400, "LOG_DATE_TOO_OLD", "Ticks can be changed for the last 7 days only.");
    }
}

/** The member's own published plan, refusing anything the app may not show. */
async function loadLoggablePlan(Model, memberId, planId, planVersion, now) {
    const plan = await Model.findOne({ _id: planId, memberId }).select(PLAN_FIELDS).lean().exec();
    if (!plan || !plan.published || !isVisibleToMember(plan, now)) {
        throw new CoachingError(404, "PLAN_NOT_AVAILABLE", "This plan is not available.");
    }
    if (planVersion === plan.version) return { plan, oldContent: null };
    // The coach published a new version since the phone loaded the plan: the ticks are moved onto it, never refused.
    const old = Number.isInteger(planVersion) && planVersion > 0
        ? await CoachingPlanVersion.findOne({ planId: plan._id, version: planVersion }).select("content").lean().exec()
        : null;
    return { plan, oldContent: old?.content || null, fromVersion: planVersion };
}

function dedupe(list, keyOf) {
    const map = new Map();
    for (const item of list) map.set(keyOf(item), item);
    return [...map.values()];
}

async function saveWorkoutLog({ memberId, tenant, body, now = new Date() }) {
    assertLogDate(body.date, tenant, now);
    const { plan, oldContent, fromVersion } = await loadLoggablePlan(WorkoutPlan, memberId, body.planId, body.planVersion, now);
    const day = (plan.published.days || []).find((d) => d.key === body.dayKey);
    let entries = dedupe(body.entries, (e) => `${e.exerciseIdx}:${e.setIdx}`);
    let adjusted = null;
    if (fromVersion !== undefined) {
        const oldDay = (oldContent?.days || []).find((d) => d.key === body.dayKey);
        if (!day) return { log: null, progress: null, adjusted: { fromVersion, dropped: entries.length, dayRemoved: true } };
        const moved = oldDay ? remap.remapWorkoutEntries(oldDay, day, entries) : remap.keepFittingWorkout(day, entries);
        entries = moved.entries;
        adjusted = { fromVersion, dropped: moved.dropped, dayRemoved: false };
    }
    if (!day) throw new CoachingError(400, "UNKNOWN_DAY", "That workout day is not in your plan.");
    entries.sort((a, b) => a.exerciseIdx - b.exerciseIdx || a.setIdx - b.setIdx);
    for (const e of entries) {
        const ex = (day.exercises || [])[e.exerciseIdx];
        if (!ex || !(ex.sets || [])[e.setIdx]) {
            throw new CoachingError(400, "INDEX_OUT_OF_RANGE", "A ticked set is not in this workout day.");
        }
    }
    const clean = entries.map((e) => ({
        exerciseIdx: e.exerciseIdx,
        setIdx: e.setIdx,
        done: Boolean(e.done),
        actualReps: e.actualReps ?? null,
        actualWeightKg: e.actualWeightKg ?? null,
    }));

    const filter = { memberId, planId: plan._id, date: body.date };
    const existing = await WorkoutLog.findOne(filter).select("completedAt").lean().exec();
    const complete = allWorkingSetsDone(day, clean);
    const completedAt = complete ? existing?.completedAt || now : null;

    const log = await WorkoutLog.findOneAndUpdate(
        filter,
        { $set: { planVersion: plan.version, dayKey: day.key, entries: clean, completedAt } },
        { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
    )
        .lean()
        .exec();
    return { log: workoutLogView(log), progress: workoutProgress(day, log), ...(adjusted ? { adjusted } : {}) };
}

async function saveNutritionLog({ memberId, tenant, body, now = new Date() }) {
    assertLogDate(body.date, tenant, now);
    const { plan, oldContent, fromVersion } = await loadLoggablePlan(NutritionPlan, memberId, body.planId, body.planVersion, now);
    const dayType = (plan.published.dayTypes || []).find((t) => t.key === body.dayTypeKey);
    let meals = dedupe(body.meals, (m) => m.mealIdx);
    let adjusted = null;
    if (fromVersion !== undefined) {
        const oldDayType = (oldContent?.dayTypes || []).find((t) => t.key === body.dayTypeKey);
        if (!dayType) return { log: null, progress: null, adjusted: { fromVersion, dropped: meals.length, dayRemoved: true } };
        const moved = oldDayType ? remap.remapNutritionMeals(oldDayType, dayType, meals) : remap.keepFittingNutrition(dayType, meals);
        meals = dedupe(moved.meals, (m) => m.mealIdx);
        adjusted = { fromVersion, dropped: moved.dropped, dayRemoved: false };
    }
    if (!dayType) throw new CoachingError(400, "UNKNOWN_DAY_TYPE", "That day is not in your meal plan.");
    meals.sort((a, b) => a.mealIdx - b.mealIdx);
    const clean = meals.map((m) => {
        const meal = (dayType.meals || [])[m.mealIdx];
        if (!meal) throw new CoachingError(400, "INDEX_OUT_OF_RANGE", "A ticked meal is not in this day.");
        const itemsDone = [...new Set(m.itemsDone || [])].sort((a, b) => a - b);
        if (itemsDone.some((i) => !(meal.items || [])[i])) {
            throw new CoachingError(400, "INDEX_OUT_OF_RANGE", "A ticked item is not in this meal.");
        }
        return { mealIdx: m.mealIdx, done: Boolean(m.done), itemsDone };
    });

    const log = await NutritionLog.findOneAndUpdate(
        { memberId, planId: plan._id, date: body.date },
        { $set: { planVersion: plan.version, dayTypeKey: dayType.key, meals: clean } },
        { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
    )
        .lean()
        .exec();
    const done = nutritionDone(dayType, log);
    return { log: nutritionLogView(log), progress: { ...done, targets: effectiveTargets(plan, dayType) }, ...(adjusted ? { adjusted } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------
// Today

async function getToday({ memberId, tenant, date, dayKey, now = new Date() }) {
    const tz = tenantTimeZone(tenant);
    const today = todayKey(tenant, now);
    const day = date || today;
    const weekday = weekdayOfKey(day, tz);

    const [w, n] = await Promise.all([activePlan(WorkoutPlan, memberId, now), activePlan(NutritionPlan, memberId, now)]);
    const [wLog, nLog] = await Promise.all([
        w.plan ? WorkoutLog.findOne({ memberId, planId: w.plan._id, date: day }).lean().exec() : null,
        n.plan ? NutritionLog.findOne({ memberId, planId: n.plan._id, date: day }).lean().exec() : null,
    ]);

    let workout = { available: false, reason: w.reason };
    let trainingDay = null;
    if (w.plan) {
        const days = w.plan.published.days || [];
        // A day the member picked: the query wins, then what they already ticked that date, then the schedule.
        const picked =
            days.find((d) => d.key === dayKey) ||
            (wLog ? days.find((d) => d.key === wLog.dayKey) : null) ||
            workoutDayForWeekday(w.plan, weekday);
        trainingDay = Boolean(picked);
        workout = {
            available: true,
            plan: planHeader(w.plan),
            restDay: !picked,
            day: picked ? dayView(picked, await customThumbnails([picked])) : null,
            days: days.map(daySummary),
            log: workoutLogView(wLog && picked && wLog.dayKey === picked.key ? wLog : null),
            progress: picked ? workoutProgress(picked, wLog && wLog.dayKey === picked.key ? wLog : null) : null,
        };
    }

    let nutrition = { available: false, reason: n.reason };
    if (n.plan) {
        const types = n.plan.published.dayTypes || [];
        const dayType =
            (nLog ? types.find((t) => t.key === nLog.dayTypeKey) : null) ||
            nutritionDayTypeFor(n.plan, weekday, { trainingDay });
        const log = nLog && dayType && nLog.dayTypeKey === dayType.key ? nLog : null;
        nutrition = {
            available: true,
            plan: { ...planHeader(n.plan), dayMode: n.plan.published.dayMode || "same", tolerancePct: n.plan.published.tolerancePct ?? 5 },
            dayType: dayType ? dayTypeView(n.plan, dayType) : null,
            dayTypes: types.map((t) => ({ key: t.key, name: t.name, weekdays: t.weekdays || [] })),
            log: nutritionLogView(log),
            progress: dayType ? nutritionDone(dayType, log) : null,
        };
    }

    return { date: day, today, weekday, workout, nutrition };
}

// ---------------------------------------------------------------------------------------------------------------
// Plan overview

async function getPlans({ memberId, now = new Date() }) {
    const [w, n] = await Promise.all([activePlan(WorkoutPlan, memberId, now), activePlan(NutritionPlan, memberId, now)]);
    const days = w.plan?.published.days || [];
    const thumbnails = await customThumbnails(days);
    return {
        workout: w.plan
            ? { available: true, plan: planHeader(w.plan), days: days.map((d) => dayView(d, thumbnails)) }
            : { available: false, reason: w.reason },
        nutrition: n.plan
            ? {
                available: true,
                plan: { ...planHeader(n.plan), dayMode: n.plan.published.dayMode || "same", tolerancePct: n.plan.published.tolerancePct ?? 5 },
                targets: effectiveTargets(n.plan, null),
                dayTypes: (n.plan.published.dayTypes || []).map((t) => dayTypeView(n.plan, t)),
            }
            : { available: false, reason: n.reason },
    };
}

// ---------------------------------------------------------------------------------------------------------------
// Exercise detail

/**
 * Technique, photos and the machine of one exercise in the member's current workout plan. Only exercises in that
 * plan are served, so a member cannot browse the gym's own exercise library.
 */
async function getExerciseDetail({ memberId, kind, id, now = new Date() }) {
    const { plan } = await activePlan(WorkoutPlan, memberId, now);
    const planEx = (plan?.published?.days || [])
        .flatMap((d) => d.exercises || [])
        .find((ex) => ex.exerciseKind === kind && String(ex.exerciseId) === id);
    if (!planEx) throw new CoachingError(404, "EXERCISE_NOT_FOUND", "This exercise is not in your plan.");
    const Model = kind === "reference" ? ReferenceExercise : CustomExercise;
    const raw = await Model.findById(id).lean().exec();
    if (!raw) throw new CoachingError(404, "EXERCISE_NOT_FOUND", "This exercise is no longer available.");
    const ex = serializeExercise(raw, kind, { detail: true, equipment: await equipmentFor(raw) });
    return {
        exercise: {
            name: { en: planEx.nameSnapshot?.en || ex.name.en, ar: planEx.nameSnapshot?.ar || ex.name.ar },
            primaryMuscle: ex.primaryMuscle,
            secondaryMuscles: ex.secondaryMuscles,
            equipmentType: ex.equipmentType,
            level: ex.level,
            images: await memberImages(raw),
            mediaUrl: ex.mediaUrl,
            instructions: ex.instructions,
            cues: ex.cues,
            machine: ex.equipment
                ? { name: ex.equipment.name, imageUrl: ex.equipment.image?.url || null }
                : null,
            // The gym's own machine the coach picked, e.g. "Chest press 3".
            gymMachineLabel: planEx.equipmentLabel || null,
        },
    };
}

// ---------------------------------------------------------------------------------------------------------------
// History

function daysBetween(fromKey, toKey) {
    const a = Date.parse(`${fromKey}T00:00:00Z`);
    const b = Date.parse(`${toKey}T00:00:00Z`);
    return Math.round((b - a) / 86400000);
}

async function getHistory({ memberId, tenant, from, to, now = new Date() }) {
    const today = todayKey(tenant, now);
    const toKey = to || today;
    const fromKey = from || addLocalDays(toKey, -(HISTORY_DEFAULT_DAYS - 1));
    if (fromKey > toKey) throw new CoachingError(400, "BAD_RANGE", "`from` must be before `to`.");
    if (daysBetween(fromKey, toKey) >= HISTORY_MAX_DAYS) {
        throw new CoachingError(400, "RANGE_TOO_LONG", `Ask for ${HISTORY_MAX_DAYS} days at most.`);
    }

    const range = { memberId, date: { $gte: fromKey, $lte: toKey } };
    const [wLogs, nLogs] = await Promise.all([
        WorkoutLog.find(range).select("planId dayKey date entries completedAt coachFeedback").lean().exec(),
        NutritionLog.find(range).select("planId dayTypeKey date meals").lean().exec(),
    ]);
    const wIds = [...new Set(wLogs.map((l) => String(l.planId)))];
    const nIds = [...new Set(nLogs.map((l) => String(l.planId)))];
    // Only the member's own published content is read, to count sets and meals; nothing of it is returned.
    const [wPlans, nPlans] = await Promise.all([
        wIds.length ? WorkoutPlan.find({ _id: { $in: wIds }, memberId }).select("published").lean().exec() : [],
        nIds.length ? NutritionPlan.find({ _id: { $in: nIds }, memberId }).select("published").lean().exec() : [],
    ]);
    const wById = new Map(wPlans.map((p) => [String(p._id), p]));
    const nById = new Map(nPlans.map((p) => [String(p._id), p]));

    const byDate = new Map();
    const at = (date) => {
        if (!byDate.has(date)) byDate.set(date, { date, workout: null, nutrition: null });
        return byDate.get(date);
    };
    for (const log of wLogs) {
        const day = (wById.get(String(log.planId))?.published?.days || []).find((d) => d.key === log.dayKey);
        const p = workoutProgress(day, log);
        at(log.date).workout = {
            dayKey: log.dayKey,
            setsDone: p.setsDone,
            setsTotal: p.setsTotal,
            completed: Boolean(log.completedAt),
            feedback: feedbackView(log.coachFeedback),
        };
    }
    for (const log of nLogs) {
        const type = (nById.get(String(log.planId))?.published?.dayTypes || []).find((t) => t.key === log.dayTypeKey);
        const d = nutritionDone(type, log);
        at(log.date).nutrition = { dayTypeKey: log.dayTypeKey, mealsDone: d.mealsDone, mealsTotal: d.mealsTotal };
    }

    const active = (entry) => Boolean(entry && ((entry.workout?.setsDone || 0) > 0 || (entry.nutrition?.mealsDone || 0) > 0));
    // Streak: consecutive active days ending today (or yesterday, if today has no tick yet).
    let streak = 0;
    let cursor = active(byDate.get(today)) ? today : addLocalDays(today, -1);
    while (cursor >= fromKey && active(byDate.get(cursor))) {
        streak += 1;
        cursor = addLocalDays(cursor, -1);
    }

    const days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
    return { from: fromKey, to: toKey, today, streak, days };
}

// ---------------------------------------------------------------------------------------------------------------
// Measurements

function measurementView(m, { now = new Date(), previous = null } = {}) {
    const out = {
        id: String(m._id),
        measuredAt: m.measuredAt,
        recordedBy: m.recordedBy?.kind || "staff",
        notes: m.notes || "",
        coachComment: m.coachComment || "",
        canDelete:
            m.recordedBy?.kind === "member" && now.getTime() - new Date(m.createdAt || m.measuredAt).getTime() < DELETE_WINDOW_MS,
    };
    for (const k of MEASUREMENT_FIELDS) out[k] = m[k] ?? null;
    const deltas = {};
    for (const k of DELTA_FIELDS) {
        deltas[k] = previous && m[k] != null && previous[k] != null ? round(m[k] - previous[k], 2) : null;
    }
    out.deltas = deltas;
    return out;
}

async function listMeasurements({ memberId, now = new Date() }) {
    const rows = await BodyMeasurement.find({ memberId, deletedAt: null })
        .select(["measuredAt", "recordedBy", "notes", "coachComment", "createdAt", ...MEASUREMENT_FIELDS].join(" "))
        .sort({ measuredAt: -1, _id: -1 })
        .limit(300)
        .lean()
        .exec();
    const items = rows.map((m, i) => measurementView(m, { now, previous: rows[i + 1] || null }));
    const latest = rows[0];
    const first = rows[rows.length - 1];
    const sinceFirst = {};
    for (const k of DELTA_FIELDS) {
        sinceFirst[k] = latest && first && latest !== first && latest[k] != null && first[k] != null ? round(latest[k] - first[k], 2) : null;
    }
    return { items, sinceFirst };
}

/** @param {boolean} [privateWithoutPt]  the gym has My training: an entry logged without PT is the member's own */
async function recordMeasurement({ memberId, body, privateWithoutPt = false, now = new Date() }) {
    const measuredAt = body.measuredAt ? new Date(body.measuredAt) : now;
    if (measuredAt.getTime() > now.getTime() + 60 * 60 * 1000) {
        throw new CoachingError(400, "MEASURED_IN_FUTURE", "The date can't be in the future.");
    }
    if (measuredAt.getTime() < now.getTime() - 366 * 24 * 60 * 60 * 1000) {
        throw new CoachingError(400, "MEASURED_TOO_OLD", "The date is too far back.");
    }
    const doc = { memberId, measuredAt, recordedBy: { kind: "member", userId: null }, notes: body.notes || "" };
    for (const k of MEASUREMENT_FIELDS) if (body[k] != null) doc[k] = body[k];

    const member = await Member.findById(memberId).select(`name memberId ${PT_MEMBER_FIELDS}`).lean().exec();
    if (privateWithoutPt && !activePtSubscription(member, now)) doc.selfLogged = true;

    const created = await BodyMeasurement.create(doc);
    const measurement = plain(created);
    if (doc.selfLogged) return measurementView(measurement, { now });
    // Fire and forget: the coach notification never blocks or fails the request.
    Promise.resolve()
        .then(() => coachingNotify.measurementRecorded({ measurement, member }))
        .catch(() => {});
    return measurementView(measurement, { now });
}

async function deleteMeasurement({ memberId, id, now = new Date() }) {
    const m = await BodyMeasurement.findOne({ _id: id, memberId, deletedAt: null })
        .select("recordedBy createdAt measuredAt")
        .lean()
        .exec();
    if (!m) throw new CoachingError(404, "MEASUREMENT_NOT_FOUND", "Entry not found.");
    if (m.recordedBy?.kind !== "member") {
        throw new CoachingError(403, "MEASUREMENT_NOT_OWN", "Only entries you added yourself can be deleted.");
    }
    if (now.getTime() - new Date(m.createdAt || m.measuredAt).getTime() >= DELETE_WINDOW_MS) {
        throw new CoachingError(403, "MEASUREMENT_LOCKED", "Entries can be deleted within 24 hours only.");
    }
    await BodyMeasurement.updateOne({ _id: m._id, memberId }, { $set: { deletedAt: now } }).exec();
    return { id: String(m._id), deleted: true };
}

/** Stores the InBody printout (photo or PDF) the member scanned on their own entry. Replaces an earlier one. */
async function attachMeasurementScan({ memberId, id, file, tenantId }) {
    const m = await BodyMeasurement.findOne({ _id: id, memberId, deletedAt: null }).exec();
    if (!m) throw new CoachingError(404, "MEASUREMENT_NOT_FOUND", "Entry not found.");
    if (m.recordedBy?.kind !== "member") {
        throw new CoachingError(403, "MEASUREMENT_NOT_OWN", "Only entries you added yourself can get a printout.");
    }
    const previous = m.photoKey;
    const key = await storageService.persistUpload(tenantId, file);
    m.photoKey = key;
    try {
        await m.save();
    } catch (error) {
        await storageService.deleteFile(tenantId, key).catch(() => {});
        throw error;
    }
    if (previous) await storageService.deleteFile(tenantId, previous).catch(() => {});
    return { id: String(m._id), hasPhoto: true };
}

module.exports = {
    CoachingError,
    LOG_PAST_DAYS,
    tenantTimeZone,
    todayKey,
    emptyReason,
    activePlan,
    workoutDayForWeekday,
    nutritionDayTypeFor,
    allWorkingSetsDone,
    nutritionDone,
    effectiveTargets,
    getToday,
    getPlans,
    getExerciseDetail,
    getHistory,
    saveWorkoutLog,
    saveNutritionLog,
    listMeasurements,
    recordMeasurement,
    deleteMeasurement,
    attachMeasurementScan,
};

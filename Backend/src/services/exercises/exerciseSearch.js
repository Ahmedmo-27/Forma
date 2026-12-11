const ReferenceExercise = require("../../models/ReferenceExercise");
const ReferenceEquipment = require("../../models/ReferenceEquipment");
const CustomExercise = require("../../models/CustomExercise");
const ExerciseDeviceLink = require("../../models/ExerciseDeviceLink");
const MaintenanceItem = require("../../models/MaintenanceItem");
const { normalizeSearchText, tokenize, foodSearchFilter } = require("../../utils/foodSearchText");
const { serializeImage } = require("../../utils/exerciseMedia");

/**
 * Exercise search for workout plans: the reference library plus this gym's own exercises, merged and ranked
 * the same way as foods (exact name, name prefix, every word, alias). The gym's own exercises and the popular
 * library ones get a small bonus. With no text, the filters list everything that matches: the gym's own and
 * the popular ones first, then alphabetically.
 */

const CANDIDATES_PER_SOURCE = 400;
const MAX_LIMIT = 200;
const MAX_PAGE = 100;

const LIST_FIELDS = [
    "slug", "name", "aliases", "primaryMuscle", "secondaryMuscles", "movement", "equipmentType", "equipmentKey",
    "trackingType", "level", "unilateral", "category", "mechanic", "force", "muscleGroup", "muscleGroups",
    "bodyRegion", "splitTags", "images", "popular", "archived",
].join(" ");

function scoreExercise(exercise, query) {
    const q = normalizeSearchText(query);
    const words = tokenize(query);
    const names = [exercise.name?.ar, exercise.name?.en].filter(Boolean).map(normalizeSearchText);
    const aliases = [...(exercise.aliases?.ar || []), ...(exercise.aliases?.en || [])].map(normalizeSearchText);
    let score = 40;
    if (names.some((n) => n === q)) score = 100;
    else if (aliases.some((a) => a === q)) score = 90;
    else if (names.some((n) => n.startsWith(q))) score = 85;
    else if (aliases.some((a) => a.startsWith(q))) score = 75;
    else if (names.some((n) => {
        const tokens = n.split(" ");
        return words.every((w) => tokens.some((t) => t.startsWith(w)));
    })) score = 70;
    const nameLength = Math.min(...names.map((n) => n.length), 200);
    return score + (exercise.slug ? 0 : 3) + (exercise.popular ? 2 : 0) - nameLength / 1000;
}

function imagesOf(exercise, kind) {
    const exerciseId = kind === "custom" ? String(exercise._id) : null;
    return (exercise.images || []).map((image) => serializeImage(image, { exerciseId })).filter(Boolean);
}

function serializeEquipment(equipment) {
    if (!equipment) return null;
    return {
        slug: equipment.slug,
        name: { en: equipment.name?.en || null, ar: equipment.name?.ar || null },
        kind: equipment.kind,
        equipmentType: equipment.equipmentType,
        image: equipment.image?.key ? serializeImage({ key: equipment.image.key, source: "platform", position: "demo" }) : null,
        muscleGroups: equipment.muscleGroups || [],
        exerciseCount: equipment.exerciseCount || 0,
    };
}

function serializeExercise(exercise, kind, { detail = false, devices, equipment } = {}) {
    const images = imagesOf(exercise, kind);
    const out = {
        id: String(exercise._id),
        kind,
        name: { en: exercise.name?.en || null, ar: exercise.name?.ar || null },
        primaryMuscle: exercise.primaryMuscle,
        secondaryMuscles: exercise.secondaryMuscles || [],
        movement: exercise.movement,
        equipmentType: exercise.equipmentType,
        equipmentKey: exercise.equipmentKey || null,
        trackingType: exercise.trackingType || "reps_weight",
        level: exercise.level || "beginner",
        unilateral: Boolean(exercise.unilateral),
        category: exercise.category || "strength",
        mechanic: exercise.mechanic || null,
        muscleGroup: exercise.muscleGroup || null,
        bodyRegion: exercise.bodyRegion || null,
        splitTags: exercise.splitTags || [],
        popular: Boolean(exercise.popular),
        thumbnail: images[0] || null,
        imageCount: images.length,
        archived: Boolean(exercise.archived),
    };
    if (devices) out.devices = devices;
    if (detail) {
        out.aliases = { en: exercise.aliases?.en || [], ar: exercise.aliases?.ar || [] };
        out.muscleGroups = exercise.muscleGroups || [];
        out.force = exercise.force || null;
        out.cues = { en: exercise.cues?.en || [], ar: exercise.cues?.ar || [] };
        out.instructions = { en: exercise.instructions?.en || [], ar: exercise.instructions?.ar || [] };
        out.images = images;
        out.mediaUrl = exercise.mediaUrl || null;
        out.equipment = serializeEquipment(equipment);
        if (kind === "custom") {
            out.createdBy = exercise.createdBy ? String(exercise.createdBy._id || exercise.createdBy) : null;
            out.createdByName = exercise.createdBy?.name || null;
            out.createdAt = exercise.createdAt;
        } else {
            out.reviewStatus = exercise.review?.status || "needs_review";
            out.source = exercise.sourceRef?.source || "forma";
            // Where the photos and steps come from, for the credit line.
            out.mediaSource = exercise.sourceRef?.datasetId ? "free-exercise-db" : null;
        }
    }
    return out;
}

/**
 * The gym's machines linked to these exercises, as { "<kind>:<id>": [{ id, title, locationId }] }.
 * Inactive machines are left out. Runs in the request's tenant context.
 */
async function devicesFor(exercises) {
    if (!exercises.length) return {};
    const links = await ExerciseDeviceLink.find({ exerciseId: { $in: exercises.map((e) => e.id) } }).lean();
    const ids = [...new Set(links.flatMap((l) => l.equipmentIds.map(String)))];
    if (!ids.length) return {};
    const items = await MaintenanceItem.find({ _id: { $in: ids }, active: true }).select("title locationId").lean();
    const byId = new Map(items.map((i) => [String(i._id), { id: String(i._id), title: i.title, locationId: String(i.locationId) }]));
    const out = {};
    for (const link of links) {
        out[`${link.exerciseKind}:${link.exerciseId}`] = link.equipmentIds.map((id) => byId.get(String(id))).filter(Boolean);
    }
    return out;
}

/** The catalog entry for an exercise's equipment, or null. */
async function equipmentFor(exercise) {
    if (!exercise?.equipmentKey) return null;
    return ReferenceEquipment.findOne({ slug: exercise.equipmentKey }).lean();
}

/** Mongo filter for the search options; every option narrows the list. */
function buildFilter(opts) {
    const and = [];
    const textFilter = foodSearchFilter(opts.query || "");
    if (textFilter) and.push(textFilter);
    if (opts.muscle) and.push({ $or: [{ primaryMuscle: opts.muscle }, { secondaryMuscles: opts.muscle }] });
    if (opts.muscleGroup) and.push({ muscleGroups: opts.muscleGroup });
    const exact = {
        equipmentType: opts.equipment,
        equipmentKey: opts.equipmentKey,
        movement: opts.movement,
        bodyRegion: opts.bodyRegion,
        splitTags: opts.split,
        mechanic: opts.mechanic,
        category: opts.category,
        level: opts.level,
    };
    for (const [field, value] of Object.entries(exact)) {
        if (value) and.push({ [field]: value });
    }
    if (opts.hasImages) and.push({ "images.0": { $exists: true } });
    if (opts.popular) and.push({ popular: true });
    return { filter: { archived: false, ...(and.length ? { $and: and } : {}) }, hasText: Boolean(textFilter) };
}

/**
 * @param {object} opts
 * @param {string} [opts.query]
 * @param {string} [opts.muscle]       matches the primary or a secondary muscle
 * @param {string} [opts.muscleGroup]  chest, back, shoulders, arms, core, legs... (primary or secondary)
 * @param {string} [opts.bodyRegion]   upper | lower | core | full_body
 * @param {string} [opts.split]        a training-day tag: push, pull, legs, upper, lower, back, chest...
 * @param {string} [opts.equipment]    one of EQUIPMENT_TYPES
 * @param {string} [opts.equipmentKey] a slug from the equipment catalog
 * @param {string} [opts.movement]
 * @param {string} [opts.mechanic]     compound | isolation
 * @param {string} [opts.category]     strength, stretching, cardio, plyometrics...
 * @param {string} [opts.level]
 * @param {boolean} [opts.hasImages]
 * @param {boolean} [opts.popular]
 * @param {"reference"|"custom"} [opts.kind]
 * @param {number} [opts.limit]        default 50, max 200
 */
async function searchExercises(opts = {}) {
    const { query = "", kind, limit = 50, page = 1 } = opts;
    const max = Math.min(Math.max(Number(limit) || 50, 1), MAX_LIMIT);
    const pageNo = Math.min(Math.max(Math.trunc(Number(page)) || 1, 1), MAX_PAGE);
    const offset = (pageNo - 1) * max;
    // shortcut: ranking runs over the first `cap` rows of each source, so very deep pages of a broad text search are only roughly ordered; fine for ~1k exercises.
    const cap = Math.max(CANDIDATES_PER_SOURCE, offset + max);
    const { filter, hasText } = buildFilter({ ...opts, query });
    // Without text, ask each source for its most useful rows first so the cut-off drops the obscure ones.
    const order = hasText ? {} : { popular: -1, "name.en": 1 };
    const [reference, custom] = await Promise.all([
        kind === "custom" ? [] : ReferenceExercise.find(filter).select(LIST_FIELDS).sort(order).limit(cap).lean(),
        kind === "reference" || opts.popular ? [] : CustomExercise.find(filter).select(LIST_FIELDS).limit(cap).lean(),
    ]);
    const ranked = [
        ...reference.map((e) => ({ exercise: e, kind: "reference" })),
        ...custom.map((e) => ({ exercise: e, kind: "custom" })),
    ].map((r) => ({
        ...r,
        score: hasText ? scoreExercise(r.exercise, query) : (r.kind === "custom" ? 2 : 0) + (r.exercise.popular ? 1 : 0),
        sortName: (r.exercise.name?.en || r.exercise.name?.ar || "").toLowerCase(),
    }));
    ranked.sort((a, b) => b.score - a.score || a.sortName.localeCompare(b.sortName));
    const rows = ranked.slice(offset, offset + max).map((r) => serializeExercise(r.exercise, r.kind));
    const devices = await devicesFor(rows);
    for (const e of rows) e.devices = devices[`${e.kind}:${e.id}`] || [];
    const total = reference.length < cap
        ? ranked.length
        : (await ReferenceExercise.countDocuments(filter)) + custom.length;
    return { exercises: rows, total, page: pageNo };
}

/** Exercises with the same name after normalisation, so a coach reuses one instead of adding a copy. */
async function findSimilarExercises(name, { excludeId } = {}) {
    const results = [];
    for (const n of [name?.ar, name?.en].filter(Boolean)) {
        const { exercises } = await searchExercises({ query: n, limit: 5 });
        const target = normalizeSearchText(n);
        for (const e of exercises) {
            if (excludeId && e.id === String(excludeId)) continue;
            const same = [e.name.ar, e.name.en].filter(Boolean).some((x) => normalizeSearchText(x) === target);
            if (same && !results.some((r) => r.id === e.id)) results.push(e);
        }
    }
    return results.slice(0, 3);
}

module.exports = {
    searchExercises, findSimilarExercises, serializeExercise, serializeEquipment, scoreExercise, devicesFor, equipmentFor,
    buildFilter, MAX_LIMIT,
};

const mongoose = require("mongoose");
const path = require("path");
const ReferenceEquipment = require("../models/ReferenceEquipment");
const ReferenceExercise = require("../models/ReferenceExercise");
const CustomExercise = require("../models/CustomExercise");
const ExerciseDeviceLink = require("../models/ExerciseDeviceLink");
const MaintenanceItem = require("../models/MaintenanceItem");
const Location = require("../models/Location");
const {
    MUSCLES, MOVEMENTS, EQUIPMENT_TYPES, TRACKING_TYPES, LEVELS, CATEGORIES, MECHANICS, MAX_IMAGES,
    MUSCLE_GROUPS, BODY_REGIONS, SPLIT_TAGS,
} = require("../models/exerciseSchemas");
const { EQUIPMENT_KINDS } = require("../models/ReferenceEquipment");
const {
    searchExercises, findSimilarExercises, serializeExercise, serializeEquipment, devicesFor, equipmentFor, MAX_LIMIT,
} = require("../services/exercises/exerciseSearch");
const storageService = require("../services/storageService");
const { detectMimeFromBuffer } = require("../utils/fileMagic");
const { getTenantContext } = require("../context/tenantContext");
const { writeAudit } = require("../utils/audit");

// Who may edit or archive any of the gym's custom exercises; others may only change their own.
const EXERCISE_MANAGER_ROLES = new Set(["Head Coach", "Owner", "General Manager"]);
const EDITABLE_FIELDS = [
    "name", "aliases", "primaryMuscle", "secondaryMuscles", "movement", "equipmentType", "trackingType", "level",
    "unilateral", "equipmentKey", "category", "cues", "instructions", "mediaUrl", "archived",
];

function httpError(status, message, extra) {
    const err = new Error(message);
    err.status = status;
    if (extra) err.extra = extra;
    return err;
}

function fail(res, error) {
    if (error?.name === "ValidationError") {
        return res.status(400).json({ message: Object.values(error.errors || {})[0]?.message || error.message });
    }
    if (error.status) return res.status(error.status).json({ message: error.message, ...(error.extra || {}) });
    console.error("[exercises]", error);
    return res.status(500).json({ message: "Server error" });
}

function audit(req, action, exercise, meta) {
    return writeAudit({
        action,
        actor: req.user.id,
        actorRole: req.user.role,
        targetType: "exercise",
        targetId: exercise._id,
        meta: { name: exercise.name?.ar || exercise.name?.en, ...meta },
        req,
    });
}

function assertObjectId(id) {
    if (!mongoose.Types.ObjectId.isValid(id)) throw httpError(400, "Invalid exercise id");
}

function canManage(req, exercise) {
    return EXERCISE_MANAGER_ROLES.has(req.user.role) || String(exercise.createdBy) === String(req.user.id);
}

async function loadExercise(kind, id, { lean = true } = {}) {
    assertObjectId(id);
    let query;
    if (kind === "reference") query = ReferenceExercise.findById(id);
    else if (kind === "custom") query = CustomExercise.findById(id).populate("createdBy", "name");
    else throw httpError(400, "Unknown exercise kind");
    const exercise = await (lean ? query.lean() : query);
    if (!exercise) throw httpError(404, "Exercise not found");
    return exercise;
}

const pick = (value, allowed) => (allowed.includes(value) ? value : undefined);
const slugParam = (value) => (typeof value === "string" && /^[a-z0-9_]{1,80}$/.test(value) ? value : undefined);

async function assertEquipmentKey(key) {
    if (!key) return;
    if (!(await ReferenceEquipment.exists({ slug: key, archived: false }))) throw httpError(400, "Unknown equipment");
}

/**
 * GET /api/exercises/search?q=&muscle=&muscleGroup=&bodyRegion=&split=&equipment=&equipmentKey=&movement=
 *   &mechanic=&category=&level=&hasImages=true&popular=true&kind=&limit=&page=
 */
const search = async (req, res) => {
    try {
        const q = req.query;
        const result = await searchExercises({
            query: String(q.q || "").slice(0, 100),
            muscle: pick(q.muscle, MUSCLES),
            muscleGroup: pick(q.muscleGroup, MUSCLE_GROUPS),
            bodyRegion: pick(q.bodyRegion, BODY_REGIONS),
            split: pick(q.split, SPLIT_TAGS),
            equipment: pick(q.equipment, EQUIPMENT_TYPES),
            equipmentKey: slugParam(q.equipmentKey),
            movement: pick(q.movement, MOVEMENTS),
            mechanic: pick(q.mechanic, MECHANICS),
            category: pick(q.category, CATEGORIES),
            level: pick(q.level, LEVELS),
            hasImages: q.hasImages === "true",
            popular: q.popular === "true",
            kind: pick(q.kind, ["reference", "custom"]),
            limit: Math.min(Number(q.limit) || 50, MAX_LIMIT),
            page: q.page,
        });
        res.json(result);
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/exercises/options — the lists the filters and the form use. */
const options = (req, res) => res.json({
    muscles: MUSCLES, movements: MOVEMENTS, equipmentTypes: EQUIPMENT_TYPES, trackingTypes: TRACKING_TYPES, levels: LEVELS,
    categories: CATEGORIES, mechanics: MECHANICS, muscleGroups: MUSCLE_GROUPS, bodyRegions: BODY_REGIONS,
    splitTags: SPLIT_TAGS, equipmentKinds: EQUIPMENT_KINDS, maxImages: MAX_IMAGES,
});

/** GET /api/exercises/equipment — the equipment catalog, with a picture of each machine. */
const listEquipment = async (req, res) => {
    try {
        const rows = await ReferenceEquipment.find({ archived: false }).sort({ kind: 1, "name.en": 1 }).lean();
        res.json({ equipment: rows.map(serializeEquipment) });
    } catch (error) {
        fail(res, error);
    }
};

/**
 * GET /api/exercises/devices — the gym's active machines (maintenance checklist items) with their branch, for
 * linking to exercises. Titles only: no maintenance history.
 */
const listDevices = async (req, res) => {
    try {
        const items = await MaintenanceItem.find({ active: true }).select("title locationId").sort({ title: 1 }).limit(500).lean();
        const locations = await Location.find({ _id: { $in: [...new Set(items.map((i) => String(i.locationId)))] } }).select("name").lean();
        const names = new Map(locations.map((l) => [String(l._id), l.name]));
        res.json({
            devices: items.map((i) => ({
                id: String(i._id), title: i.title, locationId: String(i.locationId), locationName: names.get(String(i.locationId)) || null,
            })),
        });
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/exercises/custom?mine=true&includeArchived=true */
const listCustom = async (req, res) => {
    try {
        const filter = {};
        if (req.query.mine === "true") filter.createdBy = req.user.id;
        if (req.query.includeArchived !== "true") filter.archived = false;
        const rows = await CustomExercise.find(filter).populate("createdBy", "name").sort({ createdAt: -1 }).limit(500).lean();
        const exercises = rows.map((e) => serializeExercise(e, "custom", { detail: true }));
        const devices = await devicesFor(exercises);
        for (const e of exercises) e.devices = devices[`custom:${e.id}`] || [];
        res.json({ exercises });
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/exercises/:kind/:id */
const getOne = async (req, res) => {
    try {
        const { kind, id } = req.params;
        const raw = await loadExercise(kind, id);
        const exercise = serializeExercise(raw, kind, { detail: true, equipment: await equipmentFor(raw) });
        exercise.devices = (await devicesFor([exercise]))[`${kind}:${exercise.id}`] || [];
        res.json({ exercise });
    } catch (error) {
        fail(res, error);
    }
};

/** POST /api/exercises/custom — refuses an exact-name duplicate (409) unless `force=true`. */
const createCustom = async (req, res) => {
    try {
        if (req.query.force !== "true") {
            const similar = await findSimilarExercises(req.body.name);
            if (similar.length) {
                throw httpError(409, "An exercise with this name already exists", { code: "EXERCISE_EXISTS", similar });
            }
        }
        await assertEquipmentKey(req.body.equipmentKey);
        const exercise = await CustomExercise.create({ ...req.body, createdBy: req.user.id, updatedBy: req.user.id });
        await audit(req, "exercise_created", exercise);
        const equipment = await equipmentFor(exercise);
        res.status(201).json({ exercise: { ...serializeExercise(exercise.toObject(), "custom", { detail: true, equipment }), devices: [] } });
    } catch (error) {
        fail(res, error);
    }
};

/** PATCH /api/exercises/custom/:id — the creator, or Head Coach / Owner / GM. `archived` hides or restores it. */
const updateCustom = async (req, res) => {
    try {
        assertObjectId(req.params.id);
        const exercise = await CustomExercise.findById(req.params.id);
        if (!exercise) throw httpError(404, "Exercise not found");
        if (!canManage(req, exercise)) throw httpError(403, "Only the coach who added this exercise or a Head Coach can change it");
        const wasArchived = exercise.archived;
        if (req.body.equipmentKey) await assertEquipmentKey(req.body.equipmentKey);
        for (const key of EDITABLE_FIELDS) {
            if (req.body[key] !== undefined) exercise[key] = req.body[key];
        }
        exercise.updatedBy = req.user.id;
        await exercise.save();
        await audit(req, !wasArchived && exercise.archived ? "exercise_archived" : "exercise_updated", exercise, { fields: Object.keys(req.body) });
        const out = serializeExercise(exercise.toObject(), "custom", { detail: true, equipment: await equipmentFor(exercise) });
        out.devices = (await devicesFor([out]))[`custom:${out.id}`] || [];
        res.json({ exercise: out });
    } catch (error) {
        fail(res, error);
    }
};

/** DELETE /api/exercises/custom/:id — archives; plans keep their snapshot. */
const archiveCustom = async (req, res) => {
    try {
        assertObjectId(req.params.id);
        const exercise = await CustomExercise.findById(req.params.id);
        if (!exercise) throw httpError(404, "Exercise not found");
        if (!canManage(req, exercise)) throw httpError(403, "Only the coach who added this exercise or a Head Coach can archive it");
        if (!exercise.archived) {
            exercise.archived = true;
            exercise.updatedBy = req.user.id;
            await exercise.save();
            await audit(req, "exercise_archived", exercise);
        }
        res.json({ ok: true });
    } catch (error) {
        fail(res, error);
    }
};

/**
 * PUT /api/exercises/:kind/:id/devices { equipmentIds } — sets which of the gym's machines fit this exercise.
 * Any coach may do it: it's shared gym setup, like custom foods, and it's audited. Ids must be this gym's
 * active machines (MaintenanceItem is tenant-scoped, so another gym's id simply isn't found).
 */
const setDevices = async (req, res) => {
    try {
        const { kind, id } = req.params;
        const exercise = await loadExercise(kind, id);
        const wanted = [...new Set(req.body.equipmentIds.map(String))];
        const found = wanted.length
            ? await MaintenanceItem.find({ _id: { $in: wanted }, active: true }).select("_id").lean()
            : [];
        if (found.length !== wanted.length) throw httpError(400, "Some machines were not found or are no longer active");
        await ExerciseDeviceLink.findOneAndUpdate(
            { exerciseKind: kind, exerciseId: exercise._id },
            { $set: { equipmentIds: wanted, updatedBy: req.user.id } },
            { upsert: true, new: true, runValidators: true }
        );
        await audit(req, "exercise_devices_linked", exercise, { kind, count: wanted.length });
        const devices = (await devicesFor([{ id: String(exercise._id), kind }]))[`${kind}:${exercise._id}`] || [];
        res.json({ devices });
    } catch (error) {
        fail(res, error);
    }
};

// The gym's storage folder: the exercise's own tenant (tenant-scoped queries already limit it to this gym).
function tenantIdOf(req, exercise) {
    return String(exercise?.tenantId || getTenantContext()?.tenantId || req.user.tenantId);
}

async function loadManagedCustom(req) {
    assertObjectId(req.params.id);
    const exercise = await CustomExercise.findById(req.params.id);
    if (!exercise) throw httpError(404, "Exercise not found");
    if (!canManage(req, exercise)) throw httpError(403, "Only the coach who added this exercise or a Head Coach can change its pictures");
    return exercise;
}

/** POST /api/exercises/custom/:id/images (multipart "image", optional "position") — adds a picture. */
const addImage = async (req, res) => {
    try {
        if (!req.file) throw httpError(400, "Choose a picture to upload");
        const exercise = await loadManagedCustom(req);
        if (exercise.images.length >= MAX_IMAGES) throw httpError(400, `An exercise can have at most ${MAX_IMAGES} pictures`);
        const filename = await storageService.persistUpload(tenantIdOf(req, exercise), req.file);
        exercise.images.push({ key: filename, source: "upload", position: req.body.position || "demo" });
        exercise.updatedBy = req.user.id;
        try {
            await exercise.save();
        } catch (error) {
            await storageService.deleteFile(tenantIdOf(req, exercise), filename);
            throw error;
        }
        await audit(req, "exercise_updated", exercise, { fields: ["images"], added: 1 });
        const out = serializeExercise(exercise.toObject(), "custom", { detail: true, equipment: await equipmentFor(exercise) });
        out.devices = (await devicesFor([out]))[`custom:${out.id}`] || [];
        res.status(201).json({ exercise: out });
    } catch (error) {
        fail(res, error);
    }
};

function uploadedImage(exercise, file) {
    const safe = path.basename(String(file || ""));
    if (!safe || safe !== file) throw httpError(400, "Invalid picture");
    const image = exercise.images.find((i) => i.source === "upload" && i.key === safe);
    if (!image) throw httpError(404, "Picture not found");
    return image;
}

/** DELETE /api/exercises/custom/:id/images/:file — removes one of the gym's own pictures. */
const removeImage = async (req, res) => {
    try {
        const exercise = await loadManagedCustom(req);
        const image = uploadedImage(exercise, req.params.file);
        exercise.images = exercise.images.filter((i) => i !== image);
        exercise.updatedBy = req.user.id;
        await exercise.save();
        await storageService.deleteFile(tenantIdOf(req, exercise), image.key);
        await audit(req, "exercise_updated", exercise, { fields: ["images"], removed: 1 });
        const out = serializeExercise(exercise.toObject(), "custom", { detail: true, equipment: await equipmentFor(exercise) });
        out.devices = (await devicesFor([out]))[`custom:${out.id}`] || [];
        res.json({ exercise: out });
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/exercises/custom/:id/images/:file — one of the gym's own pictures, for signed-in staff. */
const serveImage = async (req, res) => {
    try {
        assertObjectId(req.params.id);
        const exercise = await CustomExercise.findById(req.params.id).select("images tenantId").lean();
        if (!exercise) throw httpError(404, "Exercise not found");
        const image = uploadedImage(exercise, req.params.file);
        const obj = await storageService.readObject(tenantIdOf(req, exercise), image.key);
        if (!obj) throw httpError(404, "Picture not found");
        const mime = detectMimeFromBuffer(obj.buffer);
        if (!mime || !mime.startsWith("image/") || mime === "image/svg+xml") throw httpError(404, "Picture not found");
        res.setHeader("Content-Type", mime);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, max-age=86400");
        res.send(obj.buffer);
    } catch (error) {
        fail(res, error);
    }
};

module.exports = {
    listEquipment, addImage, removeImage, serveImage,
    search, options, listDevices, listCustom, getOne, createCustom, updateCustom, archiveCustom, setDevices, canManage,
};

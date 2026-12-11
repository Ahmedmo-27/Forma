const mongoose = require("mongoose");
const ReferenceFood = require("../models/ReferenceFood");
const CustomFood = require("../models/CustomFood");
const { FOOD_CATEGORIES } = require("../models/foodSchemas");
const { searchFoods, findSimilarFoods, serializeFood, MAX_LIMIT } = require("../services/foods/foodSearch");
const { checkMacroConsistency } = require("../utils/foodNutrition");
const { writeAudit } = require("../utils/audit");

// Who may edit or archive any of the gym's custom foods; others may only change their own.
const FOOD_MANAGER_ROLES = new Set(["Head Coach", "Owner", "General Manager"]);
const SEARCH_SOURCES = new Set(["usda", "recipe", "off", "custom"]);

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
    console.error("[foods]", error);
    return res.status(500).json({ message: "Server error" });
}

function audit(req, action, food, meta) {
    return writeAudit({
        action,
        actor: req.user.id,
        actorRole: req.user.role,
        targetType: "food",
        targetId: food._id,
        meta: { name: food.name?.ar || food.name?.en, ...meta },
        req,
    });
}

function assertObjectId(id) {
    if (!mongoose.Types.ObjectId.isValid(id)) throw httpError(400, "Invalid food id");
}

function canManage(req, food) {
    return FOOD_MANAGER_ROLES.has(req.user.role) || String(food.createdBy) === String(req.user.id);
}

/** GET /api/foods/search?q=&category=&source=&limit=&page= */
const search = async (req, res) => {
    try {
        const q = String(req.query.q || "").slice(0, 100);
        const category = FOOD_CATEGORIES.includes(req.query.category) ? req.query.category : undefined;
        const source = SEARCH_SOURCES.has(req.query.source) ? req.query.source : undefined;
        const limit = Math.min(Number(req.query.limit) || 20, MAX_LIMIT);
        const result = await searchFoods({ query: q, category, source, limit, page: req.query.page });
        res.json(result);
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/foods/categories */
const categories = (req, res) => res.json({ categories: FOOD_CATEGORIES });

/** GET /api/foods/custom?mine=true&includeArchived=true — the gym's own foods, newest first. */
const listCustom = async (req, res) => {
    try {
        const filter = {};
        if (req.query.mine === "true") filter.createdBy = req.user.id;
        if (req.query.includeArchived !== "true") filter.archived = false;
        const foods = await CustomFood.find(filter).populate("createdBy", "name").sort({ createdAt: -1 }).limit(500).lean();
        res.json({ foods: foods.map((f) => serializeFood(f, "custom", { detail: true })) });
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/foods/:kind/:id — kind is "reference" or "custom". */
const getOne = async (req, res) => {
    try {
        const { kind, id } = req.params;
        assertObjectId(id);
        let food;
        if (kind === "reference") food = await ReferenceFood.findById(id).lean();
        else if (kind === "custom") food = await CustomFood.findById(id).populate("createdBy", "name").lean();
        else throw httpError(400, "Unknown food kind");
        if (!food) throw httpError(404, "Food not found");
        res.json({ food: serializeFood(food, kind, { detail: true }) });
    } catch (error) {
        fail(res, error);
    }
};

/**
 * POST /api/foods/custom
 * Refuses an exact-name duplicate (409 with the existing foods) unless `force=true`, so coaches reuse
 * foods instead of adding near copies. The calorie check is a warning, never a block.
 */
const createCustom = async (req, res) => {
    try {
        if (req.query.force !== "true") {
            const similar = await findSimilarFoods(req.body.name);
            if (similar.length) {
                throw httpError(409, "A food with this name already exists", { code: "FOOD_EXISTS", similar });
            }
        }
        const food = await CustomFood.create({ ...req.body, createdBy: req.user.id, updatedBy: req.user.id });
        await audit(req, "food_created", food);
        res.status(201).json({
            food: serializeFood(food.toObject(), "custom", { detail: true }),
            macroCheck: checkMacroConsistency(food.per100g),
        });
    } catch (error) {
        fail(res, error);
    }
};

/** PATCH /api/foods/custom/:id — the creator, or Head Coach / Owner / GM. `archived` hides or restores it. */
const updateCustom = async (req, res) => {
    try {
        assertObjectId(req.params.id);
        const food = await CustomFood.findById(req.params.id);
        if (!food) throw httpError(404, "Food not found");
        if (!canManage(req, food)) throw httpError(403, "Only the coach who added this food or a Head Coach can change it");
        const wasArchived = food.archived;
        for (const key of ["name", "aliases", "brand", "category", "per100g", "servings", "sourceNote", "archived"]) {
            if (req.body[key] !== undefined) food[key] = req.body[key];
        }
        food.updatedBy = req.user.id;
        await food.save();
        const archivedNow = !wasArchived && food.archived;
        await audit(req, archivedNow ? "food_archived" : "food_updated", food, { fields: Object.keys(req.body) });
        res.json({
            food: serializeFood(food.toObject(), "custom", { detail: true }),
            macroCheck: checkMacroConsistency(food.per100g),
        });
    } catch (error) {
        fail(res, error);
    }
};

/** DELETE /api/foods/custom/:id — archives. Plans keep their nutrient snapshot, so nothing is hard-deleted. */
const archiveCustom = async (req, res) => {
    try {
        assertObjectId(req.params.id);
        const food = await CustomFood.findById(req.params.id);
        if (!food) throw httpError(404, "Food not found");
        if (!canManage(req, food)) throw httpError(403, "Only the coach who added this food or a Head Coach can archive it");
        if (!food.archived) {
            food.archived = true;
            food.updatedBy = req.user.id;
            await food.save();
            await audit(req, "food_archived", food);
        }
        res.json({ ok: true });
    } catch (error) {
        fail(res, error);
    }
};

module.exports = { search, categories, listCustom, getOne, createCustom, updateCustom, archiveCustom, canManage };

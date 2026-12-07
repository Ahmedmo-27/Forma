const SessionCategory = require("../models/SessionCategory");
const Session = require("../models/Session");
const Tenant = require("../models/Tenant");
const { parsePagination, buildPagination } = require("../utils/pagination");
const { publishLive } = require("../utils/liveEvents");
const { isGymSessionsMode } = require("../utils/gymMode");

async function assertGymSessionsTenant(req) {
    const tenant = await Tenant.findById(req.user.tenantId).select("settings.gymMode").lean();
    if (!isGymSessionsMode(tenant)) {
        return {
            status: 403,
            code: "GYM_SESSIONS_DISABLED",
            message: "Session categories are only available when this gym is set to Gym + Sessions mode",
        };
    }
    return null;
}

function normalizeSessionIds(raw) {
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.map((id) => String(id?._id || id).trim()).filter(Boolean))];
}

async function assertSessionsExist(ids) {
    if (!ids.length) return null;
    const found = await Session.find({ _id: { $in: ids }, isActive: true }).select("_id").lean();
    if (found.length !== ids.length) {
        return "One or more sessions were not found";
    }
    return null;
}

/**
 * Set this category's session membership.
 * Selected sessions are moved onto the category; previously linked sessions
 * that are no longer selected become uncategorized.
 */
async function syncCategorySessionMembership(categoryId, sessionIds) {
    const ids = normalizeSessionIds(sessionIds);
    await Session.updateMany(
        { categoryId, ...(ids.length ? { _id: { $nin: ids } } : {}) },
        { $set: { categoryId: null } }
    );
    if (ids.length) {
        await Session.updateMany(
            { _id: { $in: ids } },
            { $set: { categoryId } }
        );
    }
    return ids;
}

async function loadCategorySessionMap(categoryIds) {
    if (!categoryIds.length) return new Map();
    const rows = await Session.find({
        categoryId: { $in: categoryIds },
        isActive: true,
    }).select("_id name categoryId").sort({ name: 1 }).lean();

    const map = new Map();
    for (const row of rows) {
        const key = String(row.categoryId);
        if (!map.has(key)) map.set(key, []);
        map.get(key).push({
            _id: row._id,
            name: row.name,
        });
    }
    return map;
}

const createCategory = async (req, res) => {
    try {
        const blocked = await assertGymSessionsTenant(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const name = String(req.body?.name || "").trim();
        if (!name) return res.status(400).json({ message: "Name is required" });

        const sessionIds = normalizeSessionIds(req.body?.sessionIds);
        const missing = await assertSessionsExist(sessionIds);
        if (missing) return res.status(400).json({ message: missing });

        const category = await SessionCategory.create({
            name,
            description: String(req.body?.description || "").trim() || null,
            isActive: true,
            createdBy: req.user.id,
        });

        const assignedIds = await syncCategorySessionMembership(category._id, sessionIds);
        const sessionMap = await loadCategorySessionMap([category._id]);
        const sessions = sessionMap.get(String(category._id)) || [];

        res.status(201).json({
            message: "Category created",
            category: {
                ...(typeof category.toObject === "function" ? category.toObject() : category),
                sessionCount: assignedIds.length,
                sessionIds: assignedIds,
                sessions,
            },
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const getAllCategories = async (req, res) => {
    try {
        // Readable for package product-line category pickers even outside Gym + Sessions mode.
        // Create/update/delete remain gated via assertGymSessionsTenant.

        const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100 });
        const includeInactive = req.query.includeInactive === "true" || req.query.includeInactive === "1";
        const filter = includeInactive ? {} : { isActive: true };

        const [total, categories] = await Promise.all([
            SessionCategory.countDocuments(filter),
            SessionCategory.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
        ]);

        const ids = categories.map((c) => c._id);
        const sessionMap = await loadCategorySessionMap(ids);

        res.status(200).json({
            count: total,
            categories: categories.map((c) => {
                const sessions = sessionMap.get(String(c._id)) || [];
                return {
                    ...c,
                    sessionCount: sessions.length,
                    sessionIds: sessions.map((cls) => String(cls._id)),
                    sessions,
                };
            }),
            pagination: buildPagination(page, limit, total),
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const updateCategory = async (req, res) => {
    try {
        const blocked = await assertGymSessionsTenant(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const update = {};
        if (req.body.name !== undefined) {
            const name = String(req.body.name || "").trim();
            if (!name) return res.status(400).json({ message: "Name is required" });
            update.name = name;
        }
        if (req.body.description !== undefined) {
            update.description = String(req.body.description || "").trim() || null;
        }
        if (req.body.isActive !== undefined) {
            update.isActive = req.body.isActive !== false && req.body.isActive !== "false";
        }

        const sessionIdsProvided = Object.prototype.hasOwnProperty.call(req.body || {}, "sessionIds");
        let sessionIds = null;
        if (sessionIdsProvided) {
            sessionIds = normalizeSessionIds(req.body.sessionIds);
            const missing = await assertSessionsExist(sessionIds);
            if (missing) return res.status(400).json({ message: missing });
        }

        if (!Object.keys(update).length && !sessionIdsProvided) {
            return res.status(400).json({ message: "No changes to save" });
        }

        let category;
        if (Object.keys(update).length) {
            category = await SessionCategory.findByIdAndUpdate(
                req.params.id,
                { $set: update },
                { returnDocument: "after", runValidators: true }
            );
        } else {
            category = await SessionCategory.findById(req.params.id);
        }
        if (!category) return res.status(404).json({ message: "Category not found" });

        let assignedIds;
        if (sessionIdsProvided) {
            assignedIds = await syncCategorySessionMembership(category._id, sessionIds);
        }

        const sessionMap = await loadCategorySessionMap([category._id]);
        const sessions = sessionMap.get(String(category._id)) || [];
        if (assignedIds == null) {
            assignedIds = sessions.map((cls) => String(cls._id));
        }

        publishLive(req.user.tenantId, {
            type: "session-category",
            message: `Category ${category.name} was updated`,
            categoryId: category._id,
        });
        res.json({
            message: "Category updated",
            category: {
                ...(typeof category.toObject === "function" ? category.toObject() : category),
                sessionCount: assignedIds.length,
                sessionIds: assignedIds,
                sessions,
            },
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const deleteCategory = async (req, res) => {
    try {
        const blocked = await assertGymSessionsTenant(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const category = await SessionCategory.findById(req.params.id);
        if (!category) return res.status(404).json({ message: "Category not found" });

        category.isActive = false;
        await category.save();

        // Unlink sessions so deactivated categories don't leave stale refs for new packages
        await Session.updateMany(
            { categoryId: category._id },
            { $set: { categoryId: null } }
        );

        publishLive(req.user.tenantId, {
            type: "session-category",
            message: `Category ${category.name} was deactivated`,
            categoryId: category._id,
        });
        res.json({ message: "Category deactivated", category });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

module.exports = {
    createCategory,
    getAllCategories,
    updateCategory,
    deleteCategory,
};

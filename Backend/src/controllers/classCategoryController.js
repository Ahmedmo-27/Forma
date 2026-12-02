const ClassCategory = require("../models/ClassCategory");
const Class = require("../models/Class");
const Tenant = require("../models/Tenant");
const { parsePagination, buildPagination } = require("../utils/pagination");
const { publishLive } = require("../utils/liveEvents");
const { isGymClassesMode } = require("../utils/gymMode");

async function assertGymClassesTenant(req) {
    const tenant = await Tenant.findById(req.user.tenantId).select("settings.gymMode").lean();
    if (!isGymClassesMode(tenant)) {
        return {
            status: 403,
            code: "GYM_CLASSES_DISABLED",
            message: "Class categories are only available when this gym is set to Gym + Classes mode",
        };
    }
    return null;
}

function normalizeClassIds(raw) {
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.map((id) => String(id?._id || id).trim()).filter(Boolean))];
}

async function assertClassesExist(ids) {
    if (!ids.length) return null;
    const found = await Class.find({ _id: { $in: ids }, isActive: true }).select("_id").lean();
    if (found.length !== ids.length) {
        return "One or more classes were not found";
    }
    return null;
}

/**
 * Set this category's class membership.
 * Selected classes are moved onto the category; previously linked classes
 * that are no longer selected become uncategorized.
 */
async function syncCategoryClassMembership(categoryId, classIds) {
    const ids = normalizeClassIds(classIds);
    await Class.updateMany(
        { categoryId, ...(ids.length ? { _id: { $nin: ids } } : {}) },
        { $set: { categoryId: null } }
    );
    if (ids.length) {
        await Class.updateMany(
            { _id: { $in: ids } },
            { $set: { categoryId } }
        );
    }
    return ids;
}

async function loadCategoryClassMap(categoryIds) {
    if (!categoryIds.length) return new Map();
    const rows = await Class.find({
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
        const blocked = await assertGymClassesTenant(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const name = String(req.body?.name || "").trim();
        if (!name) return res.status(400).json({ message: "Name is required" });

        const classIds = normalizeClassIds(req.body?.classIds);
        const missing = await assertClassesExist(classIds);
        if (missing) return res.status(400).json({ message: missing });

        const category = await ClassCategory.create({
            name,
            description: String(req.body?.description || "").trim() || null,
            isActive: true,
            createdBy: req.user.id,
        });

        const assignedIds = await syncCategoryClassMembership(category._id, classIds);
        const classMap = await loadCategoryClassMap([category._id]);
        const classes = classMap.get(String(category._id)) || [];

        res.status(201).json({
            message: "Category created",
            category: {
                ...(typeof category.toObject === "function" ? category.toObject() : category),
                classCount: assignedIds.length,
                classIds: assignedIds,
                classes,
            },
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const getAllCategories = async (req, res) => {
    try {
        // Readable for package product-line category pickers even outside Gym + Classes mode.
        // Create/update/delete remain gated via assertGymClassesTenant.

        const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100 });
        const includeInactive = req.query.includeInactive === "true" || req.query.includeInactive === "1";
        const filter = includeInactive ? {} : { isActive: true };

        const [total, categories] = await Promise.all([
            ClassCategory.countDocuments(filter),
            ClassCategory.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
        ]);

        const ids = categories.map((c) => c._id);
        const classMap = await loadCategoryClassMap(ids);

        res.status(200).json({
            count: total,
            categories: categories.map((c) => {
                const classes = classMap.get(String(c._id)) || [];
                return {
                    ...c,
                    classCount: classes.length,
                    classIds: classes.map((cls) => String(cls._id)),
                    classes,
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
        const blocked = await assertGymClassesTenant(req);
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

        const classIdsProvided = Object.prototype.hasOwnProperty.call(req.body || {}, "classIds");
        let classIds = null;
        if (classIdsProvided) {
            classIds = normalizeClassIds(req.body.classIds);
            const missing = await assertClassesExist(classIds);
            if (missing) return res.status(400).json({ message: missing });
        }

        if (!Object.keys(update).length && !classIdsProvided) {
            return res.status(400).json({ message: "No changes to save" });
        }

        let category;
        if (Object.keys(update).length) {
            category = await ClassCategory.findByIdAndUpdate(
                req.params.id,
                { $set: update },
                { returnDocument: "after", runValidators: true }
            );
        } else {
            category = await ClassCategory.findById(req.params.id);
        }
        if (!category) return res.status(404).json({ message: "Category not found" });

        let assignedIds;
        if (classIdsProvided) {
            assignedIds = await syncCategoryClassMembership(category._id, classIds);
        }

        const classMap = await loadCategoryClassMap([category._id]);
        const classes = classMap.get(String(category._id)) || [];
        if (assignedIds == null) {
            assignedIds = classes.map((cls) => String(cls._id));
        }

        publishLive(req.user.tenantId, {
            type: "class-category",
            message: `Category ${category.name} was updated`,
            categoryId: category._id,
        });
        res.json({
            message: "Category updated",
            category: {
                ...(typeof category.toObject === "function" ? category.toObject() : category),
                classCount: assignedIds.length,
                classIds: assignedIds,
                classes,
            },
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const deleteCategory = async (req, res) => {
    try {
        const blocked = await assertGymClassesTenant(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const category = await ClassCategory.findById(req.params.id);
        if (!category) return res.status(404).json({ message: "Category not found" });

        category.isActive = false;
        await category.save();

        // Unlink classes so deactivated categories don't leave stale refs for new packages
        await Class.updateMany(
            { categoryId: category._id },
            { $set: { categoryId: null } }
        );

        publishLive(req.user.tenantId, {
            type: "class-category",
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

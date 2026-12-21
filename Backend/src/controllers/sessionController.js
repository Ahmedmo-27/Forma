const Session = require("../models/Session");
const SessionCategory = require("../models/SessionCategory");
const Location = require("../models/Location");
const { parsePagination, buildPagination } = require("../utils/pagination");
const { publishLive } = require("../utils/liveEvents");
const { tenantAllowsSessions } = require("../utils/tenantTypeBehavior");
const storageService = require("../services/storageService");
const { signedImageUrl } = require("../utils/signedImage");
const {
    normalizeLocationEligibility,
    packageListLocationFilter,
} = require("../utils/packageLocationEligibility");

async function assertLocationsExist(ids) {
    if (!ids.length) return null;
    const found = await Location.find({ _id: { $in: ids } }).select("_id").lean();
    if (found.length !== ids.length) {
        return "One or more eligible locations were not found";
    }
    return null;
}

async function resolveCategoryId(raw) {
    if (raw === null || raw === "") return { categoryId: null };
    if (raw === undefined) return {};
    const id = String(raw).trim();
    if (!id) return { categoryId: null };
    const found = await SessionCategory.findOne({ _id: id, isActive: true }).select("_id").lean();
    if (!found) return { error: "Session category not found" };
    return { categoryId: found._id };
}

async function assertSessionsEnabled(req) {
    if (!(await tenantAllowsSessions(req.user.tenantId))) {
        return {
            status: 403,
            code: "SESSIONS_DISABLED",
            message: "Sessions aren't available for this gym's type",
        };
    }
    return null;
}

const createSession = async (req, res) => {
    try {
        const blocked = await assertSessionsEnabled(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const {
            name,
            description,
            locationScope,
            eligibleLocationIds,
            defaultDurationMinutes,
            defaultCapacity,
            allowDropIn,
            dropInPrice,
            categoryId,
            visibleInApp,
            appPictures,
            appIcon,
        } = req.body;
        if (!name?.trim()) {
            return res.status(400).json({ message: "Name is required" });
        }

        const eligibility = normalizeLocationEligibility({ locationScope, eligibleLocationIds });
        if (eligibility.error) {
            return res.status(400).json({ message: eligibility.error });
        }
        const missing = await assertLocationsExist(eligibility.eligibleLocationIds);
        if (missing) return res.status(400).json({ message: missing });

        const category = await resolveCategoryId(categoryId);
        if (category.error) return res.status(400).json({ message: category.error });

        const cls = await Session.create({
            name: name.trim(),
            description: description?.trim() || null,
            categoryId: category.categoryId !== undefined ? category.categoryId : null,
            defaultDurationMinutes: Math.max(15, Number(defaultDurationMinutes) || 60),
            defaultCapacity: Math.max(1, Number(defaultCapacity) || 20),
            allowDropIn: allowDropIn !== false && allowDropIn !== "false",
            visibleInApp: visibleInApp !== false,
            appPictures: appPictures || "default",
            appIcon: appIcon || null,
            dropInPrice: dropInPrice === null || dropInPrice === "" || dropInPrice === undefined
                ? null
                : Math.max(0, Number(dropInPrice) || 0),
            locationScope: eligibility.locationScope,
            eligibleLocationIds: eligibility.eligibleLocationIds,
            isActive: true,
            createdBy: req.user.id,
        });
        res.status(201).json({ message: "Session created", session: cls });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const getAllSessions = async (req, res) => {
    try {
        const blocked = await assertSessionsEnabled(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100 });
        const locationFrag = packageListLocationFilter(req);
        const includeInactive = req.query.includeInactive === "true" || req.query.includeInactive === "1";
        const filter = {
            ...(includeInactive ? {} : { isActive: true }),
            ...locationFrag,
        };

        const [total, sessions] = await Promise.all([
            Session.countDocuments(filter),
            Session.find(filter)
                .populate("eligibleLocationIds", "name locationId")
                .populate("categoryId", "name")
                .sort({ name: 1 })
                .skip(skip)
                .limit(limit),
        ]);

        // Each class with a link to its app picture, for the preview in the class form.
        const withImages = await Promise.all(sessions.map(async (s) => ({
            ...(typeof s.toObject === "function" ? s.toObject() : s),
            imageUrl: await signedImageUrl(req.user.tenantId, s.imageKey),
        })));
        res.status(200).json({
            count: total,
            sessions: withImages,
            pagination: buildPagination(page, limit, total),
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const SESSION_UPDATE_FIELDS = [
    "name",
    "description",
    "isActive",
    "defaultDurationMinutes",
    "defaultCapacity",
    "allowDropIn",
    "visibleInApp",
    "appPictures",
    "appIcon",
];

const updateSession = async (req, res) => {
    try {
        const blocked = await assertSessionsEnabled(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const update = {};
        for (const key of SESSION_UPDATE_FIELDS) {
            if (req.body[key] !== undefined) update[key] = req.body[key];
        }
        if (update.name !== undefined) {
            update.name = String(update.name).trim();
            if (!update.name) {
                return res.status(400).json({ message: "Name is required" });
            }
        }
        if (update.description !== undefined) {
            update.description = update.description?.trim?.() || null;
        }
        if (update.defaultDurationMinutes !== undefined) {
            update.defaultDurationMinutes = Math.max(15, Number(update.defaultDurationMinutes) || 60);
        }
        if (update.defaultCapacity !== undefined) {
            update.defaultCapacity = Math.max(1, Number(update.defaultCapacity) || 1);
        }
        if (update.allowDropIn !== undefined) {
            update.allowDropIn = update.allowDropIn !== false && update.allowDropIn !== "false";
        }
        if (update.visibleInApp !== undefined) {
            update.visibleInApp = update.visibleInApp !== false;
        }
        if (req.body.dropInPrice !== undefined) {
            update.dropInPrice = req.body.dropInPrice === null || req.body.dropInPrice === ""
                ? null
                : Math.max(0, Number(req.body.dropInPrice) || 0);
        }
        if (req.body.categoryId !== undefined) {
            const category = await resolveCategoryId(req.body.categoryId);
            if (category.error) return res.status(400).json({ message: category.error });
            update.categoryId = category.categoryId;
        }

        if (req.body.locationScope !== undefined || req.body.eligibleLocationIds !== undefined) {
            const eligibility = normalizeLocationEligibility({
                locationScope: req.body.locationScope,
                eligibleLocationIds: req.body.eligibleLocationIds,
            });
            if (eligibility.error) {
                return res.status(400).json({ message: eligibility.error });
            }
            const missing = await assertLocationsExist(eligibility.eligibleLocationIds);
            if (missing) return res.status(400).json({ message: missing });
            update.locationScope = eligibility.locationScope;
            update.eligibleLocationIds = eligibility.eligibleLocationIds;
        }

        if (!Object.keys(update).length) {
            return res.status(400).json({ message: "No changes to save" });
        }

        const cls = await Session.findByIdAndUpdate(
            req.params.id,
            { $set: update },
            { returnDocument: "after", runValidators: true }
        )
            .populate("eligibleLocationIds", "name locationId")
            .populate("categoryId", "name");
        if (!cls) return res.status(404).json({ message: "Session not found" });

        publishLive(req.user.tenantId, {
            type: "session",
            message: `Session ${cls.name} was updated`,
            sessionId: cls._id,
            sessionName: cls.name,
        });
        res.status(200).json({ message: "Session updated", session: cls });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const deleteSession = async (req, res) => {
    try {
        const blocked = await assertSessionsEnabled(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const cls = await Session.findByIdAndUpdate(
            req.params.id,
            { isActive: false },
            { new: true }
        );
        if (!cls) return res.status(404).json({ message: "Session not found" });
        res.status(200).json({ message: "Session deactivated" });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/** POST /api/sessions/:id/image (field "image"): the class picture in the member app; replaces the old one. */
const setSessionImage = async (req, res) => {
    try {
        const blocked = await assertSessionsEnabled(req);
        if (blocked) return res.status(blocked.status).json(blocked);
        if (!req.file) return res.status(400).json({ message: "Choose a picture to upload." });
        const tenantId = String(req.user.tenantId);
        const before = await Session.findById(req.params.id).select("imageKey").lean();
        if (!before) return res.status(404).json({ message: "Session not found" });
        const key = await storageService.persistUpload(tenantId, req.file);
        let cls;
        try {
            cls = await Session.findByIdAndUpdate(req.params.id, { $set: { imageKey: key } }, { returnDocument: "after" });
        } catch (error) {
            await storageService.deleteFile(tenantId, key).catch(() => {});
            throw error;
        }
        if (!cls) {
            await storageService.deleteFile(tenantId, key).catch(() => {});
            return res.status(404).json({ message: "Session not found" });
        }
        if (before.imageKey) await storageService.deleteFile(tenantId, before.imageKey).catch(() => {});
        return res.status(200).json({ imageUrl: await signedImageUrl(tenantId, key) });
    } catch (error) {
        return res.status(error.statusCode && error.statusCode < 500 ? error.statusCode : 500).json({ message: error.message });
    }
};

/** DELETE /api/sessions/:id/image: removes the class picture (the app falls back to the class icon). */
const removeSessionImage = async (req, res) => {
    try {
        const blocked = await assertSessionsEnabled(req);
        if (blocked) return res.status(blocked.status).json(blocked);
        const before = await Session.findByIdAndUpdate(req.params.id, { $set: { imageKey: null } }).select("imageKey").lean();
        if (!before) return res.status(404).json({ message: "Session not found" });
        if (before.imageKey) await storageService.deleteFile(String(req.user.tenantId), before.imageKey).catch(() => {});
        return res.status(200).json({ imageUrl: null });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

module.exports = { createSession, getAllSessions, updateSession, deleteSession, setSessionImage, removeSessionImage };

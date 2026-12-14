const Package = require("../models/Package");
const Location = require("../models/Location");
const Session = require("../models/Session");
const SessionCategory = require("../models/SessionCategory");
const { parsePagination, buildPagination } = require("../utils/pagination");
const { publishLive } = require("../utils/liveEvents");
const { tenantAllowsSessions } = require("../utils/tenantTypeBehavior");
const { normalizeSessionInclusions } = require("../utils/sessionPackageUtils");
const {
    normalizeLocationEligibility,
    packageListLocationFilter,
} = require("../utils/packageLocationEligibility");
const { tenantHasSharedPackages } = require("../utils/sharedPackageUtils");
const {
    enrichPromotionNames,
    assertPromotionRefsValid,
} = require("../utils/packagePromotionFulfillment");

async function assertLocationsExist(ids) {
    if (!ids.length) return null;
    const found = await Location.find({ _id: { $in: ids } }).select("_id").lean();
    if (found.length !== ids.length) {
        return "One or more eligible locations were not found";
    }
    return null;
}

async function assertSessionsExist(ids) {
    if (!ids.length) return null;
    const found = await Session.find({ _id: { $in: ids }, isActive: true }).select("_id").lean();
    if (found.length !== ids.length) {
        return "One or more selected sessions were not found";
    }
    return null;
}

async function assertCategoriesExist(ids) {
    if (!ids.length) return null;
    const found = await SessionCategory.find({ _id: { $in: ids }, isActive: true }).select("_id").lean();
    if (found.length !== ids.length) {
        return "One or more selected session categories were not found";
    }
    return null;
}

/** Resolve product-line categoryId for gym|sessions packages. */
async function resolvePackageCategoryId(activityType, categoryId) {
    const type = activityType === "sessions" ? "sessions" : "gym";
    if (type !== "sessions") {
        return { activityType: type, categoryId: null };
    }
    if (!categoryId) {
        return { error: "Category is required when activity type is sessions" };
    }
    const found = await SessionCategory.findOne({ _id: categoryId, isActive: true }).select("_id").lean();
    if (!found) {
        return { error: "Selected category was not found" };
    }
    return { activityType: type, categoryId: found._id };
}

async function resolvePackageInclusions(req, body) {
    if (!(await tenantAllowsSessions(req.user.tenantId))) {
        return {
            includesOpenGym: true,
            opensAllSessions: false,
            opensSessionIds: [],
            opensCategoryIds: [],
            sessionCredits: 0,
            sessionAllocations: [],
        };
    }
    const inclusions = normalizeSessionInclusions(body);
    if (inclusions.error) return { error: inclusions.error };
    if (!inclusions.opensAllSessions) {
        const missingSessions = await assertSessionsExist(inclusions.opensSessionIds);
        if (missingSessions) return { error: missingSessions };
        const missingCategories = await assertCategoriesExist(inclusions.opensCategoryIds);
        if (missingCategories) return { error: missingCategories };
    }
    return inclusions;
}

// Create catalog package (Sales Manager / Owner)
const createPackage = async (req, res) => {
    try {
        const {
            name,
            activityType,
            categoryId,
            duration,
            accessType,
            sessionLimit,
            price,
            freezeLimitDays,
            invitationLimit,
            renewalDiscountPercent,
            description,
            locationScope,
            eligibleLocationIds,
            isShared,
            sharedMemberCount,
            promotions: rawPromotions,
            visibleInApp,
        } = req.body;

        if (!name?.trim() || price == null) {
            return res.status(400).json({ message: "Name and price are required" });
        }

        const wantsShared = Boolean(isShared);
        if (wantsShared && !tenantHasSharedPackages(req.tenant, req.plan)) {
            return res.status(403).json({
                code: "FEATURE_NOT_IN_PLAN",
                message: "Shared packages are not enabled for this gym",
            });
        }
        const resolvedSharedCount = wantsShared
            ? Math.min(10, Math.max(2, Number(sharedMemberCount) || 2))
            : 2;

        const resolvedAccessType = accessType === "sessions" ? "sessions" : "unlimited";
        const resolvedSessionLimit = resolvedAccessType === "sessions"
            ? Math.max(0, Number(sessionLimit) || 0)
            : 0;
        if (resolvedAccessType === "sessions" && resolvedSessionLimit < 1) {
            return res.status(400).json({ message: "Session limit must be at least 1 for session packages" });
        }

        const eligibility = normalizeLocationEligibility({ locationScope, eligibleLocationIds });
        if (eligibility.error) {
            return res.status(400).json({ message: eligibility.error });
        }
        const missing = await assertLocationsExist(eligibility.eligibleLocationIds);
        if (missing) return res.status(400).json({ message: missing });

        const inclusions = await resolvePackageInclusions(req, req.body);
        if (inclusions.error) return res.status(400).json({ message: inclusions.error });

        const category = await resolvePackageCategoryId(activityType || "gym", categoryId);
        if (category.error) return res.status(400).json({ message: category.error });

        const promotionsError = await assertPromotionRefsValid(rawPromotions);
        if (promotionsError) return res.status(400).json({ message: promotionsError });
        const promotions = await enrichPromotionNames(rawPromotions);

        const pkg = await Package.create({
            name: name.trim(),
            activityType: category.activityType,
            categoryId: category.categoryId,
            duration,
            accessType: resolvedAccessType,
            sessionLimit: resolvedSessionLimit,
            price: Number(price),
            freezeLimitDays: Number(freezeLimitDays) || 0,
            invitationLimit: Number(invitationLimit) || 0,
            renewalDiscountPercent: Number(renewalDiscountPercent) || 0,
            description: description?.trim() || null,
            includesOpenGym: inclusions.includesOpenGym,
            opensAllSessions: inclusions.opensAllSessions,
            opensSessionIds: inclusions.opensSessionIds,
            opensCategoryIds: inclusions.opensCategoryIds,
            sessionCredits: inclusions.sessionCredits,
            sessionAllocations: inclusions.sessionAllocations,
            locationScope: eligibility.locationScope,
            eligibleLocationIds: eligibility.eligibleLocationIds,
            isShared: wantsShared,
            sharedMemberCount: resolvedSharedCount,
            promotions,
            visibleInApp: visibleInApp !== false,
            isActive: true,
            hasException: false,
            createdBy: req.user.id,
        });
        res.status(201).json({ message: "Package created", package: pkg });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Get all active packages (optionally filtered by navbar branch)
const getAllPackages = async (req, res) => {
    try {
        const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50 });
        const locationFrag = packageListLocationFilter(req);
        const filter = {
            isActive: true,
            hasException: { $ne: true },
            ...locationFrag,
        };

        const [total, packages] = await Promise.all([
            Package.countDocuments(filter),
            Package.find(filter)
                .populate("eligibleLocationIds", "name locationId")
                .populate("categoryId", "name")
                .populate("opensSessionIds", "name categoryId")
                .populate("opensCategoryIds", "name")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit),
        ]);

        res.status(200).json({
            count: total,
            packages,
            pagination: buildPagination(page, limit, total),
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const PACKAGE_UPDATE_FIELDS = [
    "name",
    "activityType",
    "duration",
    "accessType",
    "sessionLimit",
    "price",
    "freezeLimitDays",
    "invitationLimit",
    "renewalDiscountPercent",
    "description",
    "isActive",
    "isShared",
    "sharedMemberCount",
    "visibleInApp",
];

// Update package
const updatePackage = async (req, res) => {
    try {
        const update = {};
        for (const key of PACKAGE_UPDATE_FIELDS) {
            if (req.body[key] !== undefined) update[key] = req.body[key];
        }

        if (req.body.activityType !== undefined || req.body.categoryId !== undefined) {
            const nextType = req.body.activityType !== undefined
                ? req.body.activityType
                : undefined;
            // When only categoryId is patched, resolve against existing package type below after load.
            if (nextType !== undefined) {
                const category = await resolvePackageCategoryId(nextType, req.body.categoryId);
                if (category.error) return res.status(400).json({ message: category.error });
                update.activityType = category.activityType;
                update.categoryId = category.categoryId;
            } else if (req.body.categoryId !== undefined) {
                const existing = await Package.findById(req.params.id).select("activityType").lean();
                if (!existing) return res.status(404).json({ message: "Package not found" });
                const category = await resolvePackageCategoryId(existing.activityType, req.body.categoryId);
                if (category.error) return res.status(400).json({ message: category.error });
                update.activityType = category.activityType;
                update.categoryId = category.categoryId;
            }
        }

        if (req.body.promotions !== undefined) {
            const promotionsError = await assertPromotionRefsValid(req.body.promotions);
            if (promotionsError) return res.status(400).json({ message: promotionsError });
            update.promotions = await enrichPromotionNames(req.body.promotions);
        }

        if (update.isShared !== undefined) {
            update.isShared = Boolean(update.isShared);
            if (update.isShared && !tenantHasSharedPackages(req.tenant, req.plan)) {
                return res.status(403).json({
                    code: "FEATURE_NOT_IN_PLAN",
                    message: "Shared packages are not enabled for this gym",
                });
            }
            if (!update.isShared) {
                update.sharedMemberCount = 2;
            }
        }
        if (update.sharedMemberCount !== undefined) {
            update.sharedMemberCount = Math.min(
                10,
                Math.max(2, Number(update.sharedMemberCount) || 2)
            );
        }

        if (update.accessType !== undefined) {
            update.accessType = update.accessType === "sessions" ? "sessions" : "unlimited";
        }
        if (update.accessType === "unlimited") {
            update.sessionLimit = 0;
        } else if (update.accessType === "sessions" || update.sessionLimit !== undefined) {
            const limit = Number(update.sessionLimit);
            if (update.accessType === "sessions" && (!Number.isFinite(limit) || limit < 1)) {
                return res.status(400).json({ message: "Session limit must be at least 1 for session packages" });
            }
            if (Number.isFinite(limit)) update.sessionLimit = Math.max(0, limit);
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

        const inclusionTouched = (
            req.body.includesOpenGym !== undefined
            || req.body.opensAllSessions !== undefined
            || req.body.opensSessionIds !== undefined
            || req.body.opensCategoryIds !== undefined
            || req.body.sessionCredits !== undefined
            || req.body.sessionAllocations !== undefined
        );
        if (inclusionTouched) {
            const inclusions = await resolvePackageInclusions(req, req.body);
            if (inclusions.error) return res.status(400).json({ message: inclusions.error });
            update.includesOpenGym = inclusions.includesOpenGym;
            update.opensAllSessions = inclusions.opensAllSessions;
            update.opensSessionIds = inclusions.opensSessionIds;
            update.opensCategoryIds = inclusions.opensCategoryIds;
            update.sessionCredits = inclusions.sessionCredits;
            update.sessionAllocations = inclusions.sessionAllocations;
        }

        if (!Object.keys(update).length) {
            return res.status(400).json({ message: "No changes to save" });
        }

        const pkg = await Package.findByIdAndUpdate(
            req.params.id,
            { $set: update },
            { returnDocument: "after", runValidators: true }
        )
            .populate("eligibleLocationIds", "name locationId")
            .populate("categoryId", "name")
            .populate("opensSessionIds", "name categoryId")
            .populate("opensCategoryIds", "name");
        if (!pkg) return res.status(404).json({ message: "Package not found" });
        publishLive(req.user.tenantId, {
            type: "package",
            message: `Package ${pkg.name} was updated`,
            packageId: pkg._id,
            packageName: pkg.name,
        });
        res.status(200).json({ message: "Package updated", package: pkg });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Delete package (soft delete — set isActive false)
const deletePackage = async (req, res) => {
    try {
        const pkg = await Package.findByIdAndUpdate(
            req.params.id,
            { isActive: false },
            { new: true }
        );
        if (!pkg) return res.status(404).json({ message: "Package not found" });
        res.status(200).json({ message: "Package deactivated" });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

module.exports = { createPackage, getAllPackages, updatePackage, deletePackage };

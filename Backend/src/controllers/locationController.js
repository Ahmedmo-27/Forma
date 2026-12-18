const mongoose = require("mongoose");
const Location = require("../models/Location");
const Member = require("../models/Member");
const Tenant = require("../models/Tenant");
const { CHECK_IN_MODES, normalizeMode, tenantDefaultCheckInMode } = require("../utils/checkInMode");
const Package = require("../models/Package");
const TenantUsage = require("../models/TenantUsage");
const { getEffectiveLimits, getEffectiveFeatures } = require("../models/Tenant");
const { nextSequence } = require("../utils/sequence");
const { writeAudit } = require("../utils/audit");
const { runAsPlatform } = require("../context/tenantContext");
const { planLimitPayload } = require("../services/planLimitService");
const {
    resolveAllowedLocationIds,
    userHasAllLocations,
    serializeLocation,
    userCanAccessLocation,
} = require("../utils/locationScope");

function formatCode(seq) {
    return `LOC-${String(seq).padStart(3, "0")}`;
}

async function syncBranchCount(tenantId) {
    const count = await Location.countDocuments({});
    await runAsPlatform(async () => {
        await TenantUsage.findOneAndUpdate(
            { tenantId },
            {
                $set: { branchCount: count, refreshedAt: new Date() },
                $setOnInsert: { tenantId },
            },
            { upsert: true }
        );
    }, { reason: "sync_branch_count" });
    return count;
}

/** Multi-branch is purely feature-driven (plan features and per-gym overrides). */
async function ensurePlanAllowsMulti(req) {
    const features = getEffectiveFeatures(req.tenant, req.plan);
    return features.includes("multi_branches");
}

const listLocations = async (req, res) => {
    try {
        let all = await Location.find({}).sort({ createdAt: 1 }).lean();
        if (!all.length && req.user?.tenantId) {
            const main = await ensureMainLocation(req.user.tenantId);
            all = [main.toObject ? main.toObject() : main];
        }
        const defaultCheckInMode = await tenantDefaultCheckInMode(req.user?.tenantId);
        const allowed = resolveAllowedLocationIds(req.user, req.tenant);
        const visible =
            allowed === null
                ? all
                : all.filter((loc) => allowed.includes(String(loc._id)));

        res.json({
            locations: visible.map((loc) => serializeLocation(loc, { defaultCheckInMode })),
            // Gym-wide count: a restricted user's list can be shorter than this.
            totalLocations: all.length,
            defaultCheckInMode,
            // null allowed set = unrestricted (incl. empty role defaults)
            canAccessAllLocations: userHasAllLocations(req.user) || allowed === null,
            canManage: req.user.role === "Owner",
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const createLocation = async (req, res) => {
    try {
        if (req.user.role !== "Owner") {
            return res.status(403).json({ message: "Only the owner can manage locations" });
        }

        const multi = await ensurePlanAllowsMulti(req);
        const existingCount = await Location.countDocuments({});

        // Without multi_branches, allow at most one location (Main bootstrap).
        if (!multi && existingCount >= 1) {
            return res.status(403).json({
                code: "FEATURE_NOT_IN_PLAN",
                message: "Multi-branch locations are not enabled for your gym. Upgrade your plan or contact support.",
            });
        }

        const limits = getEffectiveLimits(req.tenant, req.plan);
        const maxBranches = limits.maxBranches || 1;
        if (existingCount >= maxBranches) {
            return res.status(403).json(planLimitPayload({
                limit: "maxBranches",
                current: existingCount,
                max: maxBranches,
                message: `Your plan allows up to ${maxBranches} location${maxBranches === 1 ? "" : "s"}. Upgrade your plan to add more branches.`,
                requestId: req.requestId,
            }));
        }

        const name = String(req.body?.name || "").trim();
        if (!name) {
            return res.status(400).json({ message: "name is required" });
        }

        const branch_location = String(req.body?.branch_location || "").trim();
        const seq = await nextSequence("locationId", 1);
        const locationId = formatCode(seq);

        const createPayload = {
            name,
            locationId,
            branch_location,
        };
        if (req.body?.openGymDropInPrice !== undefined
            && req.body.openGymDropInPrice !== null
            && req.body.openGymDropInPrice !== "") {
            const n = Number(req.body.openGymDropInPrice);
            if (!Number.isFinite(n) || n < 0) {
                return res.status(400).json({ message: "Enter a valid open-gym drop-in price" });
            }
            createPayload.openGymDropInPrice = n;
        }

        const location = await Location.create(createPayload);

        await syncBranchCount(req.user.tenantId);

        await writeAudit({
            action: "location_created",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "location",
            targetId: location._id,
            meta: { name, locationId },
            req,
        });

        const defaultCheckInMode = await tenantDefaultCheckInMode(req.user.tenantId);
        res.status(201).json({ message: "Location created", location: serializeLocation(location, { defaultCheckInMode }) });
    } catch (error) {
        if (error?.code === 11000) {
            return res.status(409).json({ message: "A location with this code already exists" });
        }
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const updateLocation = async (req, res) => {
    try {
        if (req.user.role !== "Owner") {
            return res.status(403).json({ message: "Only the owner can manage locations" });
        }

        const location = await Location.findById(req.params.id);
        if (!location) {
            return res.status(404).json({ message: "Location not found" });
        }

        if (req.body?.name != null) {
            const name = String(req.body.name).trim();
            if (!name) return res.status(400).json({ message: "name cannot be empty" });
            location.name = name;
        }
        if (req.body?.branch_location != null) {
            location.branch_location = String(req.body.branch_location).trim();
        }
        if (req.body?.openGymDropInPrice !== undefined) {
            if (req.body.openGymDropInPrice === null || req.body.openGymDropInPrice === "") {
                location.openGymDropInPrice = null;
            } else {
                const n = Number(req.body.openGymDropInPrice);
                if (!Number.isFinite(n) || n < 0) {
                    return res.status(400).json({ message: "Enter a valid open-gym drop-in price" });
                }
                location.openGymDropInPrice = n;
            }
        }

        await location.save();

        await writeAudit({
            action: "location_updated",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "location",
            targetId: location._id,
            meta: { name: location.name, locationId: location.locationId },
            req,
        });

        const defaultCheckInMode = await tenantDefaultCheckInMode(req.user.tenantId);
        res.json({ message: "Location updated", location: serializeLocation(location, { defaultCheckInMode }) });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const MODE_EDIT_ROLES = ["Owner", "General Manager"];
const FOLLOW_DEFAULT = "DEFAULT";

/**
 * PATCH /api/locations/:id/checkin-mode { checkInMode: "QR" | "ACCESS_CARD" | "DEFAULT" }
 * Owner and General Manager pick how members check in at a branch. "DEFAULT"
 * (or null) clears the branch's own pick so it follows the gym default. Only
 * this field changes, so the General Manager needs no gym-settings access for it.
 */
const updateCheckInMode = async (req, res) => {
    try {
        if (!MODE_EDIT_ROLES.includes(req.user.role)) {
            return res.status(403).json({ message: "Only the owner or general manager can change the check-in mode" });
        }
        const raw = req.body?.checkInMode;
        const wantsDefault = raw === null || String(raw ?? "").trim().toUpperCase() === FOLLOW_DEFAULT;
        const mode = wantsDefault ? null : normalizeMode(raw);
        if (!wantsDefault && !mode) {
            return res.status(400).json({
                code: "INVALID_CHECKIN_MODE",
                message: `checkInMode must be one of: ${[...CHECK_IN_MODES, FOLLOW_DEFAULT].join(", ")}`,
            });
        }
        if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ""))) {
            return res.status(404).json({ message: "Location not found" });
        }
        const location = await Location.findById(req.params.id);
        if (!location) {
            return res.status(404).json({ message: "Location not found" });
        }
        if (req.user.role !== "Owner" && !userCanAccessLocation(req.user, req.tenant, location._id)) {
            return res.status(403).json({ code: "LOCATION_FORBIDDEN", message: "You do not have access to this branch" });
        }
        const previous = normalizeMode(location.checkInMode);
        if (previous !== mode) {
            location.checkInMode = mode;
            await location.save();
            await writeAudit({
                action: "location_checkin_mode_updated",
                actor: req.user.id,
                actorRole: req.user.role,
                targetType: "location",
                targetId: location._id,
                meta: {
                    name: location.name,
                    locationId: location.locationId,
                    from: previous || FOLLOW_DEFAULT,
                    to: mode || FOLLOW_DEFAULT,
                },
                req,
            });
        }
        const defaultCheckInMode = await tenantDefaultCheckInMode(req.user.tenantId);
        res.json({ message: "Check-in mode updated", location: serializeLocation(location, { defaultCheckInMode }) });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * PATCH /api/locations/checkin-mode/default { defaultCheckInMode: "QR" | "ACCESS_CARD" }
 * The gym-wide mode for every branch that does not pick its own. Owner, and a
 * General Manager with access to every branch (the default reaches all of them).
 */
const updateDefaultCheckInMode = async (req, res) => {
    try {
        if (!MODE_EDIT_ROLES.includes(req.user.role)) {
            return res.status(403).json({ message: "Only the owner or general manager can change the check-in mode" });
        }
        if (req.user.role !== "Owner" && resolveAllowedLocationIds(req.user, req.tenant) !== null) {
            return res.status(403).json({
                code: "LOCATION_FORBIDDEN",
                message: "The default check-in mode applies to every branch. Ask the owner to change it.",
            });
        }
        const mode = normalizeMode(req.body?.defaultCheckInMode);
        if (!mode) {
            return res.status(400).json({
                code: "INVALID_CHECKIN_MODE",
                message: `defaultCheckInMode must be one of: ${CHECK_IN_MODES.join(", ")}`,
            });
        }
        const tenant = await Tenant.findById(req.user.tenantId);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });
        if (!tenant.settings) tenant.settings = {};
        const previous = normalizeMode(tenant.settings.defaultCheckInMode) || "QR";
        if (previous !== mode) {
            tenant.settings.defaultCheckInMode = mode;
            tenant.markModified("settings.defaultCheckInMode");
            await tenant.save();
            await writeAudit({
                action: "tenant_default_checkin_mode_updated",
                actor: req.user.id,
                actorRole: req.user.role,
                targetType: "tenant",
                targetId: tenant._id,
                meta: { from: previous, to: mode },
                req,
            });
        }
        const all = await Location.find({}).sort({ createdAt: 1 }).lean();
        const allowed = resolveAllowedLocationIds(req.user, req.tenant);
        const visible = allowed === null ? all : all.filter((loc) => allowed.includes(String(loc._id)));
        res.json({
            message: "Default check-in mode updated",
            defaultCheckInMode: mode,
            locations: visible.map((loc) => serializeLocation(loc, { defaultCheckInMode: mode })),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const deleteLocation = async (req, res) => {
    try {
        if (req.user.role !== "Owner") {
            return res.status(403).json({ message: "Only the owner can manage locations" });
        }

        const location = await Location.findById(req.params.id);
        if (!location) {
            return res.status(404).json({ message: "Location not found" });
        }

        const total = await Location.countDocuments({});
        if (total <= 1) {
            return res.status(400).json({
                message: "Cannot delete the last location",
                code: "LAST_LOCATION",
            });
        }

        // Members are gym-wide, so they never block a branch delete. Packages limited
        // to this branch would be left pointing at nothing, so those must be edited first.
        const packageCount = await Package.countDocuments({
            locationScope: "branches",
            eligibleLocationIds: location._id,
        });
        if (packageCount > 0) {
            return res.status(400).json({
                message: `Remove this branch from ${packageCount} package(s) before deleting it`,
                code: "LOCATION_HAS_PACKAGES",
                packageCount,
            });
        }

        await Location.deleteOne({ _id: location._id });
        // Guests first added here would otherwise be listed at no branch.
        await Member.updateMany({ createdLocationId: location._id }, { $set: { createdLocationId: null } });
        await syncBranchCount(req.user.tenantId);

        await writeAudit({
            action: "location_deleted",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "location",
            targetId: location._id,
            meta: { name: location.name, locationId: location.locationId },
            req,
        });

        res.json({ message: "Location deleted" });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * Ensure a Main location exists for the current tenant. Used by migration
 * and as a safety net when listing.
 */
async function ensureMainLocation(tenantId) {
    // Unit tests / cold start without Mongo: fail fast instead of 10s buffer timeout
    if (mongoose.connection.readyState !== 1) {
        const err = new Error("MongoDB is not connected; cannot ensure Main location");
        err.code = "DB_NOT_CONNECTED";
        throw err;
    }

    const existing = await Location.findOne({}).sort({ createdAt: 1 });
    if (existing) return existing;

    const location = await Location.create({
        name: "Main",
        locationId: "LOC-001",
        branch_location: "",
    });

    // Keep sequence at least 1 so next create is LOC-002
    try {
        await nextSequence("locationId", 1, tenantId ? String(tenantId) : null);
    } catch (_) {
        // Sequence bump is best-effort during bootstrap
    }
    if (tenantId) await syncBranchCount(tenantId);
    return location;
}

module.exports = {
    updateCheckInMode,
    updateDefaultCheckInMode,
    listLocations,
    createLocation,
    updateLocation,
    deleteLocation,
    ensureMainLocation,
    syncBranchCount,
    formatCode,
};

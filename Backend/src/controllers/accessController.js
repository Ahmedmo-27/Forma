const User = require("../models/User");
const Tenant = require("../models/Tenant");
const { getEffectiveFeatures } = require("../models/Tenant");
const { writeAudit } = require("../utils/audit");
const { runAsPlatform } = require("../context/tenantContext");
const {
    canEditTarget,
    groupFeaturesFor,
    directoryRolesFor,
    diffConfirmedFeatures,
    syncLegacyFields,
    effectiveAreas,
    roleDefaults,
} = require("../utils/accessControl");
const { normalizeAreas, areasWithinActor, AREAS, savedAreasFor } = require("../config/roleAccess");

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const searchUsersForAccess = async (req, res) => {
    try {
        req.user.areas = await actorAreas(req);
        const roles = directoryRolesFor(req.user);
        if (!roles.length) return res.status(403).json({ message: "Not authorized" });

        const role = String(req.query.role || "").trim();
        if (role) {
            if (!roles.includes(role)) return res.status(403).json({ message: "Not authorized" });
            const users = await User.find({ role, _id: { $ne: req.user.id } })
                .select("name email username mobile_number role allowedLocationIds canAccessAllLocations isBlocked restrictionType suspendedUntil blockedReason")
                .sort({ name: 1 })
                .limit(200)
                .lean();
            return res.json({
                users: filterUsersByLocationScope(users, req.tenant, req.locationScope)
                    .map((user) => ({
                        _id: user._id,
                        name: user.name,
                        email: user.email || "",
                        username: user.username || "",
                        mobile_number: user.mobile_number || "",
                        role: user.role,
                        isBlocked: Boolean(user.isBlocked),
                        restrictionType: user.restrictionType || null,
                        suspendedUntil: user.suspendedUntil || null,
                        blockedReason: user.blockedReason || null,
                    })),
            });
        }

        const q = String(req.query.q || "").trim();
        if (q.length < 1) return res.json({ users: [] });

        const regex = new RegExp(escapeRegex(q), "i");
        const users = await User.find({
            role: { $in: roles },
            _id: { $ne: req.user.id },
            $or: [{ name: regex }, { email: regex }],
        })
            .select("name email username mobile_number role allowedLocationIds canAccessAllLocations isBlocked restrictionType suspendedUntil blockedReason")
            .sort({ name: 1 })
            .limit(40)
            .lean();

        res.json({
            users: filterUsersByLocationScope(users, req.tenant, req.locationScope)
                .slice(0, 8)
                .map((user) => ({
                    _id: user._id,
                    name: user.name,
                    email: user.email || "",
                    username: user.username || "",
                    mobile_number: user.mobile_number || "",
                    role: user.role,
                    isBlocked: Boolean(user.isBlocked),
                    restrictionType: user.restrictionType || null,
                    suspendedUntil: user.suspendedUntil || null,
                    blockedReason: user.blockedReason || null,
                })),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const Location = require("../models/Location");
const {
    userHasAllLocations,
    toIdStrings,
    filterUsersByLocationScope,
} = require("../utils/locationScope");
const { applyLocationAccessInTenant } = require("../utils/userLocationAccess");
const { resolveMembership } = require("../utils/staffMembership");

async function applyLocationGrants(req, user) {
    return applyLocationAccessInTenant(req.user, user, req.user.tenantId || user.tenantId, req.body || {});
}

/** Branch access as sign-in resolves it: this gym's membership, else the user's own fields. */
function locationAccessView(req, user) {
    const view = resolveMembership(user, req.user.tenantId) || user;
    return {
        allowedLocationIds: toIdStrings(view.allowedLocationIds),
        canAccessAllLocations: userHasAllLocations(view),
    };
}

const getUserAccess = async (req, res) => {
    try {
        req.user.areas = await actorAreas(req);
        const context = await accessContextForReq(req);
        const user = await User.findById(req.params.id).select(
            "name email username mobile_number role abilities canViewPhones featureAccess accessOverrides allowedLocationIds canAccessAllLocations tenantId memberships isBlocked restrictionType suspendedUntil blockedReason blockedAt"
        );
        if (!user) return res.status(404).json({ message: "User not found" });
        if (!canEditTarget(req.user, user)) {
            return res.status(403).json({ message: "You cannot edit this user's access" });
        }

        let locations = [];
        try {
            locations = await Location.find({}).sort({ createdAt: 1 }).select("name locationId").lean();
        } catch {
            locations = [];
        }

        res.json({
            user: {
                _id: user._id,
                name: user.name,
                email: user.email || "",
                username: user.username || "",
                mobile_number: user.mobile_number || "",
                role: user.role,
                ...locationAccessView(req, user),
                accessOverrides: {
                    add: user.accessOverrides?.add || [],
                    remove: user.accessOverrides?.remove || [],
                },
                isBlocked: Boolean(user.isBlocked),
                restrictionType: user.restrictionType || null,
                suspendedUntil: user.suspendedUntil || null,
                blockedReason: user.blockedReason || null,
                blockedAt: user.blockedAt || null,
            },
            groups: groupFeaturesFor(req.user, user, context),
            locations: locations.map((loc) => ({
                _id: loc._id,
                name: loc.name,
                locationId: loc.locationId,
            })),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const updateUserAccess = async (req, res) => {
    try {
        const { features } = req.body || {};
        if (!Array.isArray(features) || features.some((key) => typeof key !== "string")) {
            return res.status(400).json({ message: "features must be an array of feature keys" });
        }
        req.user.areas = await actorAreas(req);
        const context = await accessContextForReq(req);

        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: "User not found" });
        if (!canEditTarget(req.user, user)) {
            return res.status(403).json({ message: "You cannot edit this user's access" });
        }

        const diff = diffConfirmedFeatures(req.user, user, features, context);
        if (diff.error) return res.status(400).json({ message: diff.error });

        user.featureAccess = { grants: diff.grants, revokes: diff.revokes };
        user.markModified("featureAccess");
        syncLegacyFields(user);

        const locationResult = await applyLocationGrants(req, user);
        if (locationResult?.error) {
            return res.status(locationResult.status || 400).json({ message: locationResult.error });
        }

        await user.save();

        await writeAudit({
            action: "access_updated",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "user",
            targetId: user._id,
            meta: {
                grants: diff.grants,
                revokes: diff.revokes,
                role: user.role,
                ...(locationResult || {}),
            },
            req,
        });

        let locations = [];
        try {
            locations = await Location.find({}).sort({ createdAt: 1 }).select("name locationId").lean();
        } catch {
            locations = [];
        }

        res.json({
            message: "Access updated",
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                ...locationAccessView(req, user),
            },
            groups: groupFeaturesFor(req.user, user, context),
            locations: locations.map((loc) => ({
                _id: loc._id,
                name: loc.name,
                locationId: loc.locationId,
            })),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

async function getTenantWithPlan(req) {
    const { populateEntitlement, entitlementFromTenant } = require("../utils/entitlementLoader");
    let tenant = req.tenant;
    if (!tenant && req.user?.tenantId) {
        tenant = await runAsPlatform(async () => populateEntitlement(Tenant.findById(req.user.tenantId)));
    } else if (tenant && !entitlementFromTenant(tenant)) {
        // Only reload when we have a real id — stub tenants in unit tests have neither.
        const id = tenant._id || tenant.id;
        if (id) {
            tenant = await runAsPlatform(async () => populateEntitlement(Tenant.findById(id)));
        }
    }
    return tenant;
}

async function accessContextForReq(req) {
    const { entitlementFromTenant } = require("../utils/entitlementLoader");
    const tenant = await getTenantWithPlan(req);
    const entitlement = entitlementFromTenant(tenant);
    return {
        roleAccess: tenant?.roleAccess || null,
        planFeatures: entitlement ? getEffectiveFeatures(tenant, entitlement) : null,
    };
}

async function actorAreas(req) {
    const tenant = await getTenantWithPlan(req);
    const context = await accessContextForReq(req);
    const saved = savedAreasFor(tenant?.roleAccess, req.user?.role);
    if (saved && saved.includes("staff")) {
        req.user.hasStaffAccess = true;
    }
    return effectiveAreas(req.user, context);
}

const updateUserAreaAccess = async (req, res) => {
    try {
        const parsed = normalizeAreas([...(req.body?.add || []), ...(req.body?.remove || [])]);
        if (!Array.isArray(req.body?.add) || !Array.isArray(req.body?.remove)) {
            return res.status(400).json({ message: "add and remove must be arrays of area keys" });
        }
        if (parsed.error) return res.status(400).json({ message: parsed.error });

        req.user.areas = await actorAreas(req);
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: "User not found" });
        if (!canEditTarget(req.user, user)) {
            return res.status(403).json({ message: "You cannot edit this user's access" });
        }
        if (req.user.role !== "Owner" && (user.role === "Owner" || user.role === "General Manager")) {
            return res.status(403).json({ message: "You cannot edit this user's access" });
        }

        const addParsed = normalizeAreas(req.body.add);
        const removeParsed = normalizeAreas(req.body.remove);
        if (addParsed.error) return res.status(400).json({ message: addParsed.error });
        if (removeParsed.error) return res.status(400).json({ message: removeParsed.error });

        if (req.user.role !== "Owner") {
            const mine = await actorAreas(req);
            const limited = areasWithinActor(addParsed.areas, mine);
            if (limited.error) return res.status(403).json({ message: limited.error });
        }

        user.accessOverrides = { add: addParsed.areas, remove: removeParsed.areas };
        user.markModified("accessOverrides");
        await user.save();

        await writeAudit({
            action: "user_area_access_updated",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "user",
            targetId: user._id,
            meta: { add: addParsed.areas, remove: removeParsed.areas, role: user.role },
            req,
        });

        res.json({
            message: "Access updated",
            user: { _id: user._id, role: user.role },
            accessOverrides: user.accessOverrides,
            defaults: roleDefaults(user.role),
            catalog: AREAS,
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = {
    searchUsersForAccess,
    getUserAccess,
    updateUserAccess,
    updateUserAreaAccess,
};

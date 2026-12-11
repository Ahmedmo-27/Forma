const mongoose = require("mongoose");

/**
 * Owner always has all-location access. GM (and others) use canAccessAllLocations
 * or an explicit allowedLocationIds / role default list.
 */
function userHasAllLocations(user) {
    if (!user) return false;
    if (user.role === "Owner") return true;
    return user.canAccessAllLocations === true;
}

function toIdStrings(ids) {
    if (!Array.isArray(ids)) return [];
    return ids
        .map((id) => (id == null ? null : String(id._id || id)))
        .filter(Boolean);
}

/**
 * Resolve which location ObjectIds a user may access.
 * @returns {null|string[]} null means all locations in the tenant
 */
function resolveAllowedLocationIds(user, tenant) {
    if (userHasAllLocations(user)) return null;

    const personal = toIdStrings(user?.allowedLocationIds);
    if (personal.length) return personal;

    const roleKey = user?.role;
    const roleDefaults = tenant?.roleLocationAccess?.[roleKey];
    if (Array.isArray(roleDefaults) && roleDefaults.length) {
        return toIdStrings(roleDefaults);
    }

    // PRODUCT DECISION (keep): empty personal + role grants = all locations in the tenant.
    // Restricted-until-granted would return [] and break Sales Manager / Call Center lists
    // until Access Control is configured. Owners still force-bypass via userHasAllLocations.
    return null;
}

function userCanAccessLocation(user, tenant, locationObjectId) {
    if (!locationObjectId) return false;
    const allowed = resolveAllowedLocationIds(user, tenant);
    if (allowed === null) return true;
    return allowed.includes(String(locationObjectId));
}

/**
 * Active branch ids for a request locationScope (empty = unrestricted / none).
 * @returns {null|string[]} null = unrestricted (show all users); [] = none
 */
function scopeLocationIdStrings(locationScope) {
    if (!locationScope || locationScope.mode === "unrestricted") return null;
    if (locationScope.mode === "none") return [];
    if (locationScope.mode === "one" && locationScope.locationId) {
        return [String(locationScope.locationId)];
    }
    if (locationScope.mode === "subset" && Array.isArray(locationScope.locationIds)) {
        return locationScope.locationIds.map((id) => String(id));
    }
    return null;
}

/**
 * Whether a staff user should appear in branch-scoped lists (Call Center authors, teams, access).
 * Access-based: all-access users always match; otherwise grants must intersect the active scope.
 */
function userVisibleInLocationScope(user, tenant, locationScope) {
    const scopeIds = scopeLocationIdStrings(locationScope);
    if (scopeIds === null) return true;
    if (!scopeIds.length) return false;

    const allowed = resolveAllowedLocationIds(user, tenant);
    if (allowed === null) return true;
    if (!allowed.length) return false;
    return allowed.some((id) => scopeIds.includes(String(id)));
}

function filterUsersByLocationScope(users, tenant, locationScope) {
    if (!Array.isArray(users)) return [];
    const scopeIds = scopeLocationIdStrings(locationScope);
    if (scopeIds === null) return users;
    return users.filter((user) => userVisibleInLocationScope(user, tenant, locationScope));
}

function toObjectIds(ids) {
    return [...new Set((ids || []).map((id) => String(id?._id || id || "")).filter(Boolean))]
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));
}

/**
 * Members are not tied to a branch. Branch-scoped member reports use the branch each
 * subscription was sold at (subscriptions.locationId).
 * Mongo fragment for members holding at least one subscription sold in the active scope.
 * Empty object = no restriction.
 */
function memberSaleLocationFilter(scope) {
    const ids = scopeLocationIdStrings(scope);
    if (ids === null) return {};
    const oids = toObjectIds(ids);
    if (!oids.length) return { "subscriptions.locationId": { $in: [] } };
    return oids.length === 1
        ? { "subscriptions.locationId": oids[0] }
        : { "subscriptions.locationId": { $in: oids } };
}

/** Whether a subscription was sold in the active branch scope. */
function subscriptionInLocationScope(sub, scope) {
    const ids = scopeLocationIdStrings(scope);
    if (ids === null) return true;
    if (!sub?.locationId) return false;
    return ids.includes(String(sub.locationId._id || sub.locationId));
}

/**
 * Keep only subscriptions sold in the active branch scope on loaded member docs (mutates).
 * Use after a memberSaleLocationFilter query so other-branch sales are not counted.
 */
function keepSubscriptionsInLocationScope(members, scope) {
    if (scopeLocationIdStrings(scope) === null || !Array.isArray(members)) return members;
    for (const member of members) {
        if (Array.isArray(member?.subscriptions)) {
            member.subscriptions = member.subscriptions.filter((sub) => subscriptionInLocationScope(sub, scope));
        }
    }
    return members;
}

/**
 * ElemMatch for today's check-in logs scoped to a location (or set).
 */
function checkInLocationElemMatch(scope, dateRange) {
    const base = {
        type: "check-in",
        createdAt: { $gte: dateRange.start, $lte: dateRange.end },
    };
    if (!scope || scope.mode === "unrestricted") return base;
    if (scope.mode === "one" && scope.locationId) {
        return { ...base, locationId: new mongoose.Types.ObjectId(String(scope.locationId)) };
    }
    if (scope.mode === "subset" && Array.isArray(scope.locationIds) && scope.locationIds.length) {
        return {
            ...base,
            locationId: {
                $in: scope.locationIds.map((id) => new mongoose.Types.ObjectId(String(id))),
            },
        };
    }
    if (scope.mode === "none") {
        return { ...base, locationId: { $in: [] } };
    }
    return base;
}

function locationFilterIsActive(locationFilter) {
    return Boolean(locationFilter && Object.keys(locationFilter).length > 0);
}

function extractLocationIdsFromFilter(locationFilter) {
    const targets = new Set();
    const collect = (clause) => {
        if (!clause || typeof clause !== "object") return;
        const lid = clause.locationId;
        if (lid && lid.$in) {
            for (const value of lid.$in) targets.add(String(value));
        } else if (lid != null) {
            targets.add(String(lid._id || lid));
        }
        const lids = clause.locationIds;
        if (lids && lids.$in) {
            for (const value of lids.$in) targets.add(String(value));
        } else if (lids != null && !Array.isArray(lids)) {
            targets.add(String(lids._id || lids));
        }
    };

    if (Array.isArray(locationFilter.$or)) {
        for (const clause of locationFilter.$or) collect(clause);
        return [...targets];
    }
    if (Array.isArray(locationFilter.$and)) {
        for (const clause of locationFilter.$and) {
            if (clause?.$or) {
                for (const nested of clause.$or) collect(nested);
            } else {
                collect(clause);
            }
        }
        if (targets.size) return [...targets];
    }
    collect(locationFilter);
    return [...targets];
}

// Lazy: services/occupancy/rules has no dependencies, this keeps the import cheap.
function normalizeOccupancy(raw) {
    return require("../services/occupancy/rules").normalizeSettings(raw);
}

/**
 * opts.defaultCheckInMode: the gym default, so checkInMode is the mode the
 * branch really uses. checkInModeOverride is the branch's own pick (null =
 * follows the default).
 */
function serializeLocation(doc, opts = {}) {
    if (!doc) return null;
    const { normalizeMode, effectiveCheckInMode } = require("./checkInMode");
    const defaultCheckInMode = normalizeMode(opts?.defaultCheckInMode) || "QR";
    const checkInModeOverride = normalizeMode(doc.checkInMode);
    return {
        _id: doc._id,
        name: doc.name,
        locationId: doc.locationId,
        branch_location: doc.branch_location || "",
        openGymDropInPrice: doc.openGymDropInPrice == null ? null : Number(doc.openGymDropInPrice),
        checkInMode: effectiveCheckInMode(doc, defaultCheckInMode),
        checkInModeOverride,
        checkInModeSource: checkInModeOverride ? "BRANCH" : "DEFAULT",
        defaultCheckInMode,
        occupancy: normalizeOccupancy(doc.occupancy?.toObject ? doc.occupancy.toObject() : doc.occupancy),
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
    };
}

module.exports = {
    userHasAllLocations,
    resolveAllowedLocationIds,
    userCanAccessLocation,
    scopeLocationIdStrings,
    userVisibleInLocationScope,
    filterUsersByLocationScope,
    memberSaleLocationFilter,
    subscriptionInLocationScope,
    keepSubscriptionsInLocationScope,
    checkInLocationElemMatch,
    locationFilterIsActive,
    extractLocationIdsFromFilter,
    serializeLocation,
    toIdStrings,
};

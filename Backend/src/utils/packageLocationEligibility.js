const mongoose = require("mongoose");
const { scopeLocationIdStrings } = require("./locationScope");
const { coveringSubscriptionMatch } = require("./subscriptionUtils");

/**
 * Normalize location eligibility fields from a request body / package doc.
 */
function normalizeLocationEligibility(input = {}) {
    const locationScope = input.locationScope === "branches" ? "branches" : "all";
    const rawIds = Array.isArray(input.eligibleLocationIds) ? input.eligibleLocationIds : [];
    const eligibleLocationIds = rawIds
        .map((id) => String(id?._id || id || "").trim())
        .filter(Boolean);

    if (locationScope === "branches" && eligibleLocationIds.length === 0) {
        return { error: "Select at least one branch when location scope is branches" };
    }
    if (eligibleLocationIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
        return { error: "eligibleLocationIds must be valid location ids" };
    }

    return {
        locationScope,
        eligibleLocationIds: locationScope === "branches" ? eligibleLocationIds : [],
    };
}

/**
 * Whether a package (or a subscription's packageSnapshot) may be used at a branch.
 * Members and guests are never tied to a branch: the package alone decides where it works.
 * - locationScope "all" (or legacy missing field) → usable everywhere
 * - no branch given (single-branch tenant / no desk branch) → usable
 * - otherwise the branch must be one of eligibleLocationIds
 */
function packageUsableAtLocation(pkg, locationId) {
    if (!pkg) return false;
    if (pkg.locationScope !== "branches") return true;
    if (!locationId) return true;
    const target = String(locationId._id || locationId);
    return (pkg.eligibleLocationIds || []).some((id) => String(id?._id || id) === target);
}

/** Package terms a subscription was sold with (snapshot first, populated package second). */
function subscriptionPackageTermsForLocation(sub) {
    if (!sub) return null;
    if (sub.packageSnapshot) return sub.packageSnapshot;
    if (sub.package && typeof sub.package === "object" && !(sub.package instanceof mongoose.Types.ObjectId)) {
        return sub.package;
    }
    return null;
}

/** Subscription is usable at the branch (subscriptions without terms are treated as all-branch). */
function subscriptionUsableAtLocation(sub, locationId) {
    const terms = subscriptionPackageTermsForLocation(sub);
    if (!terms) return true;
    return packageUsableAtLocation(terms, locationId);
}

/**
 * Aggregation expression (inside a $filter over subscriptions as "$$sub") matching
 * subscriptions usable at the branch. null when no branch restriction applies.
 */
function subscriptionUsableAtLocationMongoCond(locationId) {
    if (!locationId) return null;
    const oid = new mongoose.Types.ObjectId(String(locationId._id || locationId));
    return {
        $or: [
            { $ne: [{ $ifNull: ["$$sub.packageSnapshot.locationScope", "all"] }, "branches"] },
            { $in: [oid, { $ifNull: ["$$sub.packageSnapshot.eligibleLocationIds", []] }] },
        ],
    };
}

function allOrBranchesContaining(ids) {
    return {
        $or: [
            { locationScope: { $in: ["all", null] } },
            { locationScope: { $exists: false } },
            { locationScope: "branches", eligibleLocationIds: { $in: ids } },
        ],
    };
}

/**
 * Mongo filter fragment for listing packages visible at the active branch scope.
 * - catalog=all → full catalog (promotion picker)
 * - unrestricted / all selection → full catalog
 * - single branch → all-scope OR eligible for that branch
 * - subset → all-scope OR intersects granted branch ids
 */
function packageListLocationFilter(req) {
    if (String(req.query?.catalog || "").toLowerCase() === "all") {
        return {};
    }

    const scope = req.locationScope;
    if (!scope || scope.mode === "unrestricted") {
        return {};
    }

    if (scope.mode === "one" && scope.locationId) {
        return allOrBranchesContaining([new mongoose.Types.ObjectId(String(scope.locationId))]);
    }

    if (scope.mode === "subset" && Array.isArray(scope.locationIds) && scope.locationIds.length) {
        return allOrBranchesContaining(
            scope.locationIds.map((id) => new mongoose.Types.ObjectId(String(id)))
        );
    }

    if (scope.mode === "none") {
        return {
            $or: [
                { locationScope: { $in: ["all", null] } },
                { locationScope: { $exists: false } },
            ],
        };
    }

    return {};
}

/**
 * Mongo filter fragment for members whose packages can be used at the active branch scope.
 * Current and upcoming packages decide. Without any, past packages decide, so expired
 * members stay listed. People with no package, or only refunded / cancelled ones
 * (guests), are listed at the branch they were first added at, or everywhere if unknown.
 * Ids are ObjectIds because aggregate $match does not cast.
 */
function memberPackageLocationFilter(scope) {
    const ids = scopeLocationIdStrings(scope);
    if (ids === null) return {};
    const branchIds = ids.map((id) => new mongoose.Types.ObjectId(id));
    const usableHere = {
        $or: [
            { "packageSnapshot.locationScope": { $ne: "branches" } },
            { "packageSnapshot.eligibleLocationIds": { $in: branchIds } },
        ],
    };
    const { startDate: _startDate, ...open } = coveringSubscriptionMatch();
    // A used-up ("completed") pack is still a real past package.
    const { endDate: _endDate, ...rest } = open;
    const notVoided = { ...rest, subscriptionStatus: { $ne: "cancelled" } };
    return {
        $or: [
            { subscriptions: { $not: { $elemMatch: notVoided } }, createdLocationId: { $in: [...branchIds, null] } },
            { subscriptions: { $elemMatch: { ...open, ...usableHere } } },
            { subscriptions: { $not: { $elemMatch: open }, $elemMatch: { ...notVoided, ...usableHere } } },
        ],
    };
}

module.exports = {
    memberPackageLocationFilter,
    normalizeLocationEligibility,
    packageUsableAtLocation,
    subscriptionUsableAtLocation,
    subscriptionUsableAtLocationMongoCond,
    packageListLocationFilter,
};

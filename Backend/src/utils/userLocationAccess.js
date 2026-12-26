const mongoose = require("mongoose");
const Location = require("../models/Location");
const { userHasAllLocations, toIdStrings } = require("./locationScope");
const { resolveMembership, upsertMembership } = require("./staffMembership");

/**
 * Check submitted branch ids. Ids already saved whose branch was since deleted
 * are dropped (the editor cannot show them, so nobody could untick them).
 * Never returns an empty list for a non-empty one: empty means "no restriction".
 * Returns { ids } or { error, status }.
 */
async function checkLocationIds(submitted, savedIds, label = "allowedLocationIds") {
    const ids = submitted.map((id) => String(id || "").trim()).filter(Boolean);
    if (ids.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
        return { error: `${label} must be valid location ids`, status: 400 };
    }
    if (!ids.length) return { ids };

    const found = await Location.find({ _id: { $in: ids } }).select("_id").lean();
    const existing = new Set(found.map((loc) => String(loc._id)));
    const saved = toIdStrings(savedIds);
    if (ids.some((id) => !existing.has(id) && !saved.includes(id))) {
        return { error: "One or more locations were not found", status: 400 };
    }
    const kept = ids.filter((id) => existing.has(id));
    if (!kept.length) {
        return { error: "The saved branches no longer exist. Select at least one current branch", status: 400 };
    }
    return { ids: kept };
}

/**
 * Apply branch viewing grants onto a User document (not saved).
 * Returns { allowedLocationIds, canAccessAllLocations } or { error, status }.
 *
 * When neither field is present in body, returns null (no change).
 *
 * @param {object} [options]
 * @param {boolean} [options.requireBranches] — when true, restricted mode needs ≥1 id
 */
async function applyLocationAccessToUser(actor, user, body = {}, options = {}) {
    if (body.allowedLocationIds === undefined && body.canAccessAllLocations === undefined) {
        return null;
    }

    if (!actor || !["Owner", "General Manager"].includes(actor.role)) {
        return { error: "Not authorized to set location access", status: 403 };
    }

    if (user.role === "Owner") {
        user.canAccessAllLocations = true;
        user.allowedLocationIds = [];
        return {
            allowedLocationIds: [],
            canAccessAllLocations: true,
        };
    }

    if (typeof body.canAccessAllLocations === "boolean") {
        user.canAccessAllLocations = body.canAccessAllLocations;
        if (body.canAccessAllLocations) {
            user.allowedLocationIds = [];
            if (typeof user.markModified === "function") {
                user.markModified("allowedLocationIds");
            }
            return {
                allowedLocationIds: [],
                canAccessAllLocations: true,
            };
        }
    }

    if (Array.isArray(body.allowedLocationIds)) {
        const checked = await checkLocationIds(body.allowedLocationIds, user.allowedLocationIds);
        if (checked.error) return checked;
        const { ids } = checked;

        if (
            options.requireBranches
            && ids.length === 0
            && body.canAccessAllLocations !== true
        ) {
            return {
                error: "Select at least one branch, or enable access to all locations",
                status: 400,
            };
        }

        user.allowedLocationIds = ids;
        if (body.canAccessAllLocations !== true) {
            user.canAccessAllLocations = false;
        }
    }

    if (typeof user.markModified === "function") {
        user.markModified("allowedLocationIds");
    }

    return {
        allowedLocationIds: toIdStrings(user.allowedLocationIds),
        canAccessAllLocations: userHasAllLocations(user),
    };
}

/**
 * Apply branch grants to a staff member for one gym (not saved). Sign-in reads
 * the gym's membership, so the grant is written there; the top-level fields
 * follow only when this is their home gym.
 */
async function applyLocationAccessInTenant(actor, user, tenantId, body, options) {
    const current = resolveMembership(user, tenantId) || user;
    const view = {
        role: current.role,
        allowedLocationIds: current.allowedLocationIds,
        canAccessAllLocations: current.canAccessAllLocations,
    };
    const grant = await applyLocationAccessToUser(actor, view, body, options);
    if (grant && !grant.error) upsertMembership(user, { ...view, tenantId });
    return grant;
}

/**
 * Defaults for a newly created staff user when the creator did not send location fields.
 * - General Manager → all locations
 * - Others → empty personal list (middleware resolves roleLocationAccess)
 */
function defaultLocationFieldsForRole(role) {
    if (role === "Owner" || role === "General Manager") {
        return { canAccessAllLocations: true, allowedLocationIds: [] };
    }
    return { canAccessAllLocations: false, allowedLocationIds: [] };
}

module.exports = {
    checkLocationIds,
    applyLocationAccessInTenant,
    applyLocationAccessToUser,
    defaultLocationFieldsForRole,
};

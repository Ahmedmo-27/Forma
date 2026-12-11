const mongoose = require("mongoose");
const Location = require("../models/Location");
const { userCanAccessLocation } = require("./locationScope");

/**
 * Branch a membership sale is recorded at (sales reports and branch-scoped finance
 * views only; it never ties the member to a branch).
 *
 * Order: the branch the client sent, then the navbar's single-branch scope. With
 * neither (the "All branches" view), a user who can reach exactly one branch gets
 * that branch, and a multi-branch user must pick one at sale time
 * (SALE_LOCATION_REQUIRED), so no new sale is left without a branch.
 *
 * @returns {Promise<{ locationId: import("mongoose").Types.ObjectId | null }
 *   | { error: string, code: string, status: number }>}
 */
async function resolveSaleLocation(req, explicitLocationId) {
    const raw = explicitLocationId || req.locationScope?.locationId || null;
    const isOwner = req.user?.role === "Owner";

    if (!raw) {
        const all = await Location.find({}).select("_id").lean();
        const usable = all.filter((loc) => isOwner || userCanAccessLocation(req.user, req.tenant, loc._id));
        if (usable.length === 1) return { locationId: usable[0]._id };
        const multiOn = Array.isArray(req.planFeatures) && req.planFeatures.includes("multi_branches");
        if (usable.length > 1 && multiOn) {
            return {
                error: "Select which branch this sale is for",
                code: "SALE_LOCATION_REQUIRED",
                status: 400,
            };
        }
        return { locationId: null };
    }

    if (!mongoose.Types.ObjectId.isValid(String(raw))) {
        return { error: "Invalid location id", code: "INVALID_LOCATION", status: 400 };
    }
    if (!isOwner && !userCanAccessLocation(req.user, req.tenant, raw)) {
        return { error: "You do not have access to this location", code: "LOCATION_FORBIDDEN", status: 403 };
    }
    const exists = await Location.findById(raw).select("_id").lean();
    if (!exists) return { error: "Location not found", code: "LOCATION_NOT_FOUND", status: 404 };
    return { locationId: exists._id };
}

module.exports = { resolveSaleLocation };

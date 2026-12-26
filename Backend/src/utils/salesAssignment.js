const User = require("../models/User");
const Member = require("../models/Member");
const { getTenantId } = require("../context/tenantContext");

/** Roles a member can be assigned to as their sales rep. A GM can hold members like a rep. */
const SALES_ASSIGNEE_ROLES = ["Sales", "Sales Manager", "General Manager"];

const recentSalesAssign = new Map();
const ASSIGN_INTERVAL_MS = 15_000;

/** Null, empty, or whitespace-only values count as unassigned. */
function isMissingAssignee(value) {
    if (value == null) return true;
    if (typeof value === "string" && !value.trim()) return true;
    return false;
}

/** Active General Managers, oldest first so the choice stays stable. */
async function generalManagers() {
    return User.find({
        role: "General Manager",
        memberships: { $not: { $elemMatch: { tenantId: getTenantId(), status: "disabled" } } },
    })
        .sort({ createdAt: 1, _id: 1 })
        .select("_id name email role allowedLocationIds canAccessAllLocations")
        .lean();
}

/** Branches a GM is limited to; empty when they run the whole gym. */
function ownBranchIds(gm) {
    return gm.canAccessAllLocations ? [] : (gm.allowedLocationIds || []).map(String);
}

/**
 * Rep for anyone without one: the branch's own GM, else the gym's GM.
 * A gym with no GM falls back to its oldest Sales Manager.
 */
async function defaultSalesRep(locationId = null, gms = null) {
    const managers = gms || await generalManagers();
    return (locationId && managers.find((gm) => ownBranchIds(gm).includes(String(locationId))))
        || managers.find((gm) => !ownBranchIds(gm).length)
        || managers[0]
        || User.findOne({ role: "Sales Manager" })
            .sort({ createdAt: 1, _id: 1 })
            .select("_id name email role");
}

/** GMs to choose from when nobody was picked and the gym has several; empty when there is nothing to ask. */
async function gmChoices(assignedSales) {
    if (!isMissingAssignee(assignedSales)) return [];
    const gms = await generalManagers();
    return gms.length > 1 ? gms.map(({ _id, name }) => ({ _id, name })) : [];
}

async function resolveSalesAssignee(assignedSales, locationId = null) {
    if (!isMissingAssignee(assignedSales)) return assignedSales;
    const rep = await defaultSalesRep(locationId);
    return rep?._id || null;
}

/** Members with no sales rep belong to the default rep (see defaultSalesRep). */
async function assignOpenMembersToDefaultRep(options = {}) {
    const isDryRun = Boolean(options.dryRun || options.isDryRun);
    let manager = null;
    let gms = [];
    if (options.managerId) {
        manager = await User.findById(options.managerId).select("_id name email role");
    } else if (options.managerEmail) {
        manager = await User.findOne({ email: options.managerEmail.toLowerCase().trim() }).select("_id name email role");
    } else {
        gms = await generalManagers();
        manager = await defaultSalesRep(null, gms);
    }

    // ObjectId refs should be null when open; also catch legacy empty/whitespace strings.
    const unassignedFilter = {
        $or: [
            { assignedSales: null },
            { assignedSales: { $exists: false } },
            { assignedSales: { $type: "string" } },
        ],
    };

    const unassignedCount = await Member.countDocuments(unassignedFilter);

    if (!manager) {
        return {
            managerId: null,
            manager: null,
            unassignedCount,
            updated: 0,
            reason: "NO_SALES_MANAGER",
        };
    }

    if (isDryRun || unassignedCount === 0) {
        return {
            managerId: manager._id,
            manager,
            unassignedCount,
            updated: isDryRun ? unassignedCount : 0,
            isDryRun,
        };
    }

    let updated = 0;
    // Branch GMs take the people first added at their branch; everyone left goes to the gym's default.
    for (const gm of gms) {
        const branchIds = ownBranchIds(gm);
        if (!branchIds.length) continue;
        const own = await Member.updateMany(
            { ...unassignedFilter, createdLocationId: { $in: branchIds } },
            { $set: { assignedSales: gm._id } }
        );
        updated += own.modifiedCount || 0;
    }
    const result = await Member.updateMany(unassignedFilter, {
        $set: { assignedSales: manager._id },
    });
    updated += result.modifiedCount || 0;

    return {
        managerId: manager._id,
        manager,
        unassignedCount,
        updated,
        isDryRun: false,
    };
}

/**
 * Backfill members who still have no sales rep. A rep set at creation or by
 * transfer is left alone. Member lists are cached, so this runs on cache misses.
 */
async function ensureSalesRepAssignments() {
    const tenantId = getTenantId() || "global";
    const now = Date.now();
    if (now - (recentSalesAssign.get(tenantId) || 0) < ASSIGN_INTERVAL_MS) {
        return { skipped: true, updated: 0 };
    }
    recentSalesAssign.set(tenantId, now);
    try {
        const result = await assignOpenMembersToDefaultRep();
        if (result.updated > 0 && getTenantId()) {
            const { invalidateTenantCache } = require("./cacheInvalidator");
            invalidateTenantCache(getTenantId(), "members");
        }
        return result;
    } catch (error) {
        recentSalesAssign.delete(tenantId);
        return { updated: 0, error: error.message };
    }
}

module.exports = {
    SALES_ASSIGNEE_ROLES,
    defaultSalesRep,
    gmChoices,
    resolveSalesAssignee,
    assignOpenMembersToDefaultRep,
    ensureSalesRepAssignments,
};

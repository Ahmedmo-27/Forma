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

/**
 * Oldest sales manager in the gym is the primary assignee.
 * When several exist, createdAt then _id keeps the choice stable.
 */
async function primarySalesManager() {
    return User.findOne({ role: "Sales Manager" })
        .sort({ createdAt: 1, _id: 1 })
        .select("_id name email role");
}

async function resolveSalesAssignee(assignedSales) {
    if (!isMissingAssignee(assignedSales)) return assignedSales;
    const manager = await primarySalesManager();
    return manager?._id || null;
}

/** Members with no sales rep belong to the primary sales manager. */
async function assignOpenMembersToSalesManager(options = {}) {
    const isDryRun = Boolean(options.dryRun || options.isDryRun);
    let manager = null;
    if (options.managerId) {
        manager = await User.findById(options.managerId).select("_id name email role");
    } else if (options.managerEmail) {
        manager = await User.findOne({ email: options.managerEmail.toLowerCase().trim() }).select("_id name email role");
    } else {
        manager = await primarySalesManager();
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

    const result = await Member.updateMany(unassignedFilter, {
        $set: { assignedSales: manager._id },
    });

    return {
        managerId: manager._id,
        manager,
        unassignedCount,
        updated: result.modifiedCount || 0,
        isDryRun: false,
    };
}

/**
 * Backfill members who still have no sales rep. A rep set at creation or by
 * transfer is left alone. Member lists are cached, so this runs on cache misses.
 */
async function ensureSalesManagerAssignments() {
    const tenantId = getTenantId() || "global";
    const now = Date.now();
    if (now - (recentSalesAssign.get(tenantId) || 0) < ASSIGN_INTERVAL_MS) {
        return { skipped: true, updated: 0 };
    }
    recentSalesAssign.set(tenantId, now);
    try {
        const result = await assignOpenMembersToSalesManager();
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
    primarySalesManager,
    resolveSalesAssignee,
    assignOpenMembersToSalesManager,
    ensureSalesManagerAssignments,
};

/**
 * Sales target attribution: which Sales / Sales Manager gets credit for money
 * collected on contracts (member subscriptions) and drop-ins.
 *
 * Contracts — credit goes to, in order:
 *   1) sub.salesManager  (the member's assigned rep, stamped when the contract is
 *      created, see models/Member.js; or the sales person set by editing it)
 *   2) member.assignedSales (older desk / direct assignments left salesManager null)
 *   3) sub.createdBy as a last resort
 *
 * Drop-ins — credit goes to, in order:
 *   1) dropIn.soldBy (stamped at creation, see resolveDropInSeller)
 *   2) the creator, when the creator is Sales / Sales Manager (a GM too, for
 *      drop-ins recorded since GMs could hold members; legacy rows keep the old rule)
 *   3) the linked member's / guest's assignedSales
 * A walk-in with no member/guest record recorded by the desk earns no target credit.
 */
const { monthKey, subscriptionSalePrice } = require("./revenueUtils");

const SELLER_ROLES = ["Sales", "Sales Manager"];
// Everyone who can hold members, so can be credited: a GM too.
const { SALES_ASSIGNEE_ROLES: CREDITED_SELLER_ROLES, resolveSalesAssignee } = require("./salesAssignment");
const STATUS_STAT_KEYS = { active: "active", frozen: "frozen", expired: "expired", guest: "guests" };

function refId(value) {
    if (value == null) return null;
    if (typeof value === "object") return String(value._id || value.id || value);
    return String(value);
}

function subscriptionSellerId(sub, member) {
    return refId(sub?.salesManager) || refId(member?.assignedSales) || refId(sub?.createdBy) || null;
}

/**
 * Who is credited for a drop-in being recorded now: the person's assigned rep, never
 * whoever records it. Without one, the default rep (the GM).
 * Pass a new guest after creating it, so the rep they were given is credited.
 */
async function resolveDropInSeller(member, locationId = null, findDefaultSeller = resolveSalesAssignee) {
    return refId(member?.assignedSales) || refId(await findDefaultSeller(null, locationId));
}

/**
 * Seller for a stored drop-in. Expects createdBy populated with `role` and
 * memberId populated with `assignedSales` for legacy rows without soldBy.
 */
function dropInSellerId(dropIn) {
    if (!dropIn) return null;
    if (dropIn.soldBy) return refId(dropIn.soldBy);
    const creator = dropIn.createdBy;
    if (creator && typeof creator === "object" && SELLER_ROLES.includes(creator.role)) {
        return refId(creator);
    }
    const member = dropIn.memberId;
    if (member && typeof member === "object") return refId(member.assignedSales);
    return null;
}

function dropInAmount(dropIn) {
    return Math.max(0, Number(dropIn?.amount) || 0);
}

/** Load drop-ins in [from, to] with just enough populated to attribute them. */
async function loadAttributableDropIns({ from, to, locationFilter = {}, sellerId = null } = {}) {
    const DropIn = require("../models/DropIn");
    const filter = { ...locationFilter };
    // Rows stamped for someone else can be skipped; legacy rows (no soldBy) are resolved in memory.
    if (sellerId) filter.soldBy = { $in: [sellerId, null] };
    if (from || to) {
        filter.createdAt = {};
        if (from) filter.createdAt.$gte = from;
        if (to) filter.createdAt.$lte = to;
    }
    return DropIn.find(filter)
        .select("amount createdAt soldBy createdBy memberId kind")
        .populate("createdBy", "role")
        .populate("memberId", "assignedSales")
        .lean();
}

/**
 * Per-rep stats: book counts follow assignedSales; revenue follows who sold it.
 * monthlyRevenue = contractRevenue + dropInRevenue for the current month.
 */
function buildRepStats(members, repId, now = new Date(), dropIns = []) {
    const stats = {
        total: 0, active: 0, frozen: 0, expired: 0, guests: 0,
        monthlyRevenue: 0, contractRevenue: 0, dropInRevenue: 0, dropInCount: 0,
    };
    const repKey = String(repId);
    const currentMonthKey = monthKey(now);

    for (const member of members || []) {
        if (refId(member.assignedSales) === repKey) {
            stats.total += 1;
            const statKey = STATUS_STAT_KEYS[member.status];
            if (statKey) stats[statKey] += 1;
        }
        for (const sub of member.subscriptions || []) {
            if (subscriptionSellerId(sub, member) !== repKey) continue;
            const price = subscriptionSalePrice(sub);
            if (!price) continue;
            if (monthKey(sub.startDate || sub.createdAt) === currentMonthKey) {
                stats.contractRevenue += price;
            }
        }
    }

    for (const dropIn of dropIns || []) {
        if (dropInSellerId(dropIn) !== repKey) continue;
        if (monthKey(dropIn.createdAt) !== currentMonthKey) continue;
        const amount = dropInAmount(dropIn);
        if (!amount) continue;
        stats.dropInRevenue += amount;
        stats.dropInCount += 1;
    }

    stats.monthlyRevenue = stats.contractRevenue + stats.dropInRevenue;
    return stats;
}

/** Current-month revenue (contracts + drop-ins) credited to any of sellerIds. */
function buildTeamRevenue(members, sellerIds, now = new Date(), dropIns = []) {
    const idSet = new Set((sellerIds || []).map((id) => String(id)));
    const result = { monthlyRevenue: 0, contractRevenue: 0, dropInRevenue: 0, dropInCount: 0 };
    if (!idSet.size) return result;
    const currentMonthKey = monthKey(now);

    for (const member of members || []) {
        for (const sub of member.subscriptions || []) {
            const seller = subscriptionSellerId(sub, member);
            if (!seller || !idSet.has(seller)) continue;
            const price = subscriptionSalePrice(sub);
            if (!price) continue;
            if (monthKey(sub.startDate || sub.createdAt) === currentMonthKey) {
                result.contractRevenue += price;
            }
        }
    }

    for (const dropIn of dropIns || []) {
        const seller = dropInSellerId(dropIn);
        if (!seller || !idSet.has(seller)) continue;
        if (monthKey(dropIn.createdAt) !== currentMonthKey) continue;
        const amount = dropInAmount(dropIn);
        if (!amount) continue;
        result.dropInRevenue += amount;
        result.dropInCount += 1;
    }

    result.monthlyRevenue = result.contractRevenue + result.dropInRevenue;
    return result;
}

/**
 * Sales credited to any of sellerIds between two instants (inclusive), for payroll.
 * Same credit rules as buildTeamRevenue; also counts the contracts behind the money.
 * Upgrades, transfers, and contracts that brought no money are not counted.
 */
function creditedInRange(members, sellerIds, { start, end }, dropIns = []) {
    const idSet = new Set((sellerIds || []).map(String));
    const inRange = (date) => {
        const t = new Date(date).getTime();
        return t >= start.getTime() && t <= end.getTime();
    };
    const result = { netSales: 0, newContracts: 0, renewals: 0 };

    for (const member of members || []) {
        for (const sub of member.subscriptions || []) {
            if (!inRange(sub.startDate || sub.createdAt)) continue;
            if (!idSet.has(subscriptionSellerId(sub, member))) continue;
            const price = subscriptionSalePrice(sub);
            if (!price) continue;
            result.netSales += price;
            if (sub.refunded || sub.cancelled || sub.isUpgrade || sub.transferredFrom) continue;
            if (sub.isRenewal) result.renewals += 1;
            else result.newContracts += 1;
        }
    }
    for (const dropIn of dropIns || []) {
        if (inRange(dropIn.createdAt) && idSet.has(dropInSellerId(dropIn))) result.netSales += dropInAmount(dropIn);
    }
    return result;
}

module.exports = {
    creditedInRange,
    resolveDropInSeller,
    SELLER_ROLES,
    CREDITED_SELLER_ROLES,
    refId,
    subscriptionSellerId,
    dropInSellerId,
    dropInAmount,
    loadAttributableDropIns,
    buildRepStats,
    buildTeamRevenue,
};

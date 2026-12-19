/**
 * Drop-ins as Contracts-page rows.
 *
 * Each paid drop-in is shown next to package contracts. The row's sales
 * person comes from dropInSellerId — the same rule the sales targets use —
 * so the rep named on the contract is exactly the rep credited for it.
 */
const mongoose = require("mongoose");
const DropIn = require("../models/DropIn");
const { dropInSellerId, refId } = require("./salesCredit");
const { zonedMidnightUtc, addLocalDays, CAIRO_ZONE } = require("./revenueUtils");
const { locationFilterIsActive, extractLocationIdsFromFilter } = require("./locationScope");

const USER_FIELDS = "name email role";

function createdAtRange(dateFrom, dateTo, timeZone = CAIRO_ZONE) {
    const range = {};
    if (dateFrom) range.$gte = zonedMidnightUtc(dateFrom, timeZone);
    if (dateTo) range.$lt = zonedMidnightUtc(addLocalDays(dateTo, 1), timeZone);
    return Object.keys(range).length ? range : null;
}

function userSummary(user) {
    if (!user || typeof user !== "object" || !user._id) return null;
    return { _id: user._id, name: user.name, email: user.email, role: user.role };
}

/** The populated user credited for this drop-in (null when nobody is). */
function sellerUser(dropIn) {
    const sellerId = dropInSellerId(dropIn);
    if (!sellerId) return null;
    const candidates = [dropIn.soldBy, dropIn.createdBy, dropIn.memberId?.assignedSales];
    const match = candidates.find((u) => u && typeof u === "object" && refId(u) === sellerId);
    return userSummary(match) || { _id: sellerId, name: null };
}

function dropInLabel(dropIn) {
    if (dropIn.kind === "session") {
        const sessionName = dropIn.sessionId?.name || "Session";
        return `Class drop-in · ${sessionName}`;
    }
    return "Gym drop-in · Open gym";
}

function toContractRow(dropIn) {
    const member = dropIn.memberId && typeof dropIn.memberId === "object" ? dropIn.memberId : null;
    const amount = Math.max(0, Number(dropIn.amount) || 0);
    const slotStart = dropIn.slotId?.startAt || null;
    return {
        _id: dropIn._id,
        type: "drop_in",
        subscriptionId: null,
        member: member
            ? {
                _id: member._id,
                name: member.name,
                systemId: member.systemId,
                memberId: member.memberId,
                status: member.status,
            }
            : { _id: null, name: dropIn.memberName || dropIn.guestName || "Guest" },
        package: { name: dropInLabel(dropIn) },
        packageSnapshot: null,
        startDate: slotStart || dropIn.createdAt,
        endDate: slotStart || dropIn.createdAt,
        pricePaid: amount,
        refundAmount: 0,
        refunded: false,
        cancelled: false,
        cancelReason: null,
        reviewStatus: null,
        reviewedBy: null,
        reviewedAt: null,
        reviewReason: null,
        netPaid: amount,
        discountPercent: 0,
        isRenewal: false,
        hasException: false,
        createdAt: dropIn.createdAt,
        approvedBy: userSummary(dropIn.createdBy),
        salesManager: sellerUser(dropIn),
        source: "drop_in",
        paymentPlan: null,
        paymentMethod: dropIn.paymentMethod || null,
        sharedGroupId: null,
        shareRole: null,
        isShared: false,
        sharedMemberCount: null,
        sharedMembers: [],
        signed: false,
        signedAt: null,
        signerName: null,
        dropIn: {
            kind: dropIn.kind,
            sessionName: dropIn.sessionId?.name || null,
            locationName: dropIn.locationId?.name || null,
            slotStartAt: slotStart,
            listPrice: dropIn.listPrice,
            note: dropIn.note || "",
        },
    };
}

/**
 * Drop-ins in the date range as contract rows, newest first.
 * salesUserId (Sales role) limits rows to drop-ins that rep is credited for
 * or recorded themselves, mirroring isSalesOwnContract for packages.
 */
/** Mongo filter limiting drop-ins to the branches in scope (a drop-in belongs to the branch it happened at). */
function dropInLocationFilter(locationFilter = {}) {
    if (!locationFilterIsActive(locationFilter)) return {};
    return {
        locationId: { $in: extractLocationIdsFromFilter(locationFilter).map((id) => new mongoose.Types.ObjectId(id)) },
    };
}

/** "gym" → open-gym drop-ins only, "class" → session drop-ins only, anything else → both. */
function dropInKindFilter(kind) {
    if (kind === "gym") return { kind: "open_gym" };
    if (kind === "class") return { kind: "session" };
    return {};
}

/**
 * Contracts-page `type` query: "subscription" | "drop_in" (both kinds) |
 * "drop_in_gym" (open gym) | "drop_in_class" (class sessions); anything else = everything.
 */
function parseContractTypeFilter(type) {
    switch (type) {
        case "subscription": return { includeSubscriptions: true, includeDropIns: false, dropInKind: null };
        case "drop_in": return { includeSubscriptions: false, includeDropIns: true, dropInKind: null };
        case "drop_in_gym": return { includeSubscriptions: false, includeDropIns: true, dropInKind: "gym" };
        case "drop_in_class": return { includeSubscriptions: false, includeDropIns: true, dropInKind: "class" };
        default: return { includeSubscriptions: true, includeDropIns: true, dropInKind: null };
    }
}

/** Count + revenue of drop-in contract rows, split into open gym and classes. */
function summarizeDropInRows(rows = []) {
    const summary = { count: 0, revenue: 0, gymCount: 0, gymRevenue: 0, classCount: 0, classRevenue: 0 };
    for (const row of rows) {
        const amount = Number(row.netPaid) || 0;
        summary.count += 1;
        summary.revenue += amount;
        if (row.dropIn?.kind === "session") {
            summary.classCount += 1;
            summary.classRevenue += amount;
        } else {
            summary.gymCount += 1;
            summary.gymRevenue += amount;
        }
    }
    return summary;
}

async function loadDropInContracts({
    dateFrom, dateTo, timeZone = CAIRO_ZONE, locationFilter = {}, salesUserId = null, kind = null,
} = {}) {
    const filter = { ...dropInLocationFilter(locationFilter), ...dropInKindFilter(kind) };
    const range = createdAtRange(dateFrom, dateTo, timeZone);
    if (range) filter.createdAt = range;

    const dropIns = await DropIn.find(filter)
        .populate("soldBy", USER_FIELDS)
        .populate("createdBy", USER_FIELDS)
        .populate({
            path: "memberId",
            select: "name systemId memberId status assignedSales",
            populate: { path: "assignedSales", select: USER_FIELDS },
        })
        .populate("sessionId", "name")
        .populate("locationId", "name")
        .populate("slotId", "startAt")
        .sort({ createdAt: -1 })
        .lean();

    const rows = [];
    for (const dropIn of dropIns) {
        if (salesUserId) {
            const own = dropInSellerId(dropIn) === salesUserId || refId(dropIn.createdBy) === salesUserId;
            if (!own) continue;
        }
        rows.push(toContractRow(dropIn));
    }
    return rows;
}

module.exports = {
    createdAtRange,
    loadDropInContracts,
    toContractRow,
    dropInLabel,
    dropInLocationFilter,
    dropInKindFilter,
    parseContractTypeFilter,
    summarizeDropInRows,
};

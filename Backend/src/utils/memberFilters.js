const mongoose = require("mongoose");
const { escapeRegex } = require("./username");
const { cairoDayBounds } = require("./revenueUtils");
const { normalizePhone, phoneCandidates } = require("./identityUniqueness");
const { memberPackageLocationFilter } = require("./packageLocationEligibility");

function numericId(value) {
    const raw = String(value ?? "").trim().replace(/^[sS]/, "");
    if (!/^\d+$/.test(raw)) return null;
    return Number(raw);
}

/** Aggregate $match does not cast string ids — convert known ObjectId fields. */
function castObjectId(value) {
    if (value == null || value === "") return null;
    if (value instanceof mongoose.Types.ObjectId) return value;
    if (typeof value === "object" && value._id) return castObjectId(value._id);
    const raw = String(value);
    if (!mongoose.Types.ObjectId.isValid(raw)) return null;
    return new mongoose.Types.ObjectId(raw);
}

function castObjectIdInFilter(filter = {}) {
    const next = { ...filter };
    if (next.assignedSales) {
        const cast = castObjectId(next.assignedSales);
        if (cast) next.assignedSales = cast;
    }
    if (next.current_couch) {
        const cast = castObjectId(next.current_couch);
        if (cast) next.current_couch = cast;
    }
    if (next.locationId && !(next.locationId instanceof mongoose.Types.ObjectId) && !next.locationId.$in && !next.locationId.$ne) {
        const cast = castObjectId(next.locationId);
        if (cast) next.locationId = cast;
    }
    if (next.packageId) {
        const cast = castObjectId(next.packageId);
        if (cast) next.packageId = cast;
    }
    return next;
}

/** Digits / + / spaces / dashes — not a name query. */
function isPhoneLikeQuery(q) {
    const trimmed = String(q || "").trim();
    if (!trimmed) return false;
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length < 3) return false;
    return /^[\d\s+\-()./]+$/.test(trimmed);
}

/**
 * Local / +20 / spaced forms of the same Egyptian (or intl) number so
 * "+20 122 900 4551" still hits phones stored as "01229004551".
 */
function phoneSearchVariants(q) {
    const variants = new Set();
    const digits = String(q || "").replace(/\D/g, "");
    if (digits.length >= 3) variants.add(digits);

    for (const candidate of phoneCandidates(q)) {
        const d = String(candidate).replace(/\D/g, "");
        if (d.length >= 3) variants.add(d);
    }

    return [...variants];
}

function pushAnd(filter, clause) {
    if (!filter.$and) filter.$and = [];
    filter.$and.push(clause);
}

function stashUserlogConstraints(filter) {
    if (filter.userlog) {
        pushAnd(filter, { userlog: filter.userlog });
        delete filter.userlog;
    }
    if (filter["userlog.type"]) {
        pushAnd(filter, { "userlog.type": filter["userlog.type"] });
        delete filter["userlog.type"];
    }
}

function setUserlogElemMatch(filter, elemMatch) {
    stashUserlogConstraints(filter);
    filter.userlog = { $elemMatch: elemMatch };
}

function setCreatedAtRange(filter, range) {
    if (filter.createdAt) {
        pushAnd(filter, { createdAt: filter.createdAt });
        delete filter.createdAt;
    }
    filter.createdAt = range;
}

function stashSubscriptionPeriodKeys(filter) {
    if (filter.subscriptions) {
        pushAnd(filter, { subscriptions: filter.subscriptions });
        delete filter.subscriptions;
    }
    if (filter["subscriptions.endDate"]) {
        pushAnd(filter, { "subscriptions.endDate": filter["subscriptions.endDate"] });
        delete filter["subscriptions.endDate"];
    }
    if (filter["subscriptions.startDate"]) {
        pushAnd(filter, { "subscriptions.startDate": filter["subscriptions.startDate"] });
        delete filter["subscriptions.startDate"];
    }
    if (filter["subscriptions.package"]) {
        pushAnd(filter, { "subscriptions.package": filter["subscriptions.package"] });
        delete filter["subscriptions.package"];
    }
}

/**
 * Cairo calendar-day bounds for YYYY-MM-DD inputs.
 * Both ends use the same timezone so multi-day report filters do not drop
 * people near midnight.
 */
function buildDateRange(dateFrom, dateTo) {
    if (!dateFrom && !dateTo) return null;
    if (dateFrom && dateTo) {
        const { start, end } = cairoDayBounds(dateFrom, dateTo);
        return { $gte: start, $lte: end };
    }
    if (dateFrom) {
        const { start } = cairoDayBounds(dateFrom, dateFrom);
        return { $gte: start };
    }
    const { end } = cairoDayBounds(dateTo, dateTo);
    return { $lte: end };
}

function lastSubPath(field) {
    return { $arrayElemAt: [`$subscriptions.${field}`, -1] };
}

/**
 * Match package / start / end / activity on the SAME subscription element.
 *
 * Separate dotted paths (subscriptions.package + subscriptions.endDate) match
 * ANY array elements independently — false positives across renewals.
 * Last-element-only $expr false-negatives concurrent activity packages
 * (gym + crossfit) when the matching row is not the final array entry.
 * $elemMatch keeps AND semantics on one row and still finds that row anywhere
 * in the array.
 */
function pushSubscriptionConstraints(filter, {
    packageId,
    startDateRange,
    endDateRange,
    activityType,
    openOnly = false,
} = {}) {
    const elem = {};
    if (openOnly) {
        // Refunded / cancelled packages never made the member active.
        elem.refunded = { $ne: true };
        elem.cancelled = { $ne: true };
        elem.subscriptionStatus = { $ne: "cancelled" };
        elem.refundAmount = { $not: { $gt: 0 } };
    }

    if (packageId) {
        elem.package = packageId;
    }
    if (startDateRange) {
        elem.startDate = { ...startDateRange };
    }
    if (endDateRange) {
        elem.endDate = { ...endDateRange };
    }
    if (activityType) {
        // Backend defaults missing snapshot activityType to "gym".
        if (activityType === "gym") {
            elem.$or = [
                { "packageSnapshot.activityType": "gym" },
                // null also matches a missing field; a snapshot saved with activityType null is gym too
                { "packageSnapshot.activityType": null },
                { packageSnapshot: null },
                { packageSnapshot: { $exists: false } },
            ];
        } else {
            elem["packageSnapshot.activityType"] = activityType;
        }
    }

    if (!Object.keys(elem).length) return;

    pushAnd(filter, { "subscriptions.0": { $exists: true } });
    pushAnd(filter, { subscriptions: { $elemMatch: elem } });
}

function parseExpiryWindowDays(value) {
    if (value === undefined || value === null || value === "") return null;
    const days = parseInt(value, 10);
    if (!Number.isFinite(days) || days < 1) return null;
    return Math.min(days, 90);
}

function buildMemberListFilter({
    status,
    search,
    searchField,
    assignedSales,
    subscribedToday,
    transferred,
    recent,
    expiringSoon,
    expiringWithinDays,
    currentCouch,
    dateFrom,
    dateTo,
    dateField,
    packageId,
    gender,
    transferType,
    source,
    activityType,
    categories,
    statusInPeriod,
    locationScope,
}) {
    const filter = {};

    // Members belong to the gym, not to a branch: their packages decide which branches list them.
    const branchFilter = memberPackageLocationFilter(locationScope);
    if (branchFilter.$or) pushAnd(filter, branchFilter);

    // Reports: "active" / "expired" mean the member's state during dateFrom–dateTo,
    // read from their packages, not today's stored status.
    const periodStatus = (statusInPeriod === true || statusInPeriod === "true")
        && (status === "active" || status === "expired")
        && (dateFrom || dateTo)
        ? status
        : null;

    if (periodStatus) {
        filter.isBlocked = { $ne: true };
    } else if (status === "blocked") {
        filter.isBlocked = true;
    } else if (status && status !== "all" && status !== "All") {
        filter.status = status;
        filter.isBlocked = { $ne: true };
    }

    if (assignedSales && assignedSales !== "null" && assignedSales !== "undefined") {
        // Cast so find() and aggregate $match both hit ObjectId refs.
        filter.assignedSales = castObjectId(assignedSales) || assignedSales;
    }

    if (currentCouch && currentCouch !== "null" && currentCouch !== "undefined") {
        filter.current_couch = castObjectId(currentCouch) || currentCouch;
    }

    if (gender && gender !== "all" && gender !== "All") {
        filter.gender = gender;
    }

    if (source && source !== "all" && source !== "All") {
        filter.source = source;
    }

    // Members report "Categories" (same rules the report page used client-side).
    if (categories === "PT") {
        filter.PT_sessions = { $gt: 0 };
    } else if (categories === "Primary Membership") {
        pushAnd(filter, { subscriptions: { $elemMatch: { package: { $ne: null } } } });
    }

    const periodRange = buildDateRange(dateFrom, dateTo);
    const normalizedDateField = dateField === "joined" ? "createdAt" : dateField;
    const hasPackage = Boolean(packageId && packageId !== "all" && packageId !== "All");

    // Transfer history constraints (merged with transfer-date period when both are set)
    let userlogElem = null;
    if (transferType === "transferred" || transferred === "true" || transferred === true) {
        userlogElem = { type: "assign" };
    } else if (transferType === "bulk") {
        userlogElem = { type: "assign", text: /bulk/i };
    } else if (transferType === "coach") {
        userlogElem = { type: "assign", text: /coach|couch/i };
    } else if (transferType === "sales") {
        userlogElem = { type: "assign", text: /sales|salesman|sales rep/i };
    } else if (transferType === "never") {
        filter["userlog.type"] = { $ne: "assign" };
    }

    if (periodRange && normalizedDateField === "transferDate") {
        userlogElem = {
            ...(userlogElem || {}),
            type: "assign",
            createdAt: periodRange,
        };
    }

    if (userlogElem) {
        setUserlogElemMatch(filter, userlogElem);
    }

    let startDateRange = null;
    let endDateRange = null;
    if (periodStatus) {
        // Active: a package overlapping the period. Expired: a package ending in the period.
        if (periodStatus === "active") {
            if (periodRange.$lte) startDateRange = { $lte: periodRange.$lte };
            if (periodRange.$gte) endDateRange = { $gte: periodRange.$gte };
        } else {
            endDateRange = periodRange;
            // ...and nothing covering them when the period closes (open-ended: today).
            const asOf = periodRange.$lte || new Date();
            pushAnd(filter, {
                subscriptions: {
                    $not: {
                        $elemMatch: {
                            startDate: { $lte: asOf },
                            endDate: { $gt: asOf },
                            refunded: { $ne: true },
                            cancelled: { $ne: true },
                            subscriptionStatus: { $nin: ["cancelled", "completed"] },
                            refundAmount: { $not: { $gt: 0 } },
                        },
                    },
                },
            });
        }
    } else if (periodRange && normalizedDateField !== "transferDate") {
        if (normalizedDateField === "createdAt") {
            setCreatedAtRange(filter, periodRange);
        } else if (normalizedDateField === "startDate") {
            startDateRange = periodRange;
        } else {
            // default / endDate — any subscription ending in range (same row as package/type)
            endDateRange = periodRange;
        }
    }

    const normalizedActivityType = activityType
        && activityType !== "all"
        && activityType !== "All"
        ? String(activityType).toLowerCase()
        : null;

    if (hasPackage || startDateRange || endDateRange || normalizedActivityType) {
        stashSubscriptionPeriodKeys(filter);
        pushSubscriptionConstraints(filter, {
            packageId: hasPackage ? packageId : null,
            startDateRange,
            endDateRange,
            activityType: normalizedActivityType,
            openOnly: Boolean(periodStatus),
        });
    }

    if (recent === "true" || recent === true) {
        const since = new Date();
        since.setDate(since.getDate() - 30);
        setCreatedAtRange(filter, { $gte: since });
    }

    if (subscribedToday === "true") {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setDate(end.getDate() + 1);
        filter["subscriptions.createdAt"] = { $gte: start, $lt: end };
    }

    // expiringSoon keeps its 7-day window; expiringWithinDays sets any window (1–90).
    const expiryWindowDays = parseExpiryWindowDays(expiringWithinDays)
        ?? ((expiringSoon === "true" || expiringSoon === true) ? 7 : null);
    if (expiryWindowDays) {
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const windowEnd = new Date(startOfToday);
        windowEnd.setDate(windowEnd.getDate() + expiryWindowDays);
        windowEnd.setHours(23, 59, 59, 999);
        if (!filter.status) filter.status = "active";
        stashSubscriptionPeriodKeys(filter);
        // Last open subscription ending within the window (same row the UI shows)
        pushAnd(filter, { "subscriptions.0": { $exists: true } });
        pushAnd(filter, {
            $expr: {
                $and: [
                    { $gte: [lastSubPath("endDate"), startOfToday] },
                    { $lte: [lastSubPath("endDate"), windowEnd] },
                    { $ne: [{ $ifNull: [lastSubPath("refunded"), false] }, true] },
                    { $ne: [{ $ifNull: [lastSubPath("cancelled"), false] }, true] },
                ],
            },
        });
    }

    if (search?.trim()) {
        const q = search.trim();
        const safe = escapeRegex(q);
        // searchField "phone" / "id" (top-bar search boxes) match only that field,
        // so typing a phone number in the ID box doesn't bring the member up.
        const byPhone = searchField !== "id";
        const byId = searchField !== "phone";
        const or = [];
        if (!searchField) or.push({ name: { $regex: safe, $options: "i" } });
        if (byPhone) or.push({ phones: { $regex: safe, $options: "i" } });

        // Expand +20 / spaced / local variants so the phone search bar matches
        // whatever format was stored on the member.
        if (byPhone && isPhoneLikeQuery(q)) {
            const variants = phoneSearchVariants(q);
            const alt = variants
                .map((v) => escapeRegex(v))
                .filter((v) => v && v !== safe);
            if (alt.length) {
                const pattern = alt.join("|");
                or.push({ phones: { $regex: pattern, $options: "i" } });
                or.push({ phoneKey: { $regex: pattern } });
            }
            const canonical = normalizePhone(q);
            if (canonical) {
                or.push({ phoneKey: canonical });
            }
        }

        const mMatch = /^m(\d+)$/i.exec(q);
        if (!byId) {
            // phone-only search: no ID clauses
        } else if (mMatch) {
            or.push({ memberId: Number(mMatch[1]) });
        } else {
            const num = numericId(q);
            if (num != null) {
                or.push({ systemId: num }, { memberId: num });
            }
        }
        if (!or.length) or.push({ _id: null }); // e.g. letters in the ID box: match nothing
        // Never replace an existing $and — that dropped transfer/date/package clauses
        // when search was combined with other filters.
        if (filter.$or) {
            pushAnd(filter, { $or: filter.$or });
            delete filter.$or;
            pushAnd(filter, { $or: or });
        } else if (filter.$and) {
            pushAnd(filter, { $or: or });
        } else {
            filter.$or = or;
        }
    }

    return filter;
}

/** Status-tab counts stay on the caller's book. The active tab and extra filters only change the rows. */
function statsFilterFromListFilter(filter = {}) {
    const statsFilter = { ...filter };
    delete statsFilter.status;
    delete statsFilter.isBlocked;
    delete statsFilter["subscriptions.createdAt"];
    delete statsFilter["subscriptions.startDate"];
    delete statsFilter["subscriptions.endDate"];
    delete statsFilter.subscriptions;
    delete statsFilter["subscriptions.package"];
    delete statsFilter["subscriptions.0"];
    delete statsFilter.createdAt;
    delete statsFilter.userlog;
    delete statsFilter["userlog.type"];
    delete statsFilter.source;
    delete statsFilter.PT_sessions;
    delete statsFilter.$expr;
    if (Array.isArray(statsFilter.$and)) {
        statsFilter.$and = statsFilter.$and.filter(
            (clause) =>
                !clause.userlog
                && !clause["userlog.type"]
                && !clause.createdAt
                && !clause.subscriptions
                && !clause["subscriptions.endDate"]
                && !clause["subscriptions.startDate"]
                && !clause["subscriptions.package"]
                && !clause["subscriptions.0"]
                && !clause.$expr
        );
        if (!statsFilter.$and.length) delete statsFilter.$and;
    }
    return statsFilter;
}

/**
 * Count with the same query path as the member list — one aggregation to avoid N+1 counts.
 */
async function getMemberStatusStats(Member, baseFilter = {}) {
    const matchFilter = castObjectIdInFilter(baseFilter);
    const [row] = await Member.aggregate([
        { $match: matchFilter },
        {
            $facet: {
                total: [{ $count: "n" }],
                blocked: [{ $match: { isBlocked: true } }, { $count: "n" }],
                active: [{ $match: { status: "active", isBlocked: { $ne: true } } }, { $count: "n" }],
                frozen: [{ $match: { status: "frozen", isBlocked: { $ne: true } } }, { $count: "n" }],
                expired: [{ $match: { status: "expired", isBlocked: { $ne: true } } }, { $count: "n" }],
                guest: [{ $match: { status: "guest", isBlocked: { $ne: true } } }, { $count: "n" }],
            },
        },
    ]);
    const n = (arr) => arr?.[0]?.n || 0;
    return {
        total: n(row?.total),
        active: n(row?.active),
        frozen: n(row?.frozen),
        expired: n(row?.expired),
        guest: n(row?.guest),
        blocked: n(row?.blocked),
    };
}

module.exports = {
    numericId,
    castObjectId,
    castObjectIdInFilter,
    isPhoneLikeQuery,
    phoneSearchVariants,
    buildDateRange,
    buildMemberListFilter,
    statsFilterFromListFilter,
    getMemberStatusStats,
};

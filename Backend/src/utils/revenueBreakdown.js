/**
 * Revenue page (/sales/targets) totals, split by where the money came from:
 *   subscriptions  — package sales (sub.startDate is the sale date)
 *   gymDropIns     — open-gym day passes   (DropIn.kind === "open_gym")
 *   classDropIns   — single-class drop-ins (DropIn.kind === "session")
 *
 * Every bucket carries the combined `revenue` / `salesCount` plus the split,
 * so callers that only read `revenue` get drop-ins included automatically.
 */
const { monthKey, dayKey, buildMonthlyMap, subscriptionSalePrice, CAIRO_ZONE } = require("./revenueUtils");

const SOURCES = ["subscriptions", "gymDropIns", "classDropIns"];

function dropInSource(kind) {
    return kind === "session" ? "classDropIns" : "gymDropIns";
}

function emptyBucket(extra = {}) {
    const bucket = { ...extra, revenue: 0, salesCount: 0 };
    for (const source of SOURCES) {
        bucket[`${source}Revenue`] = 0;
        bucket[`${source}Count`] = 0;
    }
    return bucket;
}

function addTo(bucket, source, amount) {
    if (!bucket) return;
    bucket.revenue += amount;
    bucket.salesCount += 1;
    bucket[`${source}Revenue`] += amount;
    bucket[`${source}Count`] += 1;
}

/**
 * @param {object}   opts
 * @param {object[]} opts.members      members with `subscriptions` (already location-scoped)
 * @param {object[]} opts.dropIns      DropIn rows with amount, kind, createdAt
 * @param {Date}     opts.now
 * @param {string}   [opts.selectedDate] YYYY-MM-DD
 * @param {string}   [opts.timeZone]
 * @param {number}   [opts.monthsBack]
 */
function buildRevenueBreakdown({
    members = [], dropIns = [], now = new Date(), selectedDate = null, timeZone = CAIRO_ZONE, monthsBack = 12,
} = {}) {
    const todayKey = dayKey(now, timeZone);
    const currentYear = Number(todayKey.slice(0, 4));
    const months = buildMonthlyMap(monthsBack, now, timeZone);
    for (const key of Object.keys(months)) months[key] = emptyBucket({ month: key });

    const today = emptyBucket();
    const year = emptyBucket();
    const selected = emptyBucket();

    const record = (date, source, amount) => {
        if (!date || !amount) return;
        const dKey = dayKey(date, timeZone);
        addTo(months[monthKey(date, timeZone)], source, amount);
        if (dKey === todayKey) addTo(today, source, amount);
        if (Number(dKey.slice(0, 4)) === currentYear) addTo(year, source, amount);
        if (selectedDate && dKey === selectedDate) addTo(selected, source, amount);
    };

    for (const member of members) {
        for (const sub of member.subscriptions || []) {
            // startDate is the actual sale date — never use createdAt for revenue
            record(sub.startDate, "subscriptions", subscriptionSalePrice(sub));
        }
    }
    for (const dropIn of dropIns) {
        record(dropIn.createdAt, dropInSource(dropIn.kind), Math.max(0, Number(dropIn.amount) || 0));
    }

    return {
        today: todayKey,
        currentYear,
        todayRevenue: today.revenue,
        currentYearRevenue: year.revenue,
        selectedDate,
        selectedDateRevenue: selected.revenue,
        todayBreakdown: today,
        currentYearBreakdown: year,
        selectedDateBreakdown: selectedDate ? selected : null,
        // Newest → oldest
        monthlyBreakdown: Object.values(months).reverse(),
    };
}

/**
 * Totals for the local days `from`..`to`, by the same rules as the Revenue page.
 * PT packs are not on that page, so they stay out of `revenue`.
 */
function buildRevenueRange({ members = [], dropIns = [], from, to, timeZone = CAIRO_ZONE }) {
    const range = emptyBucket({ from, to, ptPacksRevenue: 0, ptPacksCount: 0 });
    const inRange = (date) => {
        const key = date ? dayKey(date, timeZone) : "";
        return key >= from && key <= to;
    };
    for (const member of members) {
        for (const sub of member.subscriptions || []) {
            const amount = subscriptionSalePrice(sub);
            if (amount && inRange(sub.startDate)) addTo(range, "subscriptions", amount);
        }
        for (const pack of member.pt_subscriptions || []) {
            const amount = Math.max(0, (Number(pack.pricePaid) || 0) - (Number(pack.refundAmount) || 0));
            if (!amount || !inRange(pack.createdAt)) continue;
            range.ptPacksRevenue += amount;
            range.ptPacksCount += 1;
        }
    }
    for (const dropIn of dropIns) {
        const amount = Math.max(0, Number(dropIn.amount) || 0);
        if (amount && inRange(dropIn.createdAt)) addTo(range, dropInSource(dropIn.kind), amount);
    }
    return range;
}

/** Start of the oldest month the breakdown covers, with a day of slack for time zones. */
function revenueWindowStart(now = new Date(), timeZone = CAIRO_ZONE, monthsBack = 12) {
    const oldest = Object.keys(buildMonthlyMap(monthsBack, now, timeZone))[0];
    const [y, m] = oldest.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, 1) - 24 * 60 * 60 * 1000);
}

module.exports = { buildRevenueBreakdown, buildRevenueRange, revenueWindowStart, dropInSource, SOURCES };

const SessionSeries = require("../models/SessionSeries");
const SessionSlot = require("../models/SessionSlot");
const Session = require("../models/Session");
const {
    matchingDateKeys,
    zonedLocalDateTimeUtc,
    dateKeyInZone,
} = require("../utils/scheduleTime");
const { addLocalDays } = require("./bi/time");
const { cairoDayBounds } = require("../utils/revenueUtils");

const DEFAULT_HORIZON_DAYS = 42;

/** Start times (UTC) a series should have inside one date range. */
function seriesStartsInRange(series, { fromKey, toKey }, timeZone) {
    if (!series?.isActive) return [];
    const effectiveFromKey = dateKeyInZone(series.effectiveFrom, timeZone);
    const rangeFrom = fromKey < effectiveFromKey ? effectiveFromKey : fromKey;
    let rangeTo = toKey;
    if (series.effectiveUntil) {
        const untilKey = dateKeyInZone(series.effectiveUntil, timeZone);
        if (rangeTo > untilKey) rangeTo = untilKey;
    }
    if (rangeFrom > rangeTo) return [];
    return matchingDateKeys(rangeFrom, rangeTo, series.dayOfWeek, timeZone)
        .map((dateKey) => zonedLocalDateTimeUtc(dateKey, series.startTimeLocal, timeZone));
}

const idStr = (v) => (v == null ? "" : String(v._id || v));
const sameIds = (a = [], b = []) =>
    a.length === b.length && a.every((v, i) => idStr(v) === idStr(b[i]));

/** True when an existing unlocked slot already matches what the series would write. */
function slotMatchesSeries(slot, fields) {
    return idStr(slot.sessionId) === idStr(fields.sessionId)
        && idStr(slot.locationId) === idStr(fields.locationId)
        && sameIds(slot.coachIds || [], fields.coachIds)
        && (slot.guestCoachName || "") === fields.guestCoachName
        && new Date(slot.endAt).getTime() === fields.endAt.getTime()
        && Number(slot.capacity) === Number(fields.capacity)
        && slot.status === "scheduled";
}

/**
 * Create and refresh the slots of many series over one or more date ranges.
 * One read for the existing slots, then at most one bulk update and one
 * insert: the database is a long round trip away, so per-date queries made
 * the timetable take seconds and time out on busy weeks.
 */
async function materializeSeriesList(seriesList, { ranges, timeZone, createdBy = null }) {
    const targets = new Map(); // `${seriesId}|${startMs}` -> { series, startAt }
    for (const series of seriesList) {
        for (const range of ranges) {
            for (const startAt of seriesStartsInRange(series, range, timeZone)) {
                targets.set(`${series._id}|${startAt.getTime()}`, { series, startAt });
            }
        }
    }
    if (!targets.size) return { created: 0 };

    const starts = [...targets.values()].map((t) => t.startAt.getTime());
    const existing = await SessionSlot.find({
        seriesId: { $in: seriesList.map((s) => s._id) },
        startAt: { $gte: new Date(Math.min(...starts)), $lte: new Date(Math.max(...starts)) },
    })
        .select("_id seriesId startAt seriesLocked status sessionId locationId coachIds guestCoachName endAt capacity")
        .lean();
    const byKey = new Map(existing.map((slot) => [`${slot.seriesId}|${new Date(slot.startAt).getTime()}`, slot]));

    const updates = [];
    const inserts = [];
    for (const [key, { series, startAt }] of targets) {
        const fields = {
            sessionId: series.sessionId,
            locationId: series.locationId,
            coachIds: series.coachIds || [],
            guestCoachName: series.guestCoachName || "",
            endAt: new Date(startAt.getTime() + series.durationMinutes * 60 * 1000),
            capacity: series.capacity,
        };
        const slot = byKey.get(key);
        if (slot) {
            if (slot.seriesLocked || slot.status === "cancelled") continue;
            if (slotMatchesSeries(slot, fields)) continue;
            // Refresh unlocked template-driven rows from the series
            updates.push({
                updateOne: {
                    filter: { _id: slot._id, seriesLocked: { $ne: true } },
                    update: { $set: { ...fields, status: "scheduled" } },
                },
            });
            continue;
        }
        inserts.push({
            seriesId: series._id,
            ...fields,
            startAt,
            status: "scheduled",
            seriesLocked: false,
            createdBy,
        });
    }

    if (updates.length) await SessionSlot.bulkWrite(updates, { ordered: false });

    let created = 0;
    if (inserts.length) {
        try {
            const docs = await SessionSlot.insertMany(inserts, { ordered: false });
            created = docs.length;
        } catch (err) {
            // Unique collision with a manual slot at same session/location/start — skip those
            const writeErrors = err?.writeErrors || [];
            const onlyDuplicates = writeErrors.length > 0 && writeErrors.every((e) => (e?.code ?? e?.err?.code) === 11000);
            if (!onlyDuplicates) throw err;
            created = inserts.length - writeErrors.length;
        }
    }

    return { created };
}

async function materializeSeries(series, { fromKey, toKey, timeZone, createdBy = null }) {
    if (!series?.isActive) return { created: 0 };
    return materializeSeriesList([series], { ranges: [{ fromKey, toKey }], timeZone, createdBy });
}

/** Fill every active series of the tenant over the given date ranges, in a few queries. */
async function materializeTenantRanges(tenantId, ranges, { timeZone, createdBy = null }) {
    const seriesList = await SessionSeries.find({ tenantId, isActive: true }).lean();
    return materializeSeriesList(seriesList, { ranges, timeZone, createdBy });
}

async function materializeTenantSchedule(tenantId, { fromKey, toKey, timeZone, createdBy = null }) {
    return materializeTenantRanges(tenantId, [{ fromKey, toKey }], { timeZone, createdBy });
}

function horizonRange(timeZone, days = DEFAULT_HORIZON_DAYS) {
    const today = dateKeyInZone(new Date(), timeZone);
    return { fromKey: today, toKey: addLocalDays(today, days) };
}

async function ensureHorizon(tenantId, timeZone, days = DEFAULT_HORIZON_DAYS) {
    return materializeTenantSchedule(tenantId, { ...horizonRange(timeZone, days), timeZone });
}

async function rematerializeSeriesFuture(series, timeZone, createdBy = null) {
    const today = dateKeyInZone(new Date(), timeZone);
    const toKey = addLocalDays(today, DEFAULT_HORIZON_DAYS);

    // Remove unlocked future scheduled slots so they rebuild from the new rule
    await SessionSlot.deleteMany({
        seriesId: series._id,
        seriesLocked: { $ne: true },
        status: "scheduled",
        startAt: { $gte: zonedLocalDateTimeUtc(today, "00:00", timeZone) },
        "attendees.0": { $exists: false },
        // Keep classes people booked in the member app (they show up later).
        bookedCount: { $not: { $gt: 0 } },
    });

    return materializeSeries(series, { fromKey: today, toKey, timeZone, createdBy });
}

async function deactivateSeries(series, timeZone) {
    series.isActive = false;
    await series.save();
    const today = dateKeyInZone(new Date(), timeZone);
    const start = zonedLocalDateTimeUtc(today, "00:00", timeZone);
    await SessionSlot.updateMany(
        {
            seriesId: series._id,
            seriesLocked: { $ne: true },
            status: "scheduled",
            startAt: { $gte: start },
            "attendees.0": { $exists: false },
            bookedCount: { $not: { $gt: 0 } },
        },
        { $set: { status: "cancelled" } }
    );
}

async function listSlotsInRange({ fromKey, toKey, timeZone, locationId = null, includeCancelled = false }) {
    const { start, end } = cairoDayBounds(fromKey, toKey, timeZone);
    const filter = {
        startAt: { $gte: start, $lte: end },
    };
    if (!includeCancelled) filter.status = "scheduled";
    if (locationId) filter.locationId = locationId;

    return SessionSlot.find(filter)
        .populate("sessionId", "name allowDropIn dropInPrice defaultDurationMinutes")
        .populate("locationId", "name locationId")
        .populate("coachIds", "name role")
        .populate("seriesId", "dayOfWeek startTimeLocal durationMinutes isActive")
        .sort({ startAt: 1 });
}

async function assertSessionForSchedule(sessionId) {
    const cls = await Session.findOne({ _id: sessionId, isActive: true });
    if (!cls) return { error: "Session not found" };
    return { session: cls };
}

module.exports = {
    DEFAULT_HORIZON_DAYS,
    materializeSeries,
    materializeSeriesList,
    materializeTenantSchedule,
    materializeTenantRanges,
    horizonRange,
    ensureHorizon,
    rematerializeSeriesFuture,
    deactivateSeries,
    listSlotsInRange,
    assertSessionForSchedule,
};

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

async function materializeSeries(series, { fromKey, toKey, timeZone, createdBy = null }) {
    if (!series?.isActive) return { created: 0 };

    const effectiveFromKey = dateKeyInZone(series.effectiveFrom, timeZone);
    let rangeFrom = fromKey < effectiveFromKey ? effectiveFromKey : fromKey;
    let rangeTo = toKey;
    if (series.effectiveUntil) {
        const untilKey = dateKeyInZone(series.effectiveUntil, timeZone);
        if (rangeTo > untilKey) rangeTo = untilKey;
    }
    if (rangeFrom > rangeTo) return { created: 0 };

    const keys = matchingDateKeys(rangeFrom, rangeTo, series.dayOfWeek, timeZone);
    let created = 0;

    for (const dateKey of keys) {
        const startAt = zonedLocalDateTimeUtc(dateKey, series.startTimeLocal, timeZone);
        const endAt = new Date(startAt.getTime() + series.durationMinutes * 60 * 1000);

        const existing = await SessionSlot.findOne({
            seriesId: series._id,
            startAt,
        }).select("_id seriesLocked status");

        if (existing) {
            if (existing.seriesLocked || existing.status === "cancelled") continue;
            // Refresh unlocked future template-driven rows from the series
            await SessionSlot.updateOne(
                { _id: existing._id, seriesLocked: { $ne: true } },
                {
                    $set: {
                        sessionId: series.sessionId,
                        locationId: series.locationId,
                        coachIds: series.coachIds || [],
                        guestCoachName: series.guestCoachName || "",
                        endAt,
                        capacity: series.capacity,
                        status: "scheduled",
                    },
                }
            );
            continue;
        }

        try {
            await SessionSlot.create({
                seriesId: series._id,
                sessionId: series.sessionId,
                locationId: series.locationId,
                coachIds: series.coachIds || [],
                guestCoachName: series.guestCoachName || "",
                startAt,
                endAt,
                capacity: series.capacity,
                status: "scheduled",
                seriesLocked: false,
                createdBy,
            });
            created += 1;
        } catch (err) {
            // Unique collision with a manual slot at same session/location/start — skip
            if (err?.code === 11000) continue;
            throw err;
        }
    }

    return { created };
}

async function materializeTenantSchedule(tenantId, { fromKey, toKey, timeZone, createdBy = null }) {
    const seriesList = await SessionSeries.find({
        tenantId,
        isActive: true,
    });
    let created = 0;
    for (const series of seriesList) {
        const result = await materializeSeries(series, { fromKey, toKey, timeZone, createdBy });
        created += result.created;
    }
    return { created };
}

async function ensureHorizon(tenantId, timeZone, days = DEFAULT_HORIZON_DAYS) {
    const today = dateKeyInZone(new Date(), timeZone);
    const toKey = addLocalDays(today, days);
    return materializeTenantSchedule(tenantId, { fromKey: today, toKey, timeZone });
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
    materializeTenantSchedule,
    ensureHorizon,
    rematerializeSeriesFuture,
    deactivateSeries,
    listSlotsInRange,
    assertSessionForSchedule,
};

const ClassSeries = require("../models/ClassSeries");
const ClassSession = require("../models/ClassSession");
const Class = require("../models/Class");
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

        const existing = await ClassSession.findOne({
            seriesId: series._id,
            startAt,
        }).select("_id seriesLocked status");

        if (existing) {
            if (existing.seriesLocked || existing.status === "cancelled") continue;
            // Refresh unlocked future template-driven rows from the series
            await ClassSession.updateOne(
                { _id: existing._id, seriesLocked: { $ne: true } },
                {
                    $set: {
                        classId: series.classId,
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
            await ClassSession.create({
                seriesId: series._id,
                classId: series.classId,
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
            // Unique collision with a manual session at same class/location/start — skip
            if (err?.code === 11000) continue;
            throw err;
        }
    }

    return { created };
}

async function materializeTenantSchedule(tenantId, { fromKey, toKey, timeZone, createdBy = null }) {
    const seriesList = await ClassSeries.find({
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

    // Remove unlocked future scheduled sessions so they rebuild from the new rule
    await ClassSession.deleteMany({
        seriesId: series._id,
        seriesLocked: { $ne: true },
        status: "scheduled",
        startAt: { $gte: zonedLocalDateTimeUtc(today, "00:00", timeZone) },
        "attendees.0": { $exists: false },
    });

    return materializeSeries(series, { fromKey: today, toKey, timeZone, createdBy });
}

async function deactivateSeries(series, timeZone) {
    series.isActive = false;
    await series.save();
    const today = dateKeyInZone(new Date(), timeZone);
    const start = zonedLocalDateTimeUtc(today, "00:00", timeZone);
    await ClassSession.updateMany(
        {
            seriesId: series._id,
            seriesLocked: { $ne: true },
            status: "scheduled",
            startAt: { $gte: start },
            "attendees.0": { $exists: false },
        },
        { $set: { status: "cancelled" } }
    );
}

async function listSessionsInRange({ fromKey, toKey, timeZone, locationId = null, includeCancelled = false }) {
    const { start, end } = cairoDayBounds(fromKey, toKey, timeZone);
    const filter = {
        startAt: { $gte: start, $lte: end },
    };
    if (!includeCancelled) filter.status = "scheduled";
    if (locationId) filter.locationId = locationId;

    return ClassSession.find(filter)
        .populate("classId", "name allowDropIn dropInPrice defaultDurationMinutes")
        .populate("locationId", "name locationId")
        .populate("coachIds", "name role")
        .populate("seriesId", "dayOfWeek startTimeLocal durationMinutes isActive")
        .sort({ startAt: 1 });
}

async function assertClassForSchedule(classId) {
    const cls = await Class.findOne({ _id: classId, isActive: true });
    if (!cls) return { error: "Class not found" };
    return { class: cls };
}

module.exports = {
    DEFAULT_HORIZON_DAYS,
    materializeSeries,
    materializeTenantSchedule,
    ensureHorizon,
    rematerializeSeriesFuture,
    deactivateSeries,
    listSessionsInRange,
    assertClassForSchedule,
};

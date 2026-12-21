/**
 * My health (member app): daily totals from the member's watch or phone. Only the member reads them here;
 * no staff route uses DailyHealth, so showing it to a coach needs its own consent first.
 */
const DailyHealth = require("../../models/DailyHealth");
const { addLocalDays } = require("../bi/time");
const { CoachingError, todayKey } = require("../coaching/memberCoaching");

const SHOWN_DAYS = 30;
const FUTURE_DAYS = 1; // time zone slack on the phone

function view(d) {
    return {
        date: d.date,
        steps: d.steps ?? null,
        activeKcal: d.activeKcal ?? null,
        sleepMinutes: d.sleepMinutes ?? null,
        avgHeartRate: d.avgHeartRate ?? null,
        restingHeartRate: d.restingHeartRate ?? null,
        workouts: (d.workouts || []).map((w) => ({ type: w.type, startAt: w.startAt, minutes: w.minutes, kcal: w.kcal ?? null })),
        sources: d.sources || [],
        syncedAt: d.syncedAt,
    };
}

async function getDays({ memberId, tenant, now = new Date() }) {
    const from = addLocalDays(todayKey(tenant, now), -(SHOWN_DAYS - 1));
    const rows = await DailyHealth.find({ memberId, date: { $gte: from } }).sort({ date: -1 }).lean().exec();
    return { days: rows.map(view) };
}

/** Saves each day over the last copy. A value the phone left out (no data, or not allowed) keeps what was saved. */
async function saveDays({ memberId, tenant, days, now = new Date() }) {
    const today = todayKey(tenant, now);
    const oldest = addLocalDays(today, -(SHOWN_DAYS + 1));
    const newest = addLocalDays(today, FUTURE_DAYS);
    if (days.some((d) => d.date < oldest || d.date > newest)) {
        throw new CoachingError(400, "HEALTH_DATE_OUT_OF_RANGE", "Check the date on your phone and try again.");
    }
    await DailyHealth.bulkWrite(days.map(({ date, ...values }) => ({
        updateOne: { filter: { memberId, date }, update: { $set: { ...values, syncedAt: now } }, upsert: true },
    })), { ordered: false });
    return getDays({ memberId, tenant, now });
}

async function removeAll({ memberId }) {
    await DailyHealth.deleteMany({ memberId }).exec();
    return { message: "Health data deleted" };
}

module.exports = { getDays, saveDays, removeAll };

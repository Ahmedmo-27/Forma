/**
 * PT progress report (owner answers 2026-12-18): for a calendar month, automatic in the app and printable from the
 * dashboard. PT sessions, gym visits, workouts, new records, how closely the plan was followed, body changes,
 * weekly check-ins and the coach's notes. The same summary, from the start of PT, sits next to the renew button.
 */
const BodyMeasurement = require("../../models/BodyMeasurement");
const FormClip = require("../../models/FormClip");
const Member = require("../../models/Member");
const SelfWorkoutLog = require("../../models/SelfWorkoutLog");
const User = require("../../models/User");
const WeeklyCheckIn = require("../../models/WeeklyCheckIn");
const WorkoutLog = require("../../models/WorkoutLog");
const { PT_MEMBER_FIELDS, activePtSubscription, ptPeriods } = require("../../utils/coachingAccess");
const { ptSessionsLeft } = require("../../utils/checkInOptions");
const { localDateKey, addLocalDays } = require("../bi/time");
const { sessionsOf } = require("../payroll/ptSessionValue");
const { computeAdherence, gymTimeZone, hasWorkoutActivity, loadCoachingData } = require("./adherence");
const { CoachingError, tenantTimeZone } = require("./memberCoaching");
const { loadMemberForCoaching } = require("./planLifecycle");
const { loadAllWorkouts } = require("./selfTraining");
const { computeRecords } = require("./trainingInsights");

const MONTHS_LISTED = 12;
const NOTES_SHOWN = 5;
const MEMBER_FIELDS = `name memberId systemId userlog ${PT_MEMBER_FIELDS}`;
const BODY_FIELDS = ["weightKg", "bodyFatPct", "skeletalMuscleMassKg"];

const round1 = (v) => Math.round(v * 10) / 10;
const avg = (rows, key) => (rows.length ? round1(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0) / rows.length) : null);

/** "YYYY-MM" → its first and last day; the current month ends today. Null when the month is bad or in the future. */
function monthRange(month, today) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ""))) return null;
    const from = `${month}-01`;
    if (from > today) return null;
    const [y, m] = month.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const end = `${month}-${String(last).padStart(2, "0")}`;
    return { from, to: end < today ? end : today };
}

/** Months (newest first, at most a year back) that overlap one of the member's PT periods. */
function ptMonths(member, today, timeZone) {
    const periods = ptPeriods(member).map((p) => ({ from: localDateKey(p.startDate, timeZone), to: localDateKey(p.endDate, timeZone) }));
    const months = [];
    let key = today.slice(0, 7);
    for (let i = 0; i < MONTHS_LISTED; i += 1) {
        const range = monthRange(key, today);
        if (range && periods.some((p) => p.from <= range.to && p.to >= range.from)) months.push(key);
        const [y, m] = key.split("-").map(Number);
        key = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
    }
    return months;
}

/** Body values at the start and end of the range: the last reading before it (or the first in it), and the last in it. */
function bodyChange(measurements, from, to, timeZone) {
    const rows = measurements.map((m) => ({ ...m, day: localDateKey(m.measuredAt, timeZone) })).filter((m) => m.day <= to);
    const inRange = rows.filter((m) => m.day >= from);
    if (!inRange.length) return null;
    const before = rows.filter((m) => m.day < from);
    const start = before.length ? before[before.length - 1] : inRange[0];
    const end = inRange[inRange.length - 1];
    if (start === end) return null;
    const view = (m) => ({ date: m.day, ...Object.fromEntries(BODY_FIELDS.map((f) => [f, m[f] ?? null])) });
    return { start: view(start), end: view(end) };
}

/**
 * Pure: the report from loaded data. `workouts` are all the member's workouts (for records); the rest are already
 * limited to the range or sorted as noted.
 */
function summarize({ member, from, to, timeZone, workouts, planLogs, selfLogs, adherence, measurements, checkIns, notes, coachName }) {
    const inRange = (date) => {
        const day = localDateKey(date, timeZone);
        return day >= from && day <= to;
    };
    let ptSessions = 0;
    const visitDays = new Set();
    for (const log of member.userlog || []) {
        if (!log?.createdAt || !inRange(log.createdAt)) continue;
        if (log.type === "pt-session") ptSessions += sessionsOf(log);
        else if (log.type === "check-in") visitDays.add(localDateKey(log.createdAt, timeZone));
    }
    const records = computeRecords(workouts.filter((w) => w.date <= to))
        .filter((r) => r.date >= from && r.beatsEarlier)
        .map((r) => ({ name: r.name, trackingType: r.trackingType, set: r.set, date: r.date }));
    return {
        from,
        to,
        member: { id: String(member._id), name: member.name || "", memberId: member.memberId ?? null },
        coach: coachName || null,
        ptSessions,
        visits: visitDays.size,
        workouts: planLogs.filter(hasWorkoutActivity).length + selfLogs.length,
        records,
        planPct: adherence?.workout?.adherencePct ?? null,
        mealsPct: adherence?.nutrition?.adherencePct ?? null,
        body: bodyChange(measurements, from, to, timeZone),
        checkIns: {
            count: checkIns.length,
            energy: avg(checkIns, "energy"),
            sleep: avg(checkIns, "sleep"),
            stress: avg(checkIns, "stress"),
        },
        notes: notes.slice(0, NOTES_SHOWN),
    };
}

/** Loads everything for one member and range. */
async function build(member, { from, to, timeZone }) {
    const range = { memberId: member._id, date: { $gte: from, $lte: to } };
    const noteAt = { "coachFeedback.text": { $exists: true, $ne: "" }, "coachFeedback.at": { $gte: new Date(`${addLocalDays(from, -1)}T00:00:00Z`) } };
    const [workouts, planLogs, selfLogs, data, measurements, checkIns, noted, coach] = await Promise.all([
        loadAllWorkouts(member._id),
        WorkoutLog.find(range).select("date entries completedAt").lean().exec(),
        SelfWorkoutLog.find(range).select("date").lean().exec(),
        loadCoachingData([member], from, to),
        BodyMeasurement.find({ memberId: member._id, deletedAt: null }).select(`measuredAt ${BODY_FIELDS.join(" ")}`).sort({ measuredAt: 1 }).lean().exec(),
        WeeklyCheckIn.find({ memberId: member._id, weekKey: { $gte: addLocalDays(from, -6), $lte: to } }).select("energy sleep stress").lean().exec(),
        Promise.all([WorkoutLog, SelfWorkoutLog, WeeklyCheckIn, FormClip].map((M) => M.find({ memberId: member._id, ...noteAt }).select("coachFeedback").lean().exec())),
        member.current_couch ? User.findById(member.current_couch).select("name").lean().exec() : null,
    ]);
    const adherence = computeAdherence({ ...data.get(String(member._id)), from, to, today: to, timeZone });
    const notes = noted.flat()
        .map((r) => r.coachFeedback)
        .filter((f) => {
            const day = localDateKey(f.at, timeZone);
            return day >= from && day <= to;
        })
        .sort((a, b) => new Date(b.at) - new Date(a.at))
        .map((f) => ({ date: localDateKey(f.at, timeZone), text: f.text, coachName: f.coachName || "" }));
    return summarize({ member, from, to, timeZone, workouts, planLogs, selfLogs, adherence, measurements, checkIns, notes, coachName: coach?.name });
}

/** Member app: the report for a month in which they had PT, and the months they may pick. */
async function forMember({ memberId, tenant, month, now = new Date() }) {
    const timeZone = tenantTimeZone(tenant);
    const today = localDateKey(now, timeZone);
    const member = await Member.findById(memberId).select(MEMBER_FIELDS).lean().exec();
    if (!member) throw new CoachingError(404, "MEMBER_NOT_FOUND", "Member not found.");
    const months = ptMonths(member, today, timeZone);
    const picked = month || months[0];
    if (!picked || !months.includes(picked)) {
        throw new CoachingError(403, "PT_REQUIRED", "The monthly report covers months with personal training.");
    }
    return { months, month: picked, report: await build(member, { ...monthRange(picked, today), timeZone }) };
}

/** Dashboard: the printable report, while the member's PT is active (same rule as their own workouts). */
async function forStaff(user, memberId, { month, now = new Date() } = {}) {
    const { member: loaded, access } = await loadMemberForCoaching(user, memberId, "view");
    if (!access.activePt) throw new CoachingError(403, "PT_REQUIRED", "The report is available while the member has active personal training.");
    const timeZone = await gymTimeZone(user.tenantId);
    const today = localDateKey(now, timeZone);
    const member = await Member.findById(loaded._id).select(MEMBER_FIELDS).lean().exec();
    const months = ptMonths(member, today, timeZone);
    const picked = month || months[0];
    if (!picked || !months.includes(picked)) throw new CoachingError(400, "BAD_MONTH", "Pick a month with personal training.");
    return { months, month: picked, report: await build(member, { ...monthRange(picked, today), timeZone }) };
}

/** The summary since the PT period started, for the renew prompt. */
function sincePtStart(member, period, { timeZone, now = new Date() }) {
    const to = localDateKey(now, timeZone);
    const from = localDateKey(period.startDate, timeZone);
    return build(member, { from: from < to ? from : to, to, timeZone });
}

const RENEW_SESSIONS_LEFT = 2;
const RENEW_ENDING_DAYS = 7;

/**
 * Pure: why to show the renew prompt, or null (owner, 2026-12-18): 2 or fewer PT sessions left, or the PT period
 * ends within a week with sessions still unused.
 */
function renewalReason(member, now = new Date(), timeZone = "Africa/Cairo") {
    const period = activePtSubscription(member, now);
    if (!period) return null;
    const left = ptSessionsLeft(member);
    if (left <= RENEW_SESSIONS_LEFT) return { period, reason: "few_sessions", sessionsLeft: left };
    const today = Date.parse(`${localDateKey(now, timeZone)}T00:00:00Z`);
    const end = Date.parse(`${localDateKey(period.endDate, timeZone)}T00:00:00Z`);
    const daysLeft = Math.round((end - today) / 86400000);
    if (daysLeft <= RENEW_ENDING_DAYS) return { period, reason: "ending_soon", sessionsLeft: left, daysLeft };
    return null;
}

module.exports = { renewalReason, monthRange, ptMonths, bodyChange, summarize, forMember, forStaff, sincePtStart, MEMBER_FIELDS };

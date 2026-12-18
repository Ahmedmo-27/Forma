/**
 * Weekly check-in (owner answers 2026-12-18): a PT client rates energy, sleep and stress 1-5, adds weight if they
 * like and one comment; their coach answers with a note (workoutFeedback kind "checkin"). Only while PT is active.
 */
const Member = require("../../models/Member");
const WeeklyCheckIn = require("../../models/WeeklyCheckIn");
const { activePtSubscription, PT_MEMBER_FIELDS } = require("../../utils/coachingAccess");
const { dayKey } = require("../../utils/revenueUtils");
const { addLocalDays } = require("../bi/time");
const { CoachingError } = require("./memberCoaching");
const { feedbackView } = require("./workoutFeedback");
const { loadMemberForCoaching } = require("./planLifecycle");

const SHOWN = 12;

/** The Saturday (Cairo) that starts the gym week holding `date`. */
function weekKeyOf(date = new Date()) {
    const key = dayKey(date);
    const weekday = new Date(`${key}T12:00:00Z`).getUTCDay(); // 0 Sun ... 6 Sat
    return addLocalDays(key, -((weekday + 1) % 7));
}

function view(c) {
    return {
        id: String(c._id),
        weekKey: c.weekKey,
        weightKg: c.weightKg ?? null,
        energy: c.energy,
        sleep: c.sleep,
        stress: c.stress,
        comment: c.comment || "",
        feedback: feedbackView(c.coachFeedback),
    };
}

async function hasActivePt(memberId, now) {
    const member = await Member.findById(memberId).select(PT_MEMBER_FIELDS).lean().exec();
    return Boolean(member && activePtSubscription(member, now));
}

async function forMember({ memberId, now = new Date() }) {
    const [activePt, rows] = await Promise.all([
        hasActivePt(memberId, now),
        WeeklyCheckIn.find({ memberId }).sort({ weekKey: -1 }).limit(SHOWN).lean().exec(),
    ]);
    const weekKey = weekKeyOf(now);
    const current = rows.find((r) => r.weekKey === weekKey);
    return { activePt, weekKey, current: current ? view(current) : null, recent: rows.map(view) };
}

/** Sends (or updates) this week's check-in. A coach's note stays when the member edits it. */
async function save({ memberId, body, now = new Date() }) {
    if (!(await hasActivePt(memberId, now))) {
        throw new CoachingError(403, "PT_REQUIRED", "The weekly check-in is for members with personal training.");
    }
    const weekKey = weekKeyOf(now);
    const row = await WeeklyCheckIn.findOneAndUpdate(
        { memberId, weekKey },
        { $set: { weightKg: body.weightKg ?? null, energy: body.energy, sleep: body.sleep, stress: body.stress, comment: body.comment || "" } },
        { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true },
    ).lean().exec();
    return { checkIn: view(row) };
}

/** Staff: the member's recent check-ins, while PT is active (same rule as their own workouts). */
async function forStaff(user, memberId) {
    const { member, access } = await loadMemberForCoaching(user, memberId, "view");
    if (!access.activePt) return { activePt: false, checkIns: [] };
    const rows = await WeeklyCheckIn.find({ memberId: member._id }).sort({ weekKey: -1 }).limit(SHOWN).lean().exec();
    return { activePt: true, checkIns: rows.map(view) };
}

module.exports = { weekKeyOf, forMember, save, forStaff };

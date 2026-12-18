/**
 * Coach response time (owner, 2026-12-18): from when a PT client sends a workout, weekly check-in or form clip to the
 * coach's note on it. The gym sets a target in hours (settings.coaching.responseTargetHours) or none at all.
 */
const FormClip = require("../../models/FormClip");
const SelfWorkoutLog = require("../../models/SelfWorkoutLog");
const Tenant = require("../../models/Tenant");
const WeeklyCheckIn = require("../../models/WeeklyCheckIn");
const WorkoutLog = require("../../models/WorkoutLog");
const { CoachingError } = require("./memberCoaching");
const { invalidateTenantCache } = require("../../utils/cacheInvalidator");

const HOUR_MS = 60 * 60 * 1000;
const MAX_TARGET_HOURS = 168;
const SETTERS = new Set(["Owner", "General Manager"]);

const targetOf = (tenant) => {
    const hours = Number(tenant?.settings?.coaching?.responseTargetHours);
    return Number.isFinite(hours) && hours > 0 ? hours : null;
};

/** The gym's target, read fresh (the cached request tenant may be older than a change). */
async function loadTarget(tenantId) {
    return targetOf(await Tenant.findById(tenantId).select("settings.coaching.responseTargetHours").lean().exec());
}

/** Pure: per coach id, replies, average hours and (with a target) the share answered in time. */
function summarizeResponses(items, targetHours) {
    const byCoach = new Map();
    for (const item of items) {
        const by = item.coachFeedback?.by;
        const sent = new Date(item.createdAt).getTime();
        const answered = new Date(item.coachFeedback?.at).getTime();
        if (!by || !Number.isFinite(sent) || !Number.isFinite(answered)) continue;
        const hours = Math.max(0, (answered - sent) / HOUR_MS);
        const row = byCoach.get(String(by)) || { replies: 0, totalHours: 0, onTarget: 0 };
        row.replies += 1;
        row.totalHours += hours;
        if (targetHours && hours <= targetHours) row.onTarget += 1;
        byCoach.set(String(by), row);
    }
    const out = new Map();
    for (const [id, row] of byCoach) {
        out.set(id, {
            replies: row.replies,
            avgReplyHours: Math.round((row.totalHours / row.replies) * 10) / 10,
            onTargetPct: targetHours ? Math.round((row.onTarget / row.replies) * 100) : null,
        });
    }
    return out;
}

/** Notes coaches wrote between `start` and `end`, with when the client sent the item. */
async function loadResponses(start, end) {
    const filter = { "coachFeedback.at": { $gte: start, $lte: end } };
    const rows = await Promise.all(
        [WorkoutLog, SelfWorkoutLog, WeeklyCheckIn, FormClip].map((M) => M.find(filter).select("createdAt coachFeedback.by coachFeedback.at").lean().exec())
    );
    return rows.flat();
}

const WAITING_DAYS = 14; // same window as the coach's review list

/**
 * Per coach id: items of their active-PT clients still without a note, sent longer than `targetHours` ago (within
 * the review list's 14 days). `clients` are [{ id, coachId }]. Unanswered work stays visible this way.
 */
async function loadWaiting(clients, targetHours, now = new Date()) {
    const { hasWorkoutActivity } = require("./adherence"); // lazy: adherence loads this module
    const out = new Map();
    if (!targetHours || !clients.length) return out;
    const coachOf = new Map(clients.map((c) => [String(c.id), c.coachId ? String(c.coachId) : null]));
    const filter = {
        memberId: { $in: clients.map((c) => c.id) },
        "coachFeedback.text": { $exists: false },
        createdAt: { $gte: new Date(now.getTime() - WAITING_DAYS * 24 * HOUR_MS), $lt: new Date(now.getTime() - targetHours * HOUR_MS) },
    };
    const [plan, self, checkIns, clips] = await Promise.all([
        WorkoutLog.find(filter).select("memberId entries completedAt").lean().exec(),
        SelfWorkoutLog.find(filter).select("memberId").lean().exec(),
        WeeklyCheckIn.find(filter).select("memberId").lean().exec(),
        FormClip.find({ ...filter, status: "ready" }).select("memberId").lean().exec(),
    ]);
    for (const row of [...plan.filter(hasWorkoutActivity), ...self, ...checkIns, ...clips]) {
        const coach = coachOf.get(String(row.memberId));
        if (coach) out.set(coach, (out.get(coach) || 0) + 1);
    }
    return out;
}

/** PUT target: Owner or General Manager; null turns targets off. */
async function setTarget(user, hours) {
    if (!SETTERS.has(user.role)) throw new CoachingError(403, "FORBIDDEN", "Only the owner or general manager sets the response target.");
    const value = hours == null || hours === "" ? null : Number(hours);
    if (value !== null && (!Number.isInteger(value) || value < 1 || value > MAX_TARGET_HOURS)) {
        throw new CoachingError(400, "BAD_TARGET", `Enter whole hours from 1 to ${MAX_TARGET_HOURS}, or turn the target off.`);
    }
    await Tenant.updateOne({ _id: user.tenantId }, { $set: { "settings.coaching.responseTargetHours": value } }).exec();
    invalidateTenantCache(user.tenantId, "users"); // the PT report is cached under "users"
    return { responseTargetHours: value };
}

module.exports = { targetOf, loadTarget, loadWaiting, summarizeResponses, loadResponses, setTarget, MAX_TARGET_HOURS };

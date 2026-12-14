/**
 * Pure rules for branch occupancy: how long a check-in counts as "in the gym",
 * which busyness level a headcount is, and whether a branch is in a peak window.
 * No database access here, so every rule is unit-tested on its own.
 */

const LEVELS = ["quiet", "moderate", "busy", "packed"];
const DEFAULT_VISIT_MINUTES = 120;
const DEFAULT_CLASS_BUFFER_MINUTES = 15;
// No visit counts for longer than this, whatever a slot says.
const MAX_VISIT_MS = 6 * 60 * 60 * 1000;
const MIN = 60 * 1000;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function clampInt(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

/** A branch's occupancy settings with defaults filled in. */
function normalizeSettings(raw) {
    const s = raw && typeof raw === "object" ? raw : {};
    const busyAt = s.busyAt == null ? null : clampInt(s.busyAt, 1, 5000, null);
    let packedAt = s.packedAt == null ? null : clampInt(s.packedAt, 1, 10000, null);
    if (busyAt != null && packedAt != null && packedAt <= busyAt) packedAt = null;
    return {
        enabled: s.enabled === true,
        busyAt,
        packedAt,
        showHeadcount: s.showHeadcount === true,
        visitMinutes: clampInt(s.visitMinutes, 30, 300, DEFAULT_VISIT_MINUTES),
        classBufferMinutes: clampInt(s.classBufferMinutes, 0, 60, DEFAULT_CLASS_BUFFER_MINUTES),
        peakHours: Array.isArray(s.peakHours)
            ? s.peakHours
                .filter((w) => w && Number.isInteger(Number(w.day)) && HHMM.test(w.start) && HHMM.test(w.end))
                .map((w) => ({ day: Number(w.day), start: w.start, end: w.end }))
                .filter((w) => w.day >= 0 && w.day <= 6 && w.start !== w.end)
            : [],
    };
}

/**
 * When a check-in stops counting as someone in the branch.
 * - A class check-in with a known slot: the class end plus the buffer.
 * - Anything else (open gym, PT, a class whose slot is unknown): check-in + visitMinutes.
 * @param {Date} checkInAt
 * @param {{ startAt: Date, endAt: Date } | null} slot
 * @param {{ visitMinutes: number, classBufferMinutes: number }} settings
 * @returns {Date}
 */
function visitEnd(checkInAt, slot, settings) {
    const start = new Date(checkInAt).getTime();
    const fallback = start + settings.visitMinutes * MIN;
    if (!slot?.endAt) return new Date(fallback);
    const end = new Date(slot.endAt).getTime() + settings.classBufferMinutes * MIN;
    // The slot ended before the check-in, or is far away: not a usable class window.
    if (!(end > start) || end - start > MAX_VISIT_MS) return new Date(fallback);
    return new Date(end);
}

/** Level for a headcount, or null when the gym has not set its busy number. */
function levelFor(count, settings) {
    const busyAt = settings?.busyAt;
    if (!busyAt) return null;
    const packedAt = settings.packedAt || Math.ceil(busyAt * 1.5);
    if (count >= packedAt) return "packed";
    if (count >= busyAt) return "busy";
    if (count >= busyAt / 2) return "moderate";
    return "quiet";
}

/** Percent of capacity (the packed number = 100%), capped at 100; null without a busy number. */
function capacityPercent(count, settings) {
    const busyAt = settings?.busyAt;
    if (!busyAt) return null;
    const capacity = settings.packedAt || Math.ceil(busyAt * 1.5);
    return Math.min(100, Math.round((Math.max(0, count) / capacity) * 100));
}

function toMinutes(hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
}

/** Weekday (0 = Sunday) and minutes past midnight of `date` on the wall clock of `timeZone`. */
function wallClock(date, timeZone) {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: timeZone || "Africa/Cairo",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(new Date(date));
    const get = (type) => parts.find((p) => p.type === type)?.value;
    return {
        day: DAY_INDEX[get("weekday")],
        minutes: Number(get("hour")) * 60 + Number(get("minute")),
    };
}

/** Whether a peak window covers the wall-clock moment (day, minutes). */
function windowCovers(w, day, minutes) {
    const s = toMinutes(w.start);
    const e = toMinutes(w.end);
    if (e > s) return w.day === day && minutes >= s && minutes < e;
    // Past midnight: the start day from `start` on, and the next day until `end`.
    return (w.day === day && minutes >= s) || ((w.day + 1) % 7 === day && minutes < e);
}

/**
 * Peak status at `now` for a branch.
 * @returns {{ isPeakNow: boolean, currentPeak: object|null, today: object[], nextPeak: object|null }}
 *   nextPeak is the next window starting later today, if any.
 */
function peakInfo(peakHours, now, timeZone) {
    const windows = Array.isArray(peakHours) ? peakHours : [];
    const { day, minutes } = wallClock(now, timeZone);
    const currentPeak = windows.find((w) => windowCovers(w, day, minutes)) || null;
    const today = windows
        .filter((w) => w.day === day)
        .sort((a, b) => toMinutes(a.start) - toMinutes(b.start))
        .map(({ start, end }) => ({ start, end }));
    const next = today.find((w) => toMinutes(w.start) > minutes) || null;
    return {
        isPeakNow: Boolean(currentPeak),
        currentPeak: currentPeak ? { start: currentPeak.start, end: currentPeak.end } : null,
        today,
        nextPeak: next,
    };
}

module.exports = {
    LEVELS,
    MAX_VISIT_MS,
    DEFAULT_VISIT_MINUTES,
    DEFAULT_CLASS_BUFFER_MINUTES,
    normalizeSettings,
    visitEnd,
    levelFor,
    capacityPercent,
    wallClock,
    windowCovers,
    peakInfo,
};

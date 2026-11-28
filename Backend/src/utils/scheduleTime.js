const {
    zonedMidnightUtc,
    addLocalDays,
    weekdayOfKey,
    localDateKey,
} = require("../services/bi/time");

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseHhMm(value) {
    const raw = String(value || "").trim();
    if (!TIME_RE.test(raw)) return null;
    const [h, m] = raw.split(":").map(Number);
    return { hours: h, minutes: m, totalMinutes: h * 60 + m };
}

/** Local wall-clock on dateKey → UTC Instant (tenant zone). */
function zonedLocalDateTimeUtc(dateKey, hhmm, timeZone) {
    const parsed = parseHhMm(hhmm);
    if (!parsed) throw new Error("Invalid local time");
    const midnight = zonedMidnightUtc(dateKey, timeZone);
    return new Date(midnight.getTime() + parsed.totalMinutes * 60 * 1000);
}

function eachDateKey(fromKey, toKey) {
    const keys = [];
    let cursor = fromKey;
    while (cursor <= toKey) {
        keys.push(cursor);
        cursor = addLocalDays(cursor, 1);
    }
    return keys;
}

/**
 * List YYYY-MM-DD keys in [fromKey, toKey] that match dayOfWeek (0=Sun).
 */
function matchingDateKeys(fromKey, toKey, dayOfWeek, timeZone) {
    return eachDateKey(fromKey, toKey).filter(
        (key) => weekdayOfKey(key, timeZone) === Number(dayOfWeek)
    );
}

function dateKeyInZone(date, timeZone) {
    return localDateKey(date, timeZone);
}

module.exports = {
    TIME_RE,
    parseHhMm,
    zonedLocalDateTimeUtc,
    eachDateKey,
    matchingDateKeys,
    dateKeyInZone,
};

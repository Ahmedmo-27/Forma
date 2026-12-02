/** Package membership length stored as "N month(s)" (legacy "1 year" = 12). */

const MAX_DURATION_MONTHS = 120;

function durationToMonths(duration) {
    if (duration == null || duration === "") return null;
    if (typeof duration === "number") {
        if (!Number.isFinite(duration) || duration < 1) return null;
        return Math.floor(duration);
    }
    const s = String(duration).trim().toLowerCase();
    if (s === "1 year") return 12;
    const match = /^(\d+)\s*months?$/.exec(s);
    if (!match) return null;
    const months = Number(match[1]);
    if (!Number.isFinite(months) || months < 1) return null;
    return months;
}

function formatPackageDuration(months) {
    const n = Math.floor(Number(months));
    if (!Number.isFinite(n) || n < 1) return null;
    return n === 1 ? "1 month" : `${n} months`;
}

function isValidPackageDuration(duration) {
    const months = durationToMonths(duration);
    return months != null && months >= 1 && months <= MAX_DURATION_MONTHS;
}

function calcEndDate(startDate, duration) {
    const end = new Date(startDate);
    const months = durationToMonths(duration);
    if (!months) return end;
    end.setMonth(end.getMonth() + months);
    return end;
}

module.exports = {
    MAX_DURATION_MONTHS,
    durationToMonths,
    formatPackageDuration,
    isValidPackageDuration,
    calcEndDate,
};

const { zonedLocalDateTimeUtc } = require("../../utils/scheduleTime");
const { CAIRO_ZONE } = require("../../utils/revenueUtils");
const { weekdayOfKey } = require("../bi/time");

/**
 * Status of a clock-in against the person's shift that day. Within the grace
 * period they are on time; past it, every minute since the start counts as late.
 */
function arrivalStatus(shift, date, clockIn) {
    const day = date >= (shift?.startsOn || "9999")
        ? shift.days.find((d) => d.weekday === weekdayOfKey(date, CAIRO_ZONE))
        : null;
    if (!day) return { status: "present", lateMinutes: 0 };
    const minutes = Math.floor((new Date(clockIn) - zonedLocalDateTimeUtc(date, day.start, CAIRO_ZONE)) / 60000);
    return minutes > (shift.graceMinutes || 0)
        ? { status: "late", lateMinutes: minutes }
        : { status: "present", lateMinutes: 0 };
}

module.exports = { arrivalStatus };

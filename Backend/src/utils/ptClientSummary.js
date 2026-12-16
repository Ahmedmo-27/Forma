const { activePtSubscription, ptPeriods } = require("./coachingAccess");
const { ptSessionsLeft } = require("./checkInOptions");

const LOW_SESSIONS = 2;
const ENDING_DAYS = 7;

/**
 * One row of the "PT Clients" table on a coach's profile, or null when the member never had PT.
 *   completed: no sessions left.  expired: sessions left but the PT period is over.  active: anything else.
 *   low: active with 2 sessions or fewer left.  ending: active and the period ends within 7 days.
 * Needs PT_MEMBER_FIELDS, PT_sessions, used_PT_sessions, PT_sessions_expDate and userlog (type, createdAt).
 */
function ptClientSummary(member, now = new Date()) {
    const period = activePtSubscription(member, now) || ptPeriods(member).at(-1) || null;
    const total = Number(member.PT_sessions) || 0;
    if (!period && total <= 0) return null;

    const endDate = period?.endDate || member.PT_sessions_expDate || null;
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    let status = "active";
    const left = ptSessionsLeft(member);
    if (left === 0) status = "completed";
    else if (endDate && new Date(endDate) < today) status = "expired";

    let lastSessionAt = null;
    for (const log of member.userlog || []) {
        if (log.type !== "pt-session" || !log.createdAt) continue;
        if (!lastSessionAt || new Date(log.createdAt) > new Date(lastSessionAt)) lastSessionAt = log.createdAt;
    }

    // Sessions with no purchase on record (a promotion gift, old data) have no known type.
    let type = null;
    if (period) type = period.source === "pt" && Number(period.pricePaid) > 0 ? "paid" : "free";

    const active = status === "active";
    const endingLimit = new Date(today);
    endingLimit.setDate(endingLimit.getDate() + ENDING_DAYS + 1);
    return {
        status, type, endDate, lastSessionAt,
        low: active && left <= LOW_SESSIONS,
        ending: Boolean(active && endDate && new Date(endDate) < endingLimit),
    };
}

module.exports = { ptClientSummary };

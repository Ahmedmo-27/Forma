const {
    findActiveSubscriptions,
    subscriptionActivityType,
    isSessionPackage,
    subscriptionSessionLimit,
    subscriptionSessionsLeft,
} = require("./subscriptionUtils");
const { isMemberRestricted } = require("./memberRestriction");
const { subscriptionUsableAtLocation } = require("./packageLocationEligibility");
const {
    includesOpenGym,
    opensAllSessions,
    hasSessionPool,
    hasSessionCreditQuota,
    sessionCreditsLeft,
    sessionCreditLimit,
    opensSessionIds,
    opensCategoryIds,
    sessionAllocations,
    UNLIMITED_SESSION_CREDITS,
} = require("./sessionPackageUtils");

const MEMBERSHIP_ACTIVITY_TYPES = [
    "gym",
    "crossfit",
    "box",
    "mma",
    "kickboxing",
    "calisthenics",
];
const CHECK_IN_TYPES = [...MEMBERSHIP_ACTIVITY_TYPES, "pt", "session"];
const COACH_ROLES = ["Coach", "Head Coach"];

/** Activity type, "pt", or "session". Anything else (including missing) returns null. */
function normalizeCheckInType(value) {
    const key = String(value ?? "").trim().toLowerCase();
    return CHECK_IN_TYPES.includes(key) ? key : null;
}

function isMembershipCheckInType(type) {
    return MEMBERSHIP_ACTIVITY_TYPES.includes(type);
}

function ptSessionsLeft(member) {
    return Math.max(0, (Number(member?.PT_sessions) || 0) - (Number(member?.used_PT_sessions) || 0));
}

function defaultDayStart(now) {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    return day;
}

function sessionOptionFromSub(sub) {
    if (!hasSessionPool(sub) || !hasSessionCreditQuota(sub)) return null;
    const limit = sessionCreditLimit(sub);
    const left = sessionCreditsLeft(sub);
    return {
        packageName: sub.packageSnapshot?.name
            || (sub.package && typeof sub.package === "object" ? sub.package.name : null)
            || null,
        endsAt: sub.endDate || null,
        opensAllSessions: opensAllSessions(sub),
        opensSessionIds: opensSessionIds(sub),
        opensCategoryIds: opensCategoryIds(sub),
        sessionCredits: limit >= UNLIMITED_SESSION_CREDITS ? null : limit,
        sessionCreditsLeft: limit >= UNLIMITED_SESSION_CREDITS ? null : left,
        unlimitedSessions: limit >= UNLIMITED_SESSION_CREDITS,
        sessionAllocations: sessionAllocations(sub),
        sessionAllocationUsed: (sub.sessionAllocationUsed || []).map((r) => ({ refId: String(r.refId), used: Number(r.used) || 0 })),
    };
}

/**
 * Active subscriptions whose package may be used at the desk branch. Members are not tied
 * to a branch; a package limited to some branches only works there. No branch = no limit.
 */
function activeSubscriptionsAtLocation(member, now = new Date(), locationId = null) {
    return findActiveSubscriptions(member?.subscriptions, now)
        .filter((sub) => subscriptionUsableAtLocation(sub, locationId));
}

/** One entry per active membership category that still includes open-gym access. */
function activePackageOptions(member, now = new Date(), locationId = null) {
    if (!member?.isMember) return [];
    const byType = new Map();
    for (const sub of activeSubscriptionsAtLocation(member, now, locationId)) {
        if (!includesOpenGym(sub)) continue;
        const activityType = subscriptionActivityType(sub);
        if (byType.has(activityType)) continue;
        const sessionBased = isSessionPackage(sub);
        const sessionLimit = sessionBased ? subscriptionSessionLimit(sub) : 0;
        const sessionsUsed = sessionBased ? (Number(sub.sessionsUsed) || 0) : 0;
        const sessionsLeft = sessionBased ? subscriptionSessionsLeft(sub) : null;
        byType.set(activityType, {
            activityType,
            packageName: sub.packageSnapshot?.name || (sub.package && typeof sub.package === "object" ? sub.package.name : null) || null,
            endsAt: sub.endDate || null,
            accessType: sessionBased ? "sessions" : "unlimited",
            sessionLimit,
            sessionsUsed,
            sessionsLeft,
            includesOpenGym: true,
            hasSessions: hasSessionPool(sub),
        });
    }
    return [...byType.values()];
}

/** Active session-capable packages (may or may not also include open gym). */
function activeSessionPackageOptions(member, now = new Date(), locationId = null) {
    if (!member?.isMember) return [];
    const out = [];
    for (const sub of activeSubscriptionsAtLocation(member, now, locationId)) {
        const option = sessionOptionFromSub(sub);
        if (option) out.push(option);
    }
    return out;
}

/** Ordered check-in keys the desk may pick: membership activity types, session, then pt. */
function checkInChoiceKeys(options) {
    const keys = (options?.packages || []).map((pkg) => pkg.activityType);
    if (options?.session) keys.push("session");
    if (options?.pt) keys.push("pt");
    return keys;
}

/**
 * What a member can be checked in for right now.
 * packages = open-gym membership categories. session = any package with session credits.
 * pt = an active PT pack with sessions left.
 */
function checkInOptions(member, { now = new Date(), dayStart, ptEnabled = true, sessionsEnabled = false, locationId = null } = {}) {
    if (!member || isMemberRestricted(member)) {
        return {
            gym: false,
            pt: false,
            session: false,
            packages: [],
            sessionPackages: [],
            ptSessionsLeft: ptSessionsLeft(member),
        };
    }
    const packages = activePackageOptions(member, now, locationId);
    const sessionPackages = sessionsEnabled ? activeSessionPackageOptions(member, now, locationId) : [];
    const gym = packages.length > 0;
    const sessionChoice = sessionPackages.length > 0;
    const exp = member.PT_sessions_expDate ? new Date(member.PT_sessions_expDate) : null;
    const ptExpired = Boolean(exp && !Number.isNaN(exp.getTime()) && exp < (dayStart || defaultDayStart(now)));
    const pt = Boolean(
        ptEnabled
        && member.couch_subscription_status === "active"
        && ptSessionsLeft(member) > 0
        && !ptExpired,
    );
    return {
        gym,
        pt,
        session: sessionChoice,
        packages,
        sessionPackages,
        ptSessionsLeft: ptSessionsLeft(member),
        ptExpired,
    };
}

module.exports = {
    CHECK_IN_TYPES,
    MEMBERSHIP_ACTIVITY_TYPES,
    COACH_ROLES,
    normalizeCheckInType,
    isMembershipCheckInType,
    ptSessionsLeft,
    activeSubscriptionsAtLocation,
    activePackageOptions,
    activeSessionPackageOptions,
    checkInChoiceKeys,
    checkInOptions,
};

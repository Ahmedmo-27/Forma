const {
    findActiveSubscriptions,
    subscriptionActivityType,
    isSessionPackage,
    subscriptionSessionLimit,
    subscriptionSessionsLeft,
} = require("./subscriptionUtils");
const { isMemberRestricted } = require("./memberRestriction");
const {
    includesOpenGym,
    opensAllClasses,
    hasClassPool,
    hasClassCreditQuota,
    classCreditsLeft,
    classCreditLimit,
    opensClassIds,
    opensCategoryIds,
    UNLIMITED_CLASS_CREDITS,
} = require("./classPackageUtils");

const MEMBERSHIP_ACTIVITY_TYPES = [
    "gym",
    "crossfit",
    "box",
    "mma",
    "kickboxing",
    "calisthenics",
];
const CHECK_IN_TYPES = [...MEMBERSHIP_ACTIVITY_TYPES, "pt", "class"];
const COACH_ROLES = ["Coach", "Head Coach"];

/** Activity type, "pt", or "class". Anything else (including missing) returns null. */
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

function classOptionFromSub(sub) {
    if (!hasClassPool(sub) || !hasClassCreditQuota(sub)) return null;
    const limit = classCreditLimit(sub);
    const left = classCreditsLeft(sub);
    return {
        packageName: sub.packageSnapshot?.name
            || (sub.package && typeof sub.package === "object" ? sub.package.name : null)
            || null,
        endsAt: sub.endDate || null,
        opensAllClasses: opensAllClasses(sub),
        opensClassIds: opensClassIds(sub),
        opensCategoryIds: opensCategoryIds(sub),
        classCredits: limit >= UNLIMITED_CLASS_CREDITS ? null : limit,
        classCreditsLeft: limit >= UNLIMITED_CLASS_CREDITS ? null : left,
        unlimitedClasses: limit >= UNLIMITED_CLASS_CREDITS,
    };
}

/** One entry per active membership category that still includes open-gym access. */
function activePackageOptions(member, now = new Date()) {
    if (!member?.isMember) return [];
    const byType = new Map();
    for (const sub of findActiveSubscriptions(member.subscriptions, now)) {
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
            hasClasses: hasClassPool(sub),
        });
    }
    return [...byType.values()];
}

/** Active class-capable packages (may or may not also include open gym). */
function activeClassPackageOptions(member, now = new Date()) {
    if (!member?.isMember) return [];
    const out = [];
    for (const sub of findActiveSubscriptions(member.subscriptions, now)) {
        const option = classOptionFromSub(sub);
        if (option) out.push(option);
    }
    return out;
}

/** Ordered check-in keys the desk may pick: membership activity types, class, then pt. */
function checkInChoiceKeys(options) {
    const keys = (options?.packages || []).map((pkg) => pkg.activityType);
    if (options?.class) keys.push("class");
    if (options?.pt) keys.push("pt");
    return keys;
}

/**
 * What a member can be checked in for right now.
 * packages = open-gym membership categories. class = any package with class credits.
 * pt = an active PT pack with sessions left.
 */
function checkInOptions(member, { now = new Date(), dayStart, ptEnabled = true, classesEnabled = false } = {}) {
    if (!member || isMemberRestricted(member)) {
        return {
            gym: false,
            pt: false,
            class: false,
            packages: [],
            classPackages: [],
            ptSessionsLeft: ptSessionsLeft(member),
        };
    }
    const packages = activePackageOptions(member, now);
    const classPackages = classesEnabled ? activeClassPackageOptions(member, now) : [];
    const gym = packages.length > 0;
    const classChoice = classPackages.length > 0;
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
        class: classChoice,
        packages,
        classPackages,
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
    activePackageOptions,
    activeClassPackageOptions,
    checkInChoiceKeys,
    checkInOptions,
};

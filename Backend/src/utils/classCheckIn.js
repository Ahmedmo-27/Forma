/**
 * Per-class check-in rules: who may check members into a scheduled class
 * (SessionSlot), when, and whether a member's package lets them in.
 *
 * The eligibility check runs on the member document so the subscription it
 * picks is the one the caller burns a session credit on.
 */
const { checkInDeniedPayload } = require("./memberRestriction");
const { isClosedSubscription } = require("./subscriptionUtils");
const { frozenPackage, extendForFreeze } = require("./memberFreeze");
const { packageOpensSession, hasSessionCreditQuota, sessionCreditsLeftFor, sessionCreditLimit, UNLIMITED_SESSION_CREDITS } = require("./sessionPackageUtils");
const { subscriptionUsableAtLocation } = require("./packageLocationEligibility");
const { COACH_ROLES } = require("./checkInOptions");

const MINUTE = 60 * 1000;
// Coaches run the check-in from inside their class: the roster opens shortly
// before the class starts and closes shortly after it ends.
const COACH_OPENS_BEFORE_MS = 30 * MINUTE;
const COACH_CLOSES_AFTER_MS = 30 * MINUTE;
// Front desk and managers may also check people in earlier (arrivals before
// the class) and later the same day (catching up the roster).
const STAFF_OPENS_BEFORE_MS = 2 * 60 * MINUTE;
const STAFF_CLOSES_AFTER_MS = 6 * 60 * MINUTE;

function idOf(value) {
    if (!value) return "";
    return String(value._id || value);
}

function isCoach(user) {
    return COACH_ROLES.includes(user?.role);
}

/** Coach ids assigned to the slot, as strings. */
function slotCoachIds(slot) {
    return (slot?.coachIds || []).map(idOf).filter(Boolean);
}

/**
 * Whether this user may run check-in for this slot at all (ignores time).
 * A Coach only for classes they are assigned to; a Head Coach and desk staff
 * for any class.
 */
function canManageSlotRoster(user, slot) {
    if (!user || !slot) return false;
    if (user.role === "Coach") return slotCoachIds(slot).includes(String(user.id || user._id));
    return true;
}

/** Check-in window for this user on this slot. */
function checkInWindow(user, slot) {
    const start = new Date(slot.startAt).getTime();
    const end = new Date(slot.endAt).getTime();
    const coach = isCoach(user);
    return {
        opensAt: new Date(start - (coach ? COACH_OPENS_BEFORE_MS : STAFF_OPENS_BEFORE_MS)),
        closesAt: new Date(end + (coach ? COACH_CLOSES_AFTER_MS : STAFF_CLOSES_AFTER_MS)),
    };
}

/**
 * Whether check-in for the slot is open now for this user.
 * Returns { ok, code, message, opensAt, closesAt }.
 */
function slotCheckInState(user, slot, now = new Date()) {
    const { opensAt, closesAt } = checkInWindow(user, slot);
    const base = { opensAt, closesAt };
    if (slot.status === "cancelled") {
        return { ...base, ok: false, code: "CLASS_CANCELLED", message: "This class was cancelled" };
    }
    if (!canManageSlotRoster(user, slot)) {
        return { ...base, ok: false, code: "NOT_CLASS_COACH", message: "You can only check members into your own classes" };
    }
    if (now < opensAt) {
        return { ...base, ok: false, code: "CLASS_CHECKIN_NOT_OPEN", message: "Check-in for this class hasn't opened yet" };
    }
    if (now > closesAt) {
        return { ...base, ok: false, code: "CLASS_CHECKIN_CLOSED", message: "Check-in for this class has closed" };
    }
    return { ...base, ok: true };
}

function isOnRoster(slot, memberId) {
    const needle = idOf(memberId);
    return (slot?.attendees || []).some((a) => a.memberId && idOf(a.memberId) === needle);
}

function subscriptionPackageName(sub) {
    return sub?.packageSnapshot?.name
        || (sub?.package && typeof sub.package === "object" ? sub.package.name : "")
        || "";
}

function datedNow(sub, now) {
    if (!sub?.startDate || !sub?.endDate) return false;
    return new Date(sub.startDate) <= now && new Date(sub.endDate) > now;
}

/**
 * Seats taken on the slot, not counting the member's own app booking (that
 * seat turns into their attendee row).
 */
function seatsTaken(slot, { hasOwnBooking = false } = {}) {
    const taken = (slot?.attendees || []).length + (Number(slot?.bookedCount) || 0);
    return Math.max(0, taken - (hasOwnBooking ? 1 : 0));
}

/**
 * Decide whether a member can be checked into a class right now.
 *
 * Checks, in order: member restrictions (blocked / suspended / payment
 * overdue), already checked in, a package that opens this session (or its
 * category) and covers today, the package being usable at the class's
 * branch, session credits left, and a free seat.
 *
 * Returns { ok, code, message, subscription, packageName, creditsLeft,
 * willEndFreeze }. `subscription` is the subdocument to burn a credit on.
 * `paidDropIn`: their booking on this class is a paid drop-in, so no package is needed.
 */
function evaluateClassEligibility({ member, slot, session, now = new Date(), hasOwnBooking = false, paidDropIn = false }) {
    const deny = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });
    if (!member) return deny("MEMBER_NOT_FOUND", "Member not found");

    const restriction = checkInDeniedPayload(member, now);
    if (restriction) {
        return deny(restriction.code || "CHECKIN_DENIED", restriction.message, restriction.details ? { details: restriction.details } : {});
    }

    if (isOnRoster(slot, member._id)) {
        return deny("ALREADY_CHECKED_IN", "This member is already checked into this class");
    }

    if (paidDropIn) return { ok: true, code: "PAID_DROP_IN", message: "Drop-in, paid" };

    const sessionId = idOf(session?._id || slot.sessionId);
    const categoryId = session?.categoryId || null;
    const subs = (member.subscriptions || []).filter((sub) => sub && !isClosedSubscription(sub));
    const opening = subs.filter((sub) => packageOpensSession(sub, sessionId, categoryId));

    if (!opening.length) {
        // A session package that used its last credit is closed as "completed".
        const usedUp = (member.subscriptions || []).some((sub) => sub?.subscriptionStatus === "completed"
            && !sub.refunded && !sub.cancelled
            && datedNow(sub, now)
            && packageOpensSession(sub, sessionId, categoryId));
        return usedUp
            ? deny("NO_SESSION_CREDITS", "This member has no class sessions left on their package")
            : deny("NO_PACKAGE_FOR_CLASS", "This member has no package that includes this class");
    }

    const current = opening.filter((sub) => datedNow(sub, now));
    if (!current.length) {
        const upcoming = opening.some((sub) => sub.startDate && new Date(sub.startDate) > now);
        return upcoming
            ? deny("PACKAGE_NOT_STARTED", "This member's package for this class hasn't started yet")
            : deny("PACKAGE_EXPIRED", "This member's package for this class has expired");
    }

    const atBranch = current.filter((sub) => subscriptionUsableAtLocation(sub, slot.locationId));
    if (!atBranch.length) {
        return deny("PACKAGE_NOT_VALID_AT_BRANCH", "This member's package can't be used at this class's branch");
    }

    // Latest purchase first, matching the front-desk check-in.
    let subscription = null;
    for (let i = atBranch.length - 1; i >= 0; i -= 1) {
        if (hasSessionCreditQuota(atBranch[i], sessionId, categoryId)) {
            subscription = atBranch[i];
            break;
        }
    }
    if (!subscription) {
        return deny("NO_SESSION_CREDITS", "This member has no class sessions left on their package");
    }

    const capacity = Number(slot.capacity) || 0;
    if (capacity > 0 && seatsTaken(slot, { hasOwnBooking }) >= capacity) {
        return deny("CLASS_FULL", "This class is full");
    }

    const limit = sessionCreditLimit(subscription);
    return {
        ok: true,
        code: "ELIGIBLE",
        message: "Eligible",
        subscription,
        packageName: subscriptionPackageName(subscription),
        creditsLeft: limit < UNLIMITED_SESSION_CREDITS ? sessionCreditsLeftFor(subscription, sessionId, categoryId) : null,
        willEndFreeze: member.status === "frozen",
    };
}

/**
 * Which scheduled class a member means when they scan a class's code.
 * `slots`: that class's slots whose check-in is open now. `bookedIds`: slot ids
 * where they hold a seat. `usable(slot)`: their package works at its branch.
 *
 * Their booked slot wins, then the one starting closest to now. Someone already
 * checked into a slot that hasn't ended gets that slot back, so scanning twice
 * can't use a second credit on the next one.
 * Returns { slot } or { ambiguous: true } when it could be more than one branch.
 */
function pickScannedSlot({ slots, memberId, bookedIds = new Set(), usable = () => true, now = new Date() }) {
    const closest = (list) => list.slice().sort((a, b) =>
        Math.abs(new Date(a.startAt) - now) - Math.abs(new Date(b.startAt) - now))[0];
    const attended = slots.filter((s) => isOnRoster(s, memberId));
    const free = slots.filter((s) => !isOnRoster(s, memberId));

    const booked = free.filter((s) => bookedIds.has(idOf(s)));
    if (booked.length) return { slot: closest(booked) };
    const running = attended.filter((s) => now <= new Date(s.endAt));
    if (running.length) return { slot: closest(running) };
    if (!free.length) return { slot: closest(attended) };

    const open = free.filter(usable);
    const pool = open.length ? open : free;
    if (new Set(pool.map((s) => idOf(s.locationId))).size > 1) return { ambiguous: true };
    return { slot: closest(pool) };
}

/** Plain JSON shape of an eligibility verdict (no subdocuments). */
function eligibilityView(result) {
    if (!result) return null;
    return {
        ok: Boolean(result.ok),
        code: result.code,
        message: result.message,
        packageName: result.packageName || null,
        creditsLeft: result.creditsLeft ?? null,
        willEndFreeze: Boolean(result.willEndFreeze),
        ...(result.details ? { details: result.details } : {}),
    };
}

/**
 * End an active freeze when a frozen member checks in, extending the
 * subscription by the days actually frozen (the end date never moved while
 * frozen; the scheduled unfreeze adds the full freeze the same way).
 * Used by gym, session and class check-in.
 * Returns { expired: true } when the subscription turns out to be over.
 */
function endFreezeOnCheckIn(member, currentSub, userId, now = new Date(), label = "session check-in") {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    if (member.status === "frozen") {
        const activeFreeze = member.freeze
            ?.slice().reverse()
            .find((f) => new Date(f.endDate) > today);
        if (activeFreeze) {
            const freezeStart = new Date(activeFreeze.startDate);
            freezeStart.setHours(0, 0, 0, 0);
            const actualFrozenDays = Math.max(0, Math.ceil((today - freezeStart) / 86400000));
            activeFreeze.endDate = today;
            activeFreeze.endedBy = userId;
            const previousDays = (member.freeze || [])
                .filter((f) => f !== activeFreeze)
                .reduce((sum, f) => sum + Math.ceil(
                    (new Date(f.endDate) - new Date(f.startDate)) / 86400000
                ), 0);
            member.freezeDaysUsed = previousDays + actualFrozenDays;
            extendForFreeze(currentSub, actualFrozenDays, now);
            member.userlog.push({
                type: "other",
                text: `Freeze ended early on ${label}. Actual freeze: ${actualFrozenDays} day(s). Subscription extended by ${actualFrozenDays} day(s).`,
                createdBy: userId,
            });
        }
        if (currentSub && new Date(currentSub.endDate) < now) {
            member.status = "expired";
            return { expired: true };
        }
        member.status = "active";
    } else if (member.status === "expired") {
        member.status = "active";
    }
    return { expired: false };
}

/**
 * Call before picking a package. A frozen member's package may have passed its
 * end date during the freeze; ending the freeze first gives that package its
 * frozen days back, so the package lookup that follows finds it active.
 * The package extended is the one that was active when the freeze started.
 * Returns { expired: true } when it is over even with the frozen days added.
 */
function resumeFrozenMember(member, userId, now = new Date(), label = "check-in") {
    if (member.status !== "frozen") return { expired: false };
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const activeFreeze = (member.freeze || []).slice().reverse().find((f) => new Date(f.endDate) > today);
    return endFreezeOnCheckIn(member, frozenPackage(member, activeFreeze), userId, now, label);
}

module.exports = {
    COACH_OPENS_BEFORE_MS,
    COACH_CLOSES_AFTER_MS,
    STAFF_OPENS_BEFORE_MS,
    STAFF_CLOSES_AFTER_MS,
    isCoach,
    canManageSlotRoster,
    checkInWindow,
    slotCheckInState,
    isOnRoster,
    seatsTaken,
    evaluateClassEligibility,
    pickScannedSlot,
    eligibilityView,
    endFreezeOnCheckIn,
    resumeFrozenMember,
    subscriptionPackageName,
};

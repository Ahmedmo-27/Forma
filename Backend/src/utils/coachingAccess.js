/**
 * Who may see and change a member's coaching data: workout plans, nutrition plans and body progress.
 * This is the single place the rule lives (docs/COACHING_PLANS_PLAN.md §4). Every coaching route calls it.
 *
 *   Role                       view   edit plans                     hide / unhide
 *   Coach (the member's        yes    only while a PT period is      yes, also after PT ends
 *   current_couch)                    active
 *   Coach (anyone else)        no     no                             no
 *   Head Coach                 yes    same PT rule, any member       yes
 *   Owner, General Manager     yes    no                             no
 *   Everyone else              no     no                             no
 *
 * "Allow plans without active PT" (a gym setting, passed as `allowWithoutActivePt`) lifts the PT rule for
 * editing. Hiding and unhiding never need an active PT period: that is what a coach does after it ends.
 *
 * Old plans keep their `coachId`. After a transfer the new coach sees the full history because they are now
 * `current_couch`. The previous coach loses access.
 *
 * Pure function: pass the member with PT_MEMBER_FIELDS loaded (current_couch, pt_subscriptions and the membership
 * fields that say whether a package includes PT sessions).
 */

const { isClosedSubscription } = require("./subscriptionUtils");

const COACH = "Coach";
const HEAD_COACH = "Head Coach";
const VIEW_ONLY_ROLES = new Set(["Owner", "General Manager"]);

function idOf(value) {
    if (value == null) return null;
    return String(value._id || value);
}

function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
}

/**
 * Every PT period the member has had, oldest first, from two sources:
 *   - "pt":      a standalone PT purchase (Member.pt_subscriptions); refunded ones are skipped.
 *   - "package": a membership whose package includes PT sessions (packageSnapshot.free_pt_sessions > 0);
 *                refunded, cancelled and completed memberships are skipped.
 * Each period: { _id, source, startDate, endDate, sessions, packageName }.
 */
function ptPeriods(member) {
    const periods = [];
    for (const pt of member?.pt_subscriptions || []) {
        if (!pt || pt.refunded || Number(pt.refundAmount) > 0 || !pt.startDate || !pt.endDate) continue;
        periods.push({ ...pt, source: "pt" });
    }
    for (const sub of member?.subscriptions || []) {
        const sessions = Number(sub?.packageSnapshot?.free_pt_sessions) || 0;
        if (!sub || sessions <= 0 || !sub.startDate || !sub.endDate || isClosedSubscription(sub)) continue;
        periods.push({
            _id: sub._id,
            source: "package",
            startDate: sub.startDate,
            endDate: sub.endDate,
            sessions,
            packageName: sub.packageSnapshot?.name || null,
        });
    }
    return periods.sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
}

/**
 * The PT period in force on `now`, or null: a PT purchase or a membership whose package includes PT sessions
 * (see ptPeriods). A period counts through the whole of its end date. When periods overlap (an early renewal,
 * or a PT purchase on top of a package with PT), the one that ends last wins.
 */
function activePtSubscription(member, now = new Date()) {
    const today = startOfDay(now).getTime();
    let best = null;
    for (const period of ptPeriods(member)) {
        const start = startOfDay(period.startDate).getTime();
        const end = startOfDay(period.endDate).getTime();
        if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
        if (start <= today && today <= end) {
            if (!best || new Date(period.endDate) > new Date(best.endDate)) best = period;
        }
    }
    return best;
}

/** The most recent PT period that has started, active or not. Plans link to it for the auto-hide job. */
function latestPtSubscription(member, now = new Date()) {
    const today = startOfDay(now).getTime();
    let best = null;
    for (const period of ptPeriods(member)) {
        if (startOfDay(period.startDate).getTime() > today) continue;
        if (!best || new Date(period.startDate) > new Date(best.startDate)) best = period;
    }
    return best;
}

/**
 * Mongo filter for the body measurements staff may read of these members (with PT_MEMBER_FIELDS loaded): an entry a
 * member logged for themselves without PT stays theirs until a PT period is active (owner rule, 2026-12-17).
 */
function staffMeasurementFilter(members, now = new Date()) {
    const withPt = members.filter((m) => activePtSubscription(m, now)).map((m) => m._id);
    return { $or: [{ selfLogged: { $ne: true } }, { memberId: { $in: withPt } }] };
}

/** Mongo fields a member query must select for these helpers. */
const PT_MEMBER_FIELDS = "current_couch pt_subscriptions subscriptions._id subscriptions.startDate subscriptions.endDate subscriptions.packageSnapshot.free_pt_sessions subscriptions.packageSnapshot.name subscriptions.refundAmount subscriptions.refunded subscriptions.cancelled subscriptions.subscriptionStatus";

/** Mongo filter for members who have ever had a PT period (either source). Narrow further in code. */
const HAS_PT_FILTER = { $or: [{ "pt_subscriptions.0": { $exists: true } }, { "subscriptions.packageSnapshot.free_pt_sessions": { $gt: 0 } }] };

/**
 * @param {{ id?: string, _id?: string, role: string }} user  req.user (it has `id`, not `_id`)
 * @param {object} member                                     needs current_couch and pt_subscriptions
 * @param {object} [options]
 * @param {Date}    [options.now]
 * @param {boolean} [options.allowWithoutActivePt]  the gym lets coaches edit plans without an active PT period
 * @returns {{
 *   canView: boolean, canEdit: boolean, canToggleVisibility: boolean,
 *   isAssignedCoach: boolean, activePt: object|null,
 *   reason: null | "not_coaching_role" | "not_assigned_coach" | "no_active_pt" | "view_only_role"
 * }}
 * `reason` explains why editing is refused (null when it's allowed).
 */
function canCoachMember(user, member, options = {}) {
    const { now = new Date(), allowWithoutActivePt = false } = options;
    const role = user?.role;
    const userId = idOf(user?.id || user?._id);
    const isAssignedCoach = Boolean(userId) && idOf(member?.current_couch) === userId;
    const activePt = activePtSubscription(member, now);
    const ptOk = Boolean(activePt) || allowWithoutActivePt;

    const result = {
        canView: false,
        canEdit: false,
        canToggleVisibility: false,
        isAssignedCoach,
        activePt,
        reason: null,
    };

    if (role === HEAD_COACH) {
        // Owner rule (2026-12-11): the Head Coach may change any member's plans at any time, PT or not.
        result.canView = true;
        result.canToggleVisibility = true;
        result.canEdit = true;
        return result;
    }
    if (role === COACH && isAssignedCoach) {
        result.canView = true;
        result.canToggleVisibility = true;
        result.canEdit = ptOk;
        result.reason = ptOk ? null : "no_active_pt";
        return result;
    }
    if (role === COACH) {
        result.reason = "not_assigned_coach";
        return result;
    }
    if (VIEW_ONLY_ROLES.has(role)) {
        result.canView = true;
        result.reason = "view_only_role";
        return result;
    }
    result.reason = "not_coaching_role";
    return result;
}

const REFUSAL_MESSAGES = {
    not_coaching_role: "Only coaches can open coaching plans",
    not_assigned_coach: "This member is not your PT client",
    no_active_pt: "This member has no active PT period. Plans can be hidden or unhidden, but not changed",
    view_only_role: "You can view coaching plans but not change them",
};

/**
 * Throws a 403 error (with `code`) unless the user may do `action` ("view" | "edit" | "visibility").
 * Returns the access result so the caller can use `activePt`.
 */
function assertCoachAccess(user, member, action, options) {
    const flag = { view: "canView", edit: "canEdit", visibility: "canToggleVisibility" }[action];
    if (!flag) throw new Error(`Unknown coaching action: ${action}`);
    const access = canCoachMember(user, member, options);
    const allowed = access[flag];
    if (!allowed) {
        const reason = !access.canView ? (access.reason || "not_coaching_role") : access.reason || "view_only_role";
        const err = new Error(REFUSAL_MESSAGES[reason] || "Not allowed");
        err.status = 403;
        err.code = `COACHING_${reason.toUpperCase()}`;
        throw err;
    }
    return access;
}

module.exports = {
    canCoachMember,
    assertCoachAccess,
    activePtSubscription,
    latestPtSubscription,
    ptPeriods,
    staffMeasurementFilter,
    PT_MEMBER_FIELDS,
    HAS_PT_FILTER,
    REFUSAL_MESSAGES,
};

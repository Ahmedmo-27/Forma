/**
 * Freeze a member's active package. Shared by the staff freeze action
 * (PATCH /members/:id/freeze) and approved freeze requests from the member app,
 * so both follow the same limits and shared-package rules.
 */
const { currentPackageSubscription, findActiveSubscription, latestOpenSubscription } = require("./subscriptionUtils");
const { resolveSubscriptionPackage } = require("./packageSnapshot");
const { debitSharedFreezeDays } = require("./sharedPackageUtils");

class FreezeError extends Error {
    constructor(status, message, code = "FREEZE_REFUSED") {
        super(message);
        this.statusCode = status;
        this.code = code;
    }
}

/** Purchased terms of the package that covers right now, or null. */
function currentPackageTerms(member) {
    const current = currentPackageSubscription(member?.subscriptions);
    if (!current) return null;
    return resolveSubscriptionPackage(current);
}

/** Days remaining on the member's own freeze allowance (shared packages excluded). */
function freezeDaysLeft(member) {
    const allowed = Number(currentPackageTerms(member)?.freezeLimitDays) || 0;
    return Math.max(0, allowed - (Number(member?.freezeDaysUsed) || 0));
}

/**
 * Adds a freeze to `member` (a Member document) and debits the freeze days.
 * Does not save. Throws FreezeError (statusCode 400/403) when refused.
 *
 * @returns {{ start: Date, end: Date, requestedDays: number, allowedDays: number }}
 */
async function applyMemberFreeze(member, { startDate, endDate, createdBy, now = new Date() }) {
    if (!startDate || !endDate) throw new FreezeError(400, "startDate and endDate are required");
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        throw new FreezeError(400, "Enter valid freeze dates");
    }
    if (end <= start) throw new FreezeError(400, "endDate must be after startDate");

    if (member.status !== "active") {
        throw new FreezeError(400, `Cannot freeze — member status is "${member.status}"`, "MEMBER_NOT_ACTIVE");
    }
    if (member.isBlocked) throw new FreezeError(403, "Cannot freeze — member is blocked", "MEMBER_BLOCKED");

    const currentPkg = currentPackageTerms(member);
    const allowedDays = currentPkg?.freezeLimitDays || 0;
    const requestedDays = Math.ceil((end - start) / 86400000);
    const currentSub = currentPackageSubscription(member.subscriptions);

    // Same order as before the refactor: the freeze and status are set first,
    // because the shared-package debit mirrors "frozen" onto the partners.
    member.freeze.push({ startDate: start, endDate: end, createdBy });

    // Frozen now only if the freeze starts today or earlier; a future freeze
    // leaves the member active until it begins (the freeze job flips it).
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const startDay = new Date(start);
    startDay.setHours(0, 0, 0, 0);
    if (startDay <= today) member.status = "frozen";

    // On refusal the member document is left changed in memory: callers must not save it.
    let sharedFreeze;
    try {
        sharedFreeze = await debitSharedFreezeDays(member, currentSub, requestedDays);
    } catch (freezeErr) {
        throw new FreezeError(freezeErr.statusCode || 400, freezeErr.message, "FREEZE_LIMIT");
    }
    if (!sharedFreeze.handled) {
        const remainingDays = allowedDays - member.freezeDaysUsed;
        if (requestedDays > remainingDays) {
            throw new FreezeError(400, `Freeze limit exceeded. Remaining freeze days: ${remainingDays}`, "FREEZE_LIMIT");
        }
        member.freezeDaysUsed += requestedDays;
    }

    return { start, end, requestedDays, allowedDays };
}

/**
 * The package a freeze pauses: the one active when the freeze started (what
 * applyMemberFreeze debited), else the latest open one. Null when none is open.
 */
function frozenPackage(member, freeze) {
    const subs = member?.subscriptions || [];
    const startedAt = freeze?.startDate ? new Date(freeze.startDate) : new Date();
    return findActiveSubscription(subs, startedAt) || latestOpenSubscription(subs);
}

/**
 * A package's end date does not move while frozen; when the freeze ends it is
 * pushed out by the days frozen. A save during the freeze may have stamped the
 * package expired, so it is reopened when the new end date is still ahead.
 */
function extendForFreeze(sub, frozenDays, now = new Date()) {
    if (!sub || !(frozenDays > 0)) return;
    const end = new Date(sub.endDate);
    end.setDate(end.getDate() + frozenDays);
    sub.endDate = end;
    if (sub.subscriptionStatus === "expired" && end > now) sub.subscriptionStatus = "active";
}

module.exports = { FreezeError, applyMemberFreeze, currentPackageTerms, freezeDaysLeft, frozenPackage, extendForFreeze };

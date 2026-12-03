/**
 * Member lock (manual) vs timed suspend. Both set isBlocked for access checks.
 */

function isMemberRestricted(member) {
    return Boolean(member?.isBlocked);
}

function isTimedSuspension(member) {
    return member?.restrictionType === "suspend";
}

function suspensionExpired(member, now = new Date()) {
    if (!isTimedSuspension(member) || !member.suspendedUntil) return false;
    const until = new Date(member.suspendedUntil);
    return !Number.isNaN(until.getTime()) && until <= now;
}

function clearRestrictionFields(member) {
    member.isBlocked = false;
    member.restrictionType = null;
    member.suspendedUntil = null;
    member.blockedReason = null;
    member.blockedBy = null;
    member.blockedAt = null;
}

async function maybeClearExpiredSuspension(member, { save = true } = {}) {
    if (!member || !suspensionExpired(member)) return false;
    clearRestrictionFields(member);
    if (save && typeof member.save === "function") {
        await member.save();
    }
    return true;
}

/**
 * Structured check-in denial for API responses.
 * Payment blocks include `code` + `details` for frontend errorCatalog localization.
 */
function checkInDeniedPayload(member, now = new Date()) {
    if (isMemberRestricted(member)) {
        if (isTimedSuspension(member)) {
            return {
                code: "CHECKIN_MEMBER_SUSPENDED",
                message: "Cannot check in — member is suspended",
            };
        }
        return {
            code: "CHECKIN_MEMBER_BLOCKED",
            message: "Cannot check in — member is blocked",
        };
    }

    try {
        const {
            findActivePaymentBlockedSubscription,
            paymentBlockedPayload,
        } = require("../services/billing/memberPaymentPlan");
        const blockedSub = findActivePaymentBlockedSubscription(member?.subscriptions, now);
        if (blockedSub) return paymentBlockedPayload(blockedSub, now);
    } catch (_) {
        // Helper load failure must not break check-in for unrelated members.
    }

    return null;
}

function checkInDeniedMessage(member, now = new Date()) {
    const payload = checkInDeniedPayload(member, now);
    return payload ? payload.message : null;
}

/** Express helper: send 403 with code/details when denied; returns true if a response was sent. */
function sendCheckInDenied(res, member, now = new Date()) {
    const payload = checkInDeniedPayload(member, now);
    if (!payload) return false;
    const body = { message: payload.message };
    if (payload.code) body.code = payload.code;
    if (payload.details) body.details = payload.details;
    res.status(403).json(body);
    return true;
}

module.exports = {
    isMemberRestricted,
    isTimedSuspension,
    suspensionExpired,
    clearRestrictionFields,
    maybeClearExpiredSuspension,
    checkInDeniedMessage,
    checkInDeniedPayload,
    sendCheckInDenied,
};
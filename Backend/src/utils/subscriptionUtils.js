/**
 * A refund, of any amount, voids the whole package. Cancelled and completed rows are void too.
 * Those rows do not grant access and do not hold the calendar.
 */
function isClosedSubscription(sub) {
    if (!sub) return true;
    if (Number(sub.refundAmount) > 0) return true;
    return Boolean(
        sub.refunded
        || sub.cancelled
        || sub.subscriptionStatus === "cancelled"
        || sub.subscriptionStatus === "completed"
    );
}

/**
 * Membership status rule: a member is "active" while any open package spans now,
 * whatever its position in the array. Session quota is not checked here.
 * coversNow and coveringSubscriptionMatch must stay the same rule.
 */
function coversNow(sub, now = new Date()) {
    if (isClosedSubscription(sub) || !sub.startDate || !sub.endDate) return false;
    return new Date(sub.startDate) <= now && new Date(sub.endDate) > now;
}

/** Mongo $elemMatch form of coversNow, for queries over subscriptions. */
function coveringSubscriptionMatch(now = new Date()) {
    return {
        startDate: { $lte: now },
        endDate: { $gt: now },
        refundAmount: { $not: { $gt: 0 } },
        refunded: { $ne: true },
        cancelled: { $ne: true },
        subscriptionStatus: { $nin: ["cancelled", "completed"] },
    };
}

/** active ⇄ expired from coverage. Frozen, guest and other statuses are left alone. */
function syncMembershipStatus(member, now = new Date()) {
    if (member.status !== "active" && member.status !== "expired") return;
    member.status = (member.subscriptions || []).some((s) => coversNow(s, now)) ? "active" : "expired";
}

/** Effective contract review status. Missing/legacy rows count as already accepted. */
function getReviewStatus(sub) {
    const status = sub?.reviewStatus;
    if (status === "under_review" || status === "accepted" || status === "denied") {
        return status;
    }
    return "accepted";
}

function isUnderReview(sub) {
    return getReviewStatus(sub) === "under_review";
}

/** Resolve purchase-time package terms from snapshot or populated package. */
function subscriptionPackageTerms(sub) {
    if (!sub) return null;
    if (sub.packageSnapshot && typeof sub.packageSnapshot === "object") {
        return sub.packageSnapshot;
    }
    const pkg = sub.package;
    if (pkg && typeof pkg === "object") return pkg;
    return null;
}

/** True when the subscription is a session-limited membership package. */
function isSessionPackage(sub) {
    return subscriptionPackageTerms(sub)?.accessType === "sessions";
}

function subscriptionSessionLimit(sub) {
    if (!isSessionPackage(sub)) return 0;
    return Math.max(0, Number(subscriptionPackageTerms(sub)?.sessionLimit) || 0);
}

/** Sessions remaining on a session package (0 for exhausted / non-session). */
function subscriptionSessionsLeft(sub) {
    if (!isSessionPackage(sub)) return 0;
    return Math.max(0, subscriptionSessionLimit(sub) - (Number(sub.sessionsUsed) || 0));
}

/** Unlimited packages always have access; session packages need remaining visits. */
function hasCheckInQuota(sub) {
    if (!isSessionPackage(sub)) return true;
    return subscriptionSessionsLeft(sub) > 0;
}

/**
 * Mark a still-active subscription expired when its window has passed.
 * Returns true when the document was mutated.
 */
function lazyExpireSubscription(sub, now = new Date()) {
    if (!sub || isClosedSubscription(sub)) return false;
    if (sub.subscriptionStatus && sub.subscriptionStatus !== "active") return false;
    if (!sub.endDate) return false;
    if (new Date(sub.endDate) > now) return false;
    sub.subscriptionStatus = "expired";
    return true;
}

/** Cancelled for cause: the sale stays, and the member is not entitled to a refund. */
function isForfeitedCancellation(sub) {
    if (!sub) return false;
    if (sub.refunded || Number(sub.refundAmount) > 0) return false;
    return Boolean(String(sub.cancelReason || "").trim());
}

/** The package was given to someone else. The original member is not refunded. */
function isTransferredAway(sub) {
    return Boolean(sub?.transferredTo);
}

/** Activity type frozen on the sale, falling back to a populated package or gym. */
function subscriptionActivityType(sub) {
    if (!sub) return "gym";
    const fromSnapshot = sub.packageSnapshot?.activityType;
    if (fromSnapshot) return fromSnapshot;
    const pkg = sub.package;
    if (pkg && typeof pkg === "object" && pkg.activityType) return pkg.activityType;
    return "gym";
}

/** Product-line category id (SessionCategory) for sessions packages; null for gym. */
function subscriptionCategoryId(sub) {
    if (!sub) return null;
    const fromSnapshot = sub.packageSnapshot?.categoryId;
    if (fromSnapshot != null && fromSnapshot !== "") {
        return String(fromSnapshot._id || fromSnapshot);
    }
    const pkg = sub.package;
    if (pkg && typeof pkg === "object" && pkg.categoryId != null && pkg.categoryId !== "") {
        return String(pkg.categoryId._id || pkg.categoryId);
    }
    return null;
}

function normalizeCategoryId(categoryId) {
    if (categoryId == null || categoryId === "") return null;
    return String(categoryId._id || categoryId);
}

/**
 * Match a subscription to a product line (activityType + categoryId).
 * When activityType is null/empty, all lines match. categoryId is only compared when
 * the target activityType is "sessions" (or when both sides have a category).
 */
function matchesActivityLine(sub, activityType = null, categoryId = null) {
    if (activityType == null || activityType === "") return true;
    if (subscriptionActivityType(sub) !== activityType) return false;
    if (activityType === "sessions") {
        const want = normalizeCategoryId(categoryId);
        const have = subscriptionCategoryId(sub);
        if (want == null) return true; // filter by sessions broadly
        return have === want;
    }
    return true;
}

/** @deprecated Prefer matchesActivityLine */
function matchesActivityType(sub, activityType) {
    return matchesActivityLine(sub, activityType, null);
}

/**
 * Package that should drive access limits and the profile.
 * Prefer the row that covers now. Otherwise the latest row that was not refunded or cancelled.
 */
function currentPackageSubscription(subscriptions, now = new Date(), activityType = null, categoryId = null) {
    return findActiveSubscription(subscriptions, now, activityType, categoryId)
        || latestOpenSubscription(subscriptions, activityType, categoryId);
}

/** Latest subscription that is still a real package (optionally within one activity line). */
function latestOpenSubscription(subscriptions, activityType = null, categoryId = null) {
    const list = subscriptions || [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
        if (!isClosedSubscription(list[i])) {
            if (!matchesActivityLine(list[i], activityType, categoryId)) continue;
            return list[i];
        }
    }
    return null;
}

/**
 * Find the latest subscription that is currently active (start <= now < end).
 * Refunded, cancelled, and completed rows are skipped, even when their end date is still in the future.
 * Session packages also require remaining sessions.
 * When activityType (+ optional categoryId) is set, only that product line is considered —
 * members may hold one active package per line at a time.
 */
function findActiveSubscription(subscriptions, now = new Date(), activityType = null, categoryId = null) {
    const list = subscriptions || [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const sub = list[i];
        lazyExpireSubscription(sub, now);
        if (!sub?.startDate || !sub?.endDate || isClosedSubscription(sub)) continue;
        if (!matchesActivityLine(sub, activityType, categoryId)) continue;
        if (!hasCheckInQuota(sub)) continue;
        const start = new Date(sub.startDate);
        const end = new Date(sub.endDate);
        if (start <= now && end > now) return sub;
    }
    return null;
}

/** Every subscription that currently covers now (one per category is expected). */
function findActiveSubscriptions(subscriptions, now = new Date()) {
    const list = subscriptions || [];
    const active = [];
    for (let i = 0; i < list.length; i += 1) {
        const sub = list[i];
        lazyExpireSubscription(sub, now);
        if (!sub?.startDate || !sub?.endDate || isClosedSubscription(sub)) continue;
        if (!hasCheckInQuota(sub)) continue;
        const start = new Date(sub.startDate);
        const end = new Date(sub.endDate);
        if (start <= now && end > now) active.push(sub);
    }
    return active;
}

/**
 * Compare calendar dates (ignore time-of-day).
 */
function onOrAfterCalendarDay(candidate, minimum) {
    const day = new Date(candidate);
    day.setHours(0, 0, 0, 0);
    const minDay = new Date(minimum);
    minDay.setHours(0, 0, 0, 0);
    return day >= minDay;
}

/**
 * Reject when a proposed package start overlaps an existing active subscription
 * in the same activity line (activityType + categoryId). Different lines may run concurrently.
 */
function validateNoOverlappingSubscription(
    subscriptions,
    proposedStart,
    now = new Date(),
    activityType = null,
    categoryId = null
) {
    const activeSub = findActiveSubscription(subscriptions, now, activityType, categoryId);
    if (!activeSub) return null;

    const activeEnd = new Date(activeSub.endDate);
    if (!onOrAfterCalendarDay(proposedStart, activeEnd)) {
        const line = activityType || subscriptionActivityType(activeSub);
        return `Member has an active ${line} subscription until ${activeEnd.toISOString().slice(0, 10)}. New package must start on or after that date.`;
    }

    return null;
}

/**
 * Choose the start of the next package within the same activity line.
 * A refunded or cancelled subscription does not hold the calendar.
 * An upgrade starts now and leaves the previous row untouched.
 * Active packages in other lines do not block or shift this start.
 */
function resolveNextPackageStart({
    subscriptions,
    startDate,
    upgrade = false,
    now = new Date(),
    activityType = null,
    categoryId = null,
} = {}) {
    if (upgrade) {
        return { start: new Date(now), error: null };
    }

    const currentSub = latestOpenSubscription(subscriptions, activityType, categoryId);
    const currentEndDate = currentSub?.endDate ? new Date(currentSub.endDate) : null;

    if (startDate) {
        const start = new Date(startDate);
        if (currentEndDate && currentEndDate > now) {
            const startDay = new Date(start);
            startDay.setHours(0, 0, 0, 0);
            const endDay = new Date(currentEndDate);
            endDay.setHours(0, 0, 0, 0);
            if (startDay < endDay) {
                return {
                    start: null,
                    error: `Start date must be on or after the current package end date (${currentEndDate.toISOString().slice(0, 10)})`,
                };
            }
        }
        return { start, error: null };
    }

    const start = (currentEndDate && currentEndDate > now) ? new Date(currentEndDate) : new Date(now);
    return { start, error: null };
}

/** A refund closes a still-open term at the refund time. Price fields stay as they are. */
function closeRefundedSubscription(subscription, refundedAt = new Date()) {
    if (!subscription?.endDate) return subscription;
    if (new Date(subscription.endDate) > refundedAt) {
        subscription.endDate = refundedAt;
    }
    return subscription;
}

function endOpenFreezes(member, at, userId) {
    for (const freeze of member.freeze || []) {
        if (!freeze.endedBy && new Date(freeze.endDate) > at) {
            freeze.endDate = at;
            freeze.endedBy = userId;
        }
    }
}

/**
 * After a package is voided (refund/cancel), keep coverage if another sub is still active;
 * otherwise drop to guest (sole package) or expired (had prior packages).
 */
function settleMembershipAfterPackageClose(member, now, userId) {
    if (findActiveSubscription(member.subscriptions, now)) {
        member.status = "active";
        member.isMember = true;
        return;
    }

    if ((member.subscriptions || []).length <= 1) {
        member.status = "guest";
        member.isMember = false;
    } else {
        member.status = "expired";
        member.isMember = true;
    }
    endOpenFreezes(member, now, userId);
}

module.exports = {
    findActiveSubscription,
    coversNow,
    coveringSubscriptionMatch,
    syncMembershipStatus,
    findActiveSubscriptions,
    currentPackageSubscription,
    onOrAfterCalendarDay,
    validateNoOverlappingSubscription,
    isClosedSubscription,
    getReviewStatus,
    isUnderReview,
    isForfeitedCancellation,
    isTransferredAway,
    latestOpenSubscription,
    subscriptionActivityType,
    subscriptionCategoryId,
    matchesActivityLine,
    matchesActivityType,
    resolveNextPackageStart,
    closeRefundedSubscription,
    settleMembershipAfterPackageClose,
    endOpenFreezes,
    subscriptionActivityType,
    subscriptionPackageTerms,
    isSessionPackage,
    subscriptionSessionLimit,
    subscriptionSessionsLeft,
    hasCheckInQuota,
    lazyExpireSubscription,
};

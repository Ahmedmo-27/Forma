/**
 * Putting a package on a member, shared by reception's "Add package"
 * (memberController.assignPackage, non-shared sale) and by an online card
 * payment from the member app (activatePaidPackageOrder).
 *
 * addSubscriptionToMember only changes the member document in memory; the
 * caller saves it. activatePaidPackageOrder is the whole online path: it sells
 * the catalog package at the price the member paid, starting automatically,
 * and fulfils the order. When anything needs a person (an overlapping package,
 * a pending approval, a branch rule, a shared package...) it does not activate:
 * it returns { activated: false, reason } and the order stays paid for
 * reception to add the package or refund it.
 */
const Member = require("../../models/Member");
const Package = require("../../models/Package");
const MemberOrder = require("../../models/MemberOrder");
const sequence = require("../../utils/sequence");
const { generateBarcode } = require("../../utils/barcodeHelper");
const { calcEndDate } = require("../../utils/packageDuration");
const { buildPackageSnapshot } = require("../../utils/packageSnapshot");
const { validateNoOverlappingSubscription, resolveNextPackageStart } = require("../../utils/subscriptionUtils");
const { fulfillPackagePromotions, enrichPromotionNames } = require("../../utils/packagePromotionFulfillment");
const { memberLinkedLocationIds } = require("../../utils/memberLocations");
const { packageEligibleForMemberLocations } = require("../../utils/packageLocationEligibility");
const { buildFullPaymentPlan } = require("../billing/memberPaymentPlan");
const { orderHistory } = require("./orderNumbers");

/**
 * Push a (non-shared) subscription onto the member, giving them a member ID
 * and barcode on their first package, plus the package's free PT sessions
 * and a history line. Returns the new subscription subdocument.
 */
async function addSubscriptionToMember(member, {
    packageId,
    snapshot,
    startDate,
    endDate,
    pricePaid,
    discountPercent = 0,
    paymentPlan = null,
    actorId,
    isRenewal,
    isUpgrade = false,
    startsNowOrPast,
    freePtSessions = 0,
    logText,
}) {
    const subscriptionId = await sequence.nextSubscriptionId();

    if (!member.memberId) {
        member.memberId = await sequence.nextMemberId();
        member.barcode = generateBarcode(member.memberId);
    }
    if (!member.barcode && member.memberId) {
        member.barcode = generateBarcode(member.memberId);
    }

    member.isMember = true;
    if (startsNowOrPast) member.status = "active";

    member.subscriptions.push({
        subscriptionId,
        package: packageId,
        packageSnapshot: snapshot,
        startDate,
        endDate,
        pricePaid,
        discountPercent: Number(discountPercent) || 0,
        sessionsUsed: 0,
        subscriptionStatus: "active",
        reviewStatus: "under_review",
        isRenewal: Boolean(isRenewal),
        isUpgrade: Boolean(isUpgrade),
        createdBy: actorId,
        approvedBy: actorId,
        salesManager: null,
        ...(paymentPlan ? { paymentPlan } : {}),
    });
    if (startsNowOrPast) {
        member.freezeDaysUsed = 0;
        member.invitationsUsed = 0;
    }
    member.userlog = member.userlog || [];
    if (logText) {
        member.userlog.push({ type: isRenewal ? "renewal" : "other", text: logText, createdBy: actorId });
    }
    member.PT_sessions = (member.PT_sessions || 0) + (Number(freePtSessions) || 0);
    return member.subscriptions[member.subscriptions.length - 1];
}

/** Why an online payment could not put the package on automatically. */
const ACTIVATION_PROBLEMS = Object.freeze({
    MEMBER_NOT_FOUND: "The member no longer exists.",
    MEMBER_BLOCKED: "The member is blocked.",
    PENDING_APPROVAL: "The member has a package waiting for approval.",
    PACKAGE_UNAVAILABLE: "The package is no longer offered.",
    SHARED_PACKAGE: "Shared packages need a partner, so reception must add it.",
    BRANCH_NOT_ELIGIBLE: "The package is not offered at the member's branch.",
    START_DATE: "The start date could not be worked out.",
    OVERLAP: "The member already has a package for these dates.",
    PROMOTIONS: "A gift in the package could not be given.",
    ERROR: "Something went wrong adding the package.",
});

function problem(code, detail = "") {
    return { activated: false, reason: code, message: detail || ACTIVATION_PROBLEMS[code] || ACTIVATION_PROBLEMS.ERROR };
}

/**
 * The member paid for a package order online. Sell the catalog package, full
 * payment by card, starting after any current package, and mark the order
 * fulfilled. Must run inside the tenant's context.
 *
 * @param {object} p
 * @param {object} p.order    MemberOrder (status paid, kind package)
 * @param {*}      p.actorId  User recorded as the seller (the gym owner)
 * @returns {Promise<{activated:true, order, member, subscription}|{activated:false, reason, message}>}
 */
async function activatePaidPackageOrder({ order, actorId, now = new Date() }) {
    const member = await Member.findById(order.memberId);
    if (!member) return problem("MEMBER_NOT_FOUND");
    if (member.isBlocked) return problem("MEMBER_BLOCKED");

    const PackageExceptionRequest = require("../../models/PackageExceptionRequest");
    if (await PackageExceptionRequest.exists({ member: member._id, status: "pending" })) {
        return problem("PENDING_APPROVAL");
    }

    const basePkg = await Package.findById(order.item?.refId);
    if (!basePkg || !basePkg.isActive || basePkg.hasException) return problem("PACKAGE_UNAVAILABLE");
    if (basePkg.isShared) return problem("SHARED_PACKAGE");
    if (!packageEligibleForMemberLocations(basePkg, memberLinkedLocationIds(member), member.locationId)) {
        return problem("BRANCH_NOT_ELIGIBLE");
    }

    const activityType = basePkg.activityType || "gym";
    const categoryId = activityType === "sessions" ? basePkg.categoryId || null : null;
    const resolved = resolveNextPackageStart({
        subscriptions: member.subscriptions,
        startDate: null,
        upgrade: false,
        now,
        activityType,
        categoryId,
    });
    if (resolved.error) return problem("START_DATE", resolved.error);
    const start = resolved.start;
    const overlap = validateNoOverlappingSubscription(member.subscriptions, start, now, activityType, categoryId);
    if (overlap) return problem("OVERLAP", overlap);

    let promotions = [];
    try {
        promotions = await enrichPromotionNames(basePkg.promotions);
    } catch {
        return problem("PROMOTIONS");
    }
    const accessType = basePkg.accessType === "sessions" ? "sessions" : "unlimited";
    const snapshot = buildPackageSnapshot({
        name: basePkg.name,
        activityType,
        categoryId,
        duration: basePkg.duration,
        accessType,
        sessionLimit: accessType === "sessions" ? Number(basePkg.sessionLimit) || 0 : 0,
        price: basePkg.price,
        freezeLimitDays: Number(basePkg.freezeLimitDays) || 0,
        invitationLimit: Number(basePkg.invitationLimit) || 0,
        renewalDiscountPercent: Number(basePkg.renewalDiscountPercent) || 0,
        hasException: false,
        isShared: false,
        sharedMemberCount: 2,
        free_pt_sessions: basePkg.free_pt_sessions || 0,
        description: basePkg.description ?? null,
        locationScope: basePkg.locationScope || "all",
        eligibleLocationIds: basePkg.eligibleLocationIds || [],
        includesOpenGym: basePkg.includesOpenGym,
        opensAllSessions: basePkg.opensAllSessions,
        opensSessionIds: basePkg.opensSessionIds,
        opensCategoryIds: basePkg.opensCategoryIds,
        sessionCredits: basePkg.sessionCredits,
        promotions,
    });

    const paid = Number(order.amount);
    const paymentPlan = buildFullPaymentPlan({
        listPrice: basePkg.price,
        amountPaid: paid,
        method: "visa",
        recordedBy: actorId,
        now,
    });
    const hadSubscription = member.subscriptions?.length > 0;
    const startsNowOrPast = start <= now;
    const subscription = await addSubscriptionToMember(member, {
        packageId: basePkg._id,
        snapshot,
        startDate: start,
        endDate: calcEndDate(start, basePkg.duration),
        pricePaid: paid,
        paymentPlan,
        actorId,
        isRenewal: hadSubscription,
        startsNowOrPast,
        freePtSessions: basePkg.free_pt_sessions || 0,
        logText: `Package ${hadSubscription ? "renewed" : "bought"} in the app and paid by card: ${basePkg.name} (${order.orderNo})`,
    });

    if (promotions.length) {
        try {
            await fulfillPackagePromotions({
                member,
                primarySubscription: subscription,
                promotions,
                actorId,
                locationId: member.locationId || null,
                startDate: start,
                note: `Package promotion · ${basePkg.name}`,
            });
        } catch (error) {
            return problem("PROMOTIONS", error?.message);
        }
    }

    await member.save();
    const fulfilled = await MemberOrder.findOneAndUpdate(
        { _id: order._id, status: "paid" },
        {
            $set: {
                status: "fulfilled",
                fulfilledSubscriptionId: subscription._id,
                fulfilledAt: now,
                fulfilledBy: null,
                activationProblem: null,
            },
            $push: { history: orderHistory("fulfilled", { by: "system", note: "Package added automatically" }) },
        },
        { new: true }
    ).exec();
    return { activated: true, order: fulfilled || order, member, subscription };
}

module.exports = {
    ACTIVATION_PROBLEMS,
    addSubscriptionToMember,
    activatePaidPackageOrder,
};

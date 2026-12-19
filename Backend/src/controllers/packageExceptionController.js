const mongoose = require("mongoose");
const PackageExceptionRequest = require("../models/PackageExceptionRequest");
const Package = require("../models/Package");
const Member = require("../models/Member");
const User = require("../models/User");
const { findMemberByIdentifier, buildMemberFilter } = require("../utils/memberLookup");
const { generateBarcode } = require("../utils/barcodeHelper");
const {
    fulfilPackageOrder,
    holdPackageOrderForApproval,
    releasePackageOrderHold,
} = require("../services/memberApp/orders");
const {
    applyManualMemberId,
    refuseManualId,
    assertManualMemberIdAvailable,
    isManualMemberIdError,
    manualMemberIdErrorPayload,
} = require("../utils/manualMemberId");
const {
    notifyPackageExceptionPending,
    notifyPackageExceptionResolved,
} = require("../utils/notificationService");
const { parsePagination, buildPagination } = require("../utils/pagination");
const { writeAudit } = require("../utils/audit");
const { buildPackageSnapshot } = require("../utils/packageSnapshot");
const { resolveNextPackageStart, validateNoOverlappingSubscription } = require("../utils/subscriptionUtils");
const { nextMemberId, nextSubscriptionId, nextSystemId } = require("../utils/sequence");
const { resolveSaleLocation } = require("../utils/saleLocation");
const { userCanAccessLocation } = require("../utils/locationScope");
const { assertPhoneAvailable } = require("../utils/identityUniqueness");
const { resolveSalesAssignee } = require("../utils/salesAssignment");
const {
    isEffectivelyShared,
    resolveSharedMemberCount,
    normalizeSharePartnersPayload,
    resolveSharedSaleEndDate,
    assertSharedFeatureOrThrow,
    resolveSharePartners,
    enrollSharedOnMembers,
} = require("../utils/sharedPackageUtils");
const { calcEndDate } = require("../utils/packageDuration");
const { normalizePromotions, promotionsDiffer } = require("../utils/packagePromotions");
const { classAccessTerms } = require("../utils/sessionPackageUtils");
const {
    fulfillPackagePromotions,
    enrichPromotionNames,
    assertPromotionRefsValid,
} = require("../utils/packagePromotionFulfillment");

const generateSystemId = async () => nextSystemId();

async function createMemberRecord(personData, maxAttempts = 5) {
    const sequence = require("../utils/sequence");
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            if (attempt > 0) {
                personData.systemId = await generateSystemId();
            }
            return await Member.create(personData);
        } catch (error) {
            if (sequence.isDuplicateKeyError(error, ["systemId"]) && attempt < maxAttempts - 1) {
                continue;
            }
            throw error;
        }
    }
    throw new Error("Could not create share partner");
}

const generateMemberId = async () => {
    return nextMemberId();
};

const generateSubscriptionId = async () => {
    return nextSubscriptionId();
};

const buildExceptionPackage = async (
    request,
    memberId,
    userId,
    freePtSessions = 0,
    isShared = false,
    sharedMemberCount = 2,
    promotions = [],
    basePkg = null
) => {
    const accessType = request.accessType === "sessions" ? "sessions" : "unlimited";
    return Package.create({
        name: request.name,
        activityType: request.activityType,
        categoryId: request.activityType === "sessions" ? (request.categoryId || null) : null,
        duration: request.duration,
        accessType,
        sessionLimit: accessType === "sessions" ? Math.max(0, Number(request.sessionLimit) || 0) : 0,
        price: request.price,
        freezeLimitDays: request.freezeLimitDays,
        invitationLimit: request.invitationLimit,
        renewalDiscountPercent: request.renewalDiscountPercent,
        description: request.description,
        isShared: Boolean(isShared),
        sharedMemberCount: isShared ? Math.min(10, Math.max(2, Number(sharedMemberCount) || 2)) : 2,
        promotions: normalizePromotions(promotions),
        ...classAccessTerms(basePkg),
        isActive: true,
        hasException: true,
        basedOn: request.basePackage,
        forMember: memberId,
        createdBy: userId,
        free_pt_sessions: freePtSessions,
    });
};

const applyApprovedException = async (request, reviewerId, { tenant = null, plan = null } = {}) => {
    const member = await Member.findById(request.member);
    if (!member) throw new Error("Member not found");
    // Requested hand-entered Member ID; re-checked here since it may have been taken since the request.
    if (request.requestedMemberId != null && member.memberId == null) {
        await applyManualMemberId(member, request.requestedMemberId);
    }

    const basePkg = await Package.findById(request.basePackage);
    const freePtSessions = basePkg?.free_pt_sessions || 0;
    const resolvedPromotions = normalizePromotions(
        request.promotions?.length ? request.promotions : (basePkg?.promotions || [])
    );
    const wantsShared = isEffectivelyShared({
        catalogPackage: basePkg,
        shareAsShared: Boolean(request.shareAsShared),
    });
    assertSharedFeatureOrThrow(tenant, plan, wantsShared);
    const sharedMemberCount = wantsShared
        ? resolveSharedMemberCount({ catalogPackage: basePkg })
        : 2;

    let packageId;
    let packageName;
    let snapshotSource;

    if (request.hasException || (wantsShared && !basePkg?.isShared)) {
        const exceptionPkg = await buildExceptionPackage(
            request,
            member._id,
            request.proposedBy,
            freePtSessions,
            wantsShared,
            sharedMemberCount,
            resolvedPromotions,
            basePkg
        );
        packageId = exceptionPkg._id;
        packageName = exceptionPkg.name;
        snapshotSource = {
            ...(typeof exceptionPkg.toObject === "function" ? exceptionPkg.toObject() : exceptionPkg),
            promotions: resolvedPromotions,
            includesOpenGym: basePkg?.includesOpenGym,
            opensAllSessions: basePkg?.opensAllSessions,
            opensSessionIds: basePkg?.opensSessionIds,
            opensCategoryIds: basePkg?.opensCategoryIds,
            sessionCredits: basePkg?.sessionCredits,
            sessionAllocations: basePkg?.sessionAllocations,
            locationScope: basePkg?.locationScope,
            eligibleLocationIds: basePkg?.eligibleLocationIds,
        };
    } else {
        packageId = request.basePackage;
        packageName = basePkg?.name ?? request.name;
        // Snapshot approved request terms (not live catalog) so later catalog edits are ignored
        const accessType = request.accessType === "sessions"
            ? "sessions"
            : (basePkg?.accessType === "sessions" ? "sessions" : "unlimited");
        const snapActivityType = request.activityType || basePkg?.activityType || "gym";
        snapshotSource = {
            name: request.name,
            activityType: snapActivityType,
            categoryId: snapActivityType === "sessions"
                ? (request.categoryId || basePkg?.categoryId || null)
                : null,
            duration: request.duration,
            accessType,
            sessionLimit: accessType === "sessions"
                ? Math.max(0, Number(request.sessionLimit ?? basePkg?.sessionLimit) || 0)
                : 0,
            price: request.price,
            freezeLimitDays: request.freezeLimitDays,
            invitationLimit: request.invitationLimit,
            renewalDiscountPercent: request.renewalDiscountPercent,
            description: request.description,
            hasException: false,
            isShared: wantsShared,
            sharedMemberCount: wantsShared ? sharedMemberCount : 2,
            free_pt_sessions: freePtSessions,
            includesOpenGym: basePkg?.includesOpenGym,
            opensAllSessions: basePkg?.opensAllSessions,
            opensSessionIds: basePkg?.opensSessionIds,
            opensCategoryIds: basePkg?.opensCategoryIds,
            sessionCredits: basePkg?.sessionCredits,
            sessionAllocations: basePkg?.sessionAllocations,
            locationScope: basePkg?.locationScope,
            eligibleLocationIds: basePkg?.eligibleLocationIds,
            promotions: resolvedPromotions,
        };
    }

    const upgrading = Boolean(request.isUpgrade);
    const now = new Date();
    const assignActivityType = request.activityType || basePkg?.activityType || "gym";
    const assignCategoryId = assignActivityType === "sessions"
        ? (request.categoryId || basePkg?.categoryId || null)
        : null;
    const resolvedStart = resolveNextPackageStart({
        subscriptions: member.subscriptions,
        startDate: upgrading ? now : request.startDate,
        upgrade: upgrading,
        now,
        activityType: assignActivityType,
        categoryId: assignCategoryId,
    });
    if (resolvedStart.error) {
        const error = new Error(resolvedStart.error);
        error.statusCode = 400;
        throw error;
    }
    const overlapError = upgrading
        ? null
        : validateNoOverlappingSubscription(
            member.subscriptions,
            resolvedStart.start,
            now,
            assignActivityType,
            assignCategoryId
        );
    if (overlapError) {
        const error = new Error(overlapError);
        error.statusCode = 400;
        throw error;
    }
    const startDate = resolvedStart.start;
    let endDate = calcEndDate(startDate, request.duration);
    if (request.endDate) {
        const customEnd = new Date(request.endDate);
        if (!Number.isNaN(customEnd.getTime()) && customEnd > startDate) {
            endDate = customEnd;
        }
    }
    const saleAccessType = request.accessType === "sessions"
        || snapshotSource?.accessType === "sessions"
        || basePkg?.accessType === "sessions"
        ? "sessions"
        : "unlimited";
    // Unlimited shared: concurrent equal windows (duration ÷ N). Sessions keep full window.
    endDate = resolveSharedSaleEndDate({
        startDate,
        fullEndDate: endDate,
        wantsShared,
        accessType: saleAccessType,
        sharedMemberCount,
    });
    const hadSubscription = member.subscriptions?.length > 0;

    let paymentPlan;
    if (request.paymentPlan?.mode === "deposit") {
        const { buildDepositPaymentPlan } = require("../services/billing/memberPaymentPlan");
        const initialPaidAtRaw = request.paymentPlan.deposit?.initialPaidAt;
        const initialPaidAt = initialPaidAtRaw ? new Date(initialPaidAtRaw) : new Date();
        if (Number.isNaN(initialPaidAt.getTime())) {
            const error = new Error("Invalid first deposit date");
            error.statusCode = 400;
            throw error;
        }
        paymentPlan = buildDepositPaymentPlan({
            listPrice: request.paymentPlan.listPrice ?? request.price,
            amountPaid: request.paymentPlan.deposit?.initialPaid ?? request.pricePaid,
            percent: request.paymentPlan.deposit?.initialPercent,
            settleBy: request.paymentPlan.deposit?.settleBy,
            settleByMode: request.paymentPlan.deposit?.settleByMode,
            periodDays: request.paymentPlan.deposit?.periodDays,
            method: request.paymentPlan.method,
            recordedBy: reviewerId,
            now: initialPaidAt,
        });
    } else if (request.paymentPlan?.mode === "installments") {
        const { buildInstallmentPaymentPlan } = require("../services/billing/memberPaymentPlan");
        const meta = request.paymentPlan.installmentScheduleMeta || {};
        paymentPlan = buildInstallmentPaymentPlan({
            listPrice: request.paymentPlan.listPrice ?? request.price,
            initialPaid: request.pricePaid,
            rows: request.paymentPlan.installments?.length
                ? request.paymentPlan.installments
                : null,
            count: meta.count,
            dueMode: meta.dueMode || "equal_splits",
            dayOfMonth: meta.dayOfMonth,
            startDate,
            method: request.paymentPlan.method,
            recordedBy: reviewerId,
        });
    } else if (request.paymentPlan?.mode === "full" || request.paymentPlan?.method) {
        const { buildFullPaymentPlan } = require("../services/billing/memberPaymentPlan");
        paymentPlan = buildFullPaymentPlan({
            listPrice: request.paymentPlan?.listPrice ?? request.price,
            amountPaid: request.pricePaid,
            method: request.paymentPlan?.method,
            recordedBy: reviewerId,
        });
    }

    const cashPaid = paymentPlan ? paymentPlan.amountPaidTotal : request.pricePaid;
    // Deposit packages only become usable after the 2nd deposit settles.
    const depositPending = paymentPlan?.mode === "deposit"
        && !["settled", "waived"].includes(paymentPlan.status)
        && (Number(paymentPlan.balanceDue) || 0) > 0.001;
    const startsNowOrPast = !depositPending && startDate <= new Date();
    const snapshot = buildPackageSnapshot({
        ...snapshotSource,
        isShared: wantsShared || Boolean(snapshotSource?.isShared),
        sharedMemberCount: wantsShared ? sharedMemberCount : 2,
    });

    let secondaryMembers = [];
    if (wantsShared) {
        const partnerPayloads = normalizeSharePartnersPayload(request);
        const partnerResults = await resolveSharePartners(partnerPayloads, {
            primaryMember: member,
            actorId: reviewerId,
            tenantId: member.tenantId,
            sharedMemberCount,
            helpers: {
                findMemberByIdentifier,
                createMemberRecord,
                generateSystemId,
                assertPhoneAvailable,
                resolveSalesAssignee,
            },
        });

        for (const partnerResult of partnerResults) {
            const secondaryOverlap = upgrading
                ? null
                : validateNoOverlappingSubscription(
                    partnerResult.partner.subscriptions,
                    startDate,
                    now,
                    assignActivityType,
                    assignCategoryId
                );
            if (secondaryOverlap) {
                const error = new Error(
                    `Share partner ${partnerResult.partner.name || ""}: ${secondaryOverlap}`.trim()
                );
                error.statusCode = 400;
                throw error;
            }
        }

        const primarySubscriptionId = await generateSubscriptionId();
        const secondaryEntries = [];
        for (const partnerResult of partnerResults) {
            secondaryEntries.push({
                member: partnerResult.partner,
                subscriptionId: await generateSubscriptionId(),
            });
        }
        secondaryMembers = secondaryEntries.map((e) => e.member);

        await enrollSharedOnMembers({
            primaryMember: member,
            secondaryMembers: secondaryEntries,
            packageToAssign: packageId,
            snapshot,
            startDate,
            endDate,
            cashPaid,
            discountPercent: request.discountPercent ?? 0,
            paymentPlan,
            createdBy: request.proposedBy,
            approvedBy: reviewerId,
            salesManager: request.proposedBy,
            isRenewal: hadSubscription,
            isUpgrade: upgrading,
            primarySubscriptionId,
            startsNowOrPast,
            generateMemberId,
            generateBarcode,
            locationId: request.locationId || null,
        });
        member.PT_sessions = (member.PT_sessions || 0) + freePtSessions;
        for (const secondaryMember of secondaryMembers) {
            secondaryMember.PT_sessions = (secondaryMember.PT_sessions || 0) + freePtSessions;
            secondaryMember.userlog = secondaryMember.userlog || [];
            secondaryMember.userlog.push({
                type: "other",
                text: `Shared package received with ${member.name} (S${member.systemId}): ${packageName}`,
                createdBy: reviewerId,
            });
        }
    } else {
        const subscriptionId = await generateSubscriptionId();
        const subscription = {
            subscriptionId,
            package: packageId,
            packageSnapshot: snapshot,
            startDate,
            endDate,
            locationId: request.locationId || null,
            pricePaid: cashPaid,
            discountPercent: request.discountPercent ?? 0,
            sessionsUsed: 0,
            subscriptionStatus: "active",
            reviewStatus: "under_review",
            isRenewal: hadSubscription,
            isUpgrade: upgrading,
            createdBy: request.proposedBy,
            approvedBy: reviewerId,
            salesManager: request.proposedBy,
            ...(paymentPlan ? { paymentPlan } : {}),
        };

        if (!member.memberId) {
            member.memberId = await generateMemberId();
        }
        if (!member.barcode && member.memberId) {
            member.barcode = generateBarcode(member.memberId);
        }

        member.isMember = true;
        if (startsNowOrPast) {
            member.status = "active";
            member.freezeDaysUsed = 0;
            member.invitationsUsed = 0;
        }
        member.subscriptions.push(subscription);
        member.PT_sessions = (member.PT_sessions || 0) + freePtSessions;
    }

    const primarySub = member.subscriptions?.[member.subscriptions.length - 1];
    if (primarySub && resolvedPromotions.length) {
        await fulfillPackagePromotions({
            member,
            primarySubscription: primarySub,
            promotions: resolvedPromotions,
            actorId: reviewerId,
            locationId: request.locationId || null,
            startDate,
            note: `Package promotion · ${packageName}`,
        });
    }

    const partnerNames = secondaryMembers.map((p) => p.name).filter(Boolean).join(", ");
    member.userlog.push({
        type: hadSubscription ? "renewal" : "other",
        text: upgrading
            ? `Package upgraded: ${packageName}`
            : wantsShared
                ? `Shared package approved (${packageName}) with ${partnerNames || "partners"}`
                : request.hasException
                    ? `Package exception approved by accountant (${packageName})`
                    : `Package request approved by accountant (${packageName})`,
        createdBy: reviewerId,
    });

    // Sales credit lives on subscription.salesManager, but dashboards/stats scope the
    // rep's book via assignedSales. Claim the member for the selling Sales rep when
    // they are still on the Sales Manager's pool. Unassigned members go to the GM on save.
    const sellerId = request.proposedBy?._id || request.proposedBy;
    if (sellerId) {
        const seller = await User.findById(sellerId).select("name role");
        if (seller?.role === "Sales") {
            const currentId = member.assignedSales?._id || member.assignedSales;
            let shouldClaim = false;
            if (currentId && String(currentId) !== String(seller._id)) {
                const current = await User.findById(currentId).select("role");
                shouldClaim = !current || current.role === "Sales Manager";
            }
            if (shouldClaim && String(currentId || "") !== String(seller._id)) {
                member.assignedSales = seller._id;
                member.userlog.push({
                    type: "assign",
                    text: `Assigned to ${seller.name} (package sale)`,
                    createdBy: reviewerId,
                });
            }
        }
    }

    for (const secondaryMember of secondaryMembers) {
        await secondaryMember.save();
    }
    await member.save();
    return member;
};

// Sales or Sales Manager proposes a package (or exception) for a member
const createException = async (req, res) => {
    try {
        const {
            memberId,
            basePackageId,
            name,
            activityType,
            categoryId,
            duration,
            accessType,
            sessionLimit,
            price,
            freezeLimitDays,
            invitationLimit,
            renewalDiscountPercent,
            description,
            pricePaid,
            discountPercent,
            startDate,
            endDate,
            reason,
            upgrade,
            paymentPlan: paymentPlanInput,
            locationId: bodyLocationId,
            shareAsShared,
            sharePartner,
            sharePartners,
            promotions: rawPromotions,
            manualMemberId,
            appOrderId,
        } = req.body;

        if (refuseManualId(req, res, manualMemberId, "manualMemberId")) return;
        if (!memberId || !basePackageId) {
            return res.status(400).json({ message: "Member ID and base package are required" });
        }

        const member = await findMemberByIdentifier(memberId);
        if (!member) {
            return res.status(404).json({ message: "Member not found" });
        }

        try {
            await assertManualMemberIdAvailable(member, manualMemberId);
        } catch (idErr) {
            if (!isManualMemberIdError(idErr)) throw idErr;
            return res.status(idErr.statusCode).json(manualMemberIdErrorPayload(idErr));
        }

        // Sale branch: explicit, navbar scope, the user's only branch, or pick one now.
        const saleLoc = await resolveSaleLocation(req, bodyLocationId);
        if (saleLoc.error) {
            return res.status(saleLoc.status || 400).json({ code: saleLoc.code, message: saleLoc.error });
        }
        const deskLocationRaw = saleLoc.locationId;

        const basePkg = await Package.findById(basePackageId);
        if (!basePkg || !basePkg.isActive || basePkg.hasException) {
            return res.status(400).json({ message: "Base package not found or unavailable" });
        }

        const wantsShared = isEffectivelyShared({
            catalogPackage: basePkg,
            shareAsShared: Boolean(shareAsShared),
        });
        try {
            assertSharedFeatureOrThrow(req.tenant, req.plan, wantsShared);
        } catch (featureErr) {
            return res.status(featureErr.statusCode || 403).json({
                code: featureErr.code || "FEATURE_NOT_IN_PLAN",
                message: featureErr.message,
            });
        }
        const sharedMemberCount = wantsShared
            ? resolveSharedMemberCount({ catalogPackage: basePkg })
            : 2;
        const partnerPayloads = normalizeSharePartnersPayload({ sharePartner, sharePartners });
        if (wantsShared && partnerPayloads.length !== sharedMemberCount - 1) {
            const needed = sharedMemberCount - 1;
            return res.status(400).json({
                message: `Shared packages require exactly ${needed} share partner${needed === 1 ? "" : "s"}`,
            });
        }

        const existing = await PackageExceptionRequest.findOne({
            member: member._id,
            status: "pending",
        });
        if (existing) {
            return res.status(400).json({ message: "This member already has a pending package exception" });
        }

        const proposer = await User.findById(req.user.id).select("name");
        const packageName = name ?? basePkg.name;
        const now = new Date();
        const upgrading = Boolean(upgrade);
        const assignActivityType = activityType ?? basePkg.activityType ?? "gym";
        const assignCategoryId = assignActivityType === "sessions"
            ? (categoryId ?? basePkg.categoryId ?? null)
            : null;
        if (assignActivityType === "sessions" && !assignCategoryId) {
            return res.status(400).json({ message: "Category is required when activity type is sessions" });
        }
        const resolvedStart = resolveNextPackageStart({
            subscriptions: member.subscriptions,
            startDate: upgrading ? now : startDate,
            upgrade: upgrading,
            now,
            activityType: assignActivityType,
            categoryId: assignCategoryId,
        });
        if (resolvedStart.error) {
            return res.status(400).json({ message: resolvedStart.error });
        }
        const overlapError = upgrading
            ? null
            : validateNoOverlappingSubscription(
                member.subscriptions,
                resolvedStart.start,
                now,
                assignActivityType,
                assignCategoryId
            );
        if (overlapError) {
            return res.status(400).json({ message: overlapError });
        }
        const promotionsInput = rawPromotions !== undefined ? rawPromotions : basePkg.promotions;
        const promotionsRefError = await assertPromotionRefsValid(promotionsInput);
        if (promotionsRefError) {
            return res.status(400).json({ message: promotionsRefError });
        }
        const resolvedPromotions = await enrichPromotionNames(promotionsInput);
        const promoException = promotionsDiffer(basePkg.promotions, resolvedPromotions);
        const isException = Boolean(req.body.hasException)
            || (wantsShared && !basePkg.isShared)
            || promoException;
        const proposerLabel = proposer?.name || req.user.role || "Sales";
        const notificationMessage = upgrading
            ? `${proposerLabel} requested an upgrade to ${packageName} for ${member.name}`
            : wantsShared
                ? `${proposerLabel} requested shared package ${packageName} for ${member.name}`
                : isException
                    ? `${proposerLabel} added package ${packageName} with exception to member ${member.name}`
                    : `${proposerLabel} requested package ${packageName} for member ${member.name}`;

        const resolvedAccessType = (accessType ?? basePkg.accessType) === "sessions"
            ? "sessions"
            : "unlimited";
        const resolvedSessionLimit = resolvedAccessType === "sessions"
            ? Math.max(0, Number(sessionLimit ?? basePkg.sessionLimit) || 0)
            : 0;
        if (resolvedAccessType === "sessions" && resolvedSessionLimit < 1) {
            return res.status(400).json({ message: "Session limit must be at least 1 for session packages" });
        }

        let resolvedEndDate = null;
        if (endDate != null && endDate !== "") {
            const customEnd = new Date(endDate);
            if (Number.isNaN(customEnd.getTime()) || !(customEnd > resolvedStart.start)) {
                return res.status(400).json({ message: "End date must be after start date" });
            }
            resolvedEndDate = customEnd;
        }

        if (paymentPlanInput?.mode === "deposit") {
            const initial = Number(paymentPlanInput.deposit?.initialPaid ?? pricePaid);
            if (!(initial > 0) && !(Number(paymentPlanInput.deposit?.initialPercent) > 0)) {
                return res.status(400).json({
                    code: "DEPOSIT_ZERO_NOT_ALLOWED",
                    message: "Deposit must be greater than zero",
                });
            }
        }
        if (paymentPlanInput?.mode === "installments") {
            if (!(Number(pricePaid) > 0)) {
                return res.status(400).json({
                    code: "DEPOSIT_ZERO_NOT_ALLOWED",
                    message: "First installment payment must be greater than zero",
                });
            }
            const meta = paymentPlanInput.installmentScheduleMeta || {};
            const rows = paymentPlanInput.installments;
            if ((!rows || rows.length < 2) && !(Number(meta.count) >= 2)) {
                return res.status(400).json({
                    code: "INSTALLMENT_COUNT",
                    message: "Installments require at least 2 rows or count >= 2",
                });
            }
        }

        const storedPaymentPlan = (() => {
            if (!paymentPlanInput?.mode && !paymentPlanInput?.method) return undefined;
            if (!paymentPlanInput?.mode || paymentPlanInput.mode === "full") {
                return {
                    mode: "full",
                    listPrice: paymentPlanInput.listPrice ?? price ?? basePkg.price,
                    method: paymentPlanInput.method || null,
                };
            }
            if (paymentPlanInput.mode === "deposit") {
                return {
                    mode: "deposit",
                    listPrice: paymentPlanInput.listPrice ?? price ?? basePkg.price,
                    method: paymentPlanInput.method || null,
                    deposit: {
                        initialPaid: paymentPlanInput.deposit?.initialPaid ?? pricePaid ?? null,
                        initialPercent: paymentPlanInput.deposit?.initialPercent ?? null,
                        initialPaidAt: paymentPlanInput.deposit?.initialPaidAt
                            ? new Date(paymentPlanInput.deposit.initialPaidAt)
                            : null,
                        settleBy: paymentPlanInput.deposit?.settleBy
                            ? new Date(paymentPlanInput.deposit.settleBy)
                            : null,
                        settleByMode: paymentPlanInput.deposit?.settleByMode || "date",
                        periodDays: paymentPlanInput.deposit?.periodDays ?? null,
                    },
                };
            }
            if (paymentPlanInput.mode === "installments") {
                const meta = paymentPlanInput.installmentScheduleMeta || {};
                return {
                    mode: "installments",
                    listPrice: paymentPlanInput.listPrice ?? price ?? basePkg.price,
                    method: paymentPlanInput.method || null,
                    installmentScheduleMeta: {
                        dueMode: meta.dueMode || "equal_splits",
                        dayOfMonth: meta.dayOfMonth ?? null,
                        count: meta.count ?? paymentPlanInput.installments?.length ?? null,
                    },
                    installments: Array.isArray(paymentPlanInput.installments)
                        ? paymentPlanInput.installments.map((row) => ({
                            agreedAmount: row.agreedAmount ?? null,
                            agreedPercent: row.agreedPercent ?? null,
                        }))
                        : [],
                };
            }
            return undefined;
        })();

        const request = await PackageExceptionRequest.create({
            member: member._id,
            basePackage: basePkg._id,
            proposedBy: req.user.id,
            hasException: isException,
            name: name ?? basePkg.name,
            activityType: assignActivityType,
            categoryId: assignCategoryId,
            duration: duration ?? basePkg.duration,
            accessType: resolvedAccessType,
            sessionLimit: resolvedSessionLimit,
            price: price ?? basePkg.price,
            freezeLimitDays: freezeLimitDays ?? basePkg.freezeLimitDays,
            invitationLimit: invitationLimit ?? basePkg.invitationLimit,
            renewalDiscountPercent: renewalDiscountPercent ?? basePkg.renewalDiscountPercent,
            description: description ?? basePkg.description,
            promotions: resolvedPromotions,
            pricePaid: pricePaid ?? price ?? basePkg.price,
            discountPercent: discountPercent ?? 0,
            startDate: resolvedStart.start,
            endDate: resolvedEndDate,
            isUpgrade: upgrading,
            reason: reason ?? null,
            requestedMemberId: manualMemberId ?? null,
            appOrderId: appOrderId || null,
            locationId: deskLocationRaw || null,
            notificationMessage,
            shareAsShared: wantsShared,
            ...(wantsShared && partnerPayloads.length
                ? {
                    sharePartners: partnerPayloads.map((p) => ({
                        mode: p.mode,
                        systemId: p.systemId != null ? String(p.systemId) : null,
                        name: p.name || null,
                        phone: p.phone || null,
                    })),
                    // Keep legacy single field for older review UIs
                    sharePartner: {
                        mode: partnerPayloads[0].mode,
                        systemId: partnerPayloads[0].systemId != null
                            ? String(partnerPayloads[0].systemId)
                            : null,
                        name: partnerPayloads[0].name || null,
                        phone: partnerPayloads[0].phone || null,
                    },
                }
                : {}),
            // Sales/Receptionist may request deposit or installments; Owner/GM/Accountant approve.
            ...(storedPaymentPlan ? { paymentPlan: storedPaymentPlan } : {}),
        });

        if (appOrderId) {
            await holdPackageOrderForApproval({ orderId: appOrderId, memberId: member._id, userId: req.user.id });
        }

        const approvers = await User.find({
            role: { $in: ["Accountant", "Owner", "General Manager"] },
        }).select("_id role canAccessAllLocations allowedLocationIds");
        const eligibleApprovers = deskLocationRaw
            ? approvers.filter((acct) => userCanAccessLocation(acct, req.tenant, deskLocationRaw))
            : approvers;
        try {
            await Promise.all(
                eligibleApprovers.map((acct) =>
                    notifyPackageExceptionPending({
                        recipientId: acct._id,
                        member,
                        actorId: req.user.id,
                        requestId: request._id,
                        salesManagerName: proposer?.name,
                        packageName,
                        hasException: isException,
                        message: notificationMessage,
                    })
                )
            );
        } catch (notifyError) {
            // Request is already saved — don't fail the submit if notifications fail
            console.error("Failed to notify accountants of package request:", notifyError.message);
        }

        const populated = await PackageExceptionRequest.findById(request._id)
            .populate("member", "name systemId memberId")
            .populate("basePackage", "name duration price")
            .populate("proposedBy", "name email");

        await writeAudit({
            action: "package_exception_created",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "package_exception",
            targetId: request._id,
            meta: { memberId: member._id, hasException: isException },
            req,
        });

        res.status(201).json({ message: "Package exception submitted for approval", request: populated });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// Accountant approves or rejects — atomic pending→final to prevent double-approve races
const updateExceptionStatus = async (req, res) => {
    try {
        const { status, reviewNote } = req.body;

        const existing = await PackageExceptionRequest.findById(req.params.id);
        if (!existing) {
            return res.status(404).json({ message: "Request not found" });
        }
        if (existing.status !== "pending") {
            return res.status(409).json({ message: "Request not found or already processed" });
        }
        if (status === "accepted" && String(existing.proposedBy) === String(req.user.id) && req.user.role !== "Owner") {
            return res.status(403).json({ message: "You cannot approve a package exception you proposed" });
        }

        const request = await PackageExceptionRequest.findOneAndUpdate(
            { _id: req.params.id, status: "pending" },
            {
                $set: {
                    status,
                    reviewedBy: req.user.id,
                    reviewNote: reviewNote ?? null,
                },
            },
            { new: true }
        ).populate("member", "name");

        if (!request) {
            return res.status(409).json({
                message: "Request not found or already processed",
            });
        }

        if (status === "accepted") {
            try {
                await applyApprovedException(request, req.user.id, {
                    tenant: req.tenant,
                    plan: req.plan,
                });
            } catch (applyError) {
                // Revert so the accountant can retry after the underlying issue is fixed
                await PackageExceptionRequest.findByIdAndUpdate(request._id, {
                    $set: { status: "pending", reviewedBy: null, reviewNote: null },
                });
                if (isManualMemberIdError(applyError)) {
                    return res.status(applyError.statusCode).json(manualMemberIdErrorPayload(applyError));
                }
                if (applyError.statusCode === 400 || applyError.statusCode === 403 || applyError.statusCode === 404) {
                    return res.status(applyError.statusCode).json({
                        code: applyError.code,
                        message: applyError.message,
                    });
                }
                throw applyError;
            }
        }

        if (request.appOrderId) {
            const memberRef = request.member?._id || request.member;
            if (status === "accepted") {
                const fresh = await Member.findById(memberRef).select("subscriptions._id").lean();
                const subs = fresh?.subscriptions || [];
                await fulfilPackageOrder({
                    orderId: request.appOrderId,
                    memberId: memberRef,
                    subscriptionId: subs[subs.length - 1]?._id || null,
                    userId: req.user.id,
                });
            } else {
                await releasePackageOrderHold({ orderId: request.appOrderId, userId: req.user.id });
            }
        }

        await writeAudit({
            action: status === "accepted" ? "package_exception_accepted" : "package_exception_rejected",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "package_exception",
            targetId: request._id,
            meta: { memberId: request.member?._id || request.member, reviewNote: reviewNote ?? null },
            req,
        });

        await notifyPackageExceptionResolved({
            recipientId: request.proposedBy,
            member: request.member,
            actorId: req.user.id,
            status,
            requestId: request._id,
        });

        res.json({ message: `Package exception ${status}`, request });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// List exceptions — Accountant only
const getExceptions = async (req, res) => {
    try {
        const { page, limit, skip } = parsePagination(req.query);
        const filter = {};
        if (req.query.status && req.query.status !== "all") {
            if (req.query.status === "resolved") {
                filter.status = { $ne: "pending" };
            } else {
                filter.status = req.query.status;
            }
        }

        // Scoped by the desk branch the request was raised at (members carry no branch).
        // Unscoped requests (locationId: null) remain visible when the viewer has branch access.
        const locFilter = req.locationFilter || {};
        if (locFilter.locationId) {
            if (req.locationScope?.mode === "none") {
                filter.locationId = locFilter.locationId;
            } else {
                filter.$or = [{ locationId: locFilter.locationId }, { locationId: null }];
            }
        }

        const [total, requests] = await Promise.all([
            PackageExceptionRequest.countDocuments(filter),
            PackageExceptionRequest.find(filter)
                .populate("member", "name systemId memberId status")
                .populate("basePackage", "name duration price activityType categoryId")
                .populate("proposedBy", "name email")
                .populate("reviewedBy", "name")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit),
        ]);

        res.json({
            requests,
            pagination: buildPagination(page, limit, total),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// Pending exception for a specific member (shown on profile Packages tab)
const getMemberPendingException = async (req, res) => {
    try {
        const memberFilter = buildMemberFilter(req.params.memberId);
        if (!memberFilter) {
            return res.status(404).json({ message: "Member not found" });
        }

        // An id is already the member key, so the pending request does not need a member read.
        let memberId = memberFilter._id;
        if (!memberId) {
            const member = await Member.findOne(memberFilter).select("_id").lean();
            if (!member) {
                return res.status(404).json({ message: "Member not found" });
            }
            memberId = member._id;
        }

        const { withQueryMaxTime } = require("../config/queryBudgets");
        const [request] = await withQueryMaxTime(PackageExceptionRequest.aggregate([
            { $match: { member: new mongoose.Types.ObjectId(String(memberId)), status: "pending" } },
            { $limit: 1 },
            {
                $lookup: {
                    from: "packages",
                    localField: "basePackage",
                    foreignField: "_id",
                    pipeline: [{
                        $project: {
                            name: 1,
                            duration: 1,
                            price: 1,
                            activityType: 1,
                            freezeLimitDays: 1,
                            invitationLimit: 1,
                            renewalDiscountPercent: 1,
                        },
                    }],
                    as: "basePackage",
                },
            },
            {
                $lookup: {
                    from: "users",
                    localField: "proposedBy",
                    foreignField: "_id",
                    pipeline: [{ $project: { name: 1, email: 1, role: 1 } }],
                    as: "proposedBy",
                },
            },
            {
                $set: {
                    basePackage: { $ifNull: [{ $arrayElemAt: ["$basePackage", 0] }, null] },
                    proposedBy: { $ifNull: [{ $arrayElemAt: ["$proposedBy", 0] }, null] },
                },
            },
        ]));

        res.json({ request: request ?? null });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = {
    createException,
    updateExceptionStatus,
    getExceptions,
    getMemberPendingException,
};

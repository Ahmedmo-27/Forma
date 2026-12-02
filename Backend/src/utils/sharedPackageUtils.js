/**
 * Shared dual-holder package helpers — pooled sessions / class credits / freeze / invitations.
 */
const SharedPackageGroup = require("../models/SharedPackageGroup");
const Member = require("../models/Member");
const { getEffectiveFeatures } = require("../models/Tenant");
const {
    isSessionPackage,
    subscriptionSessionLimit,
    subscriptionPackageTerms,
    isClosedSubscription,
} = require("./subscriptionUtils");
const {
    hasClassPool,
    classCreditLimit,
    includesOpenGym,
    UNLIMITED_CLASS_CREDITS,
} = require("./classPackageUtils");

function tenantHasSharedPackages(tenant, plan) {
    const features = getEffectiveFeatures(tenant, plan) || [];
    return features.includes("shared_packages");
}

function isEffectivelyShared({ catalogPackage, shareAsShared = false, snapshot } = {}) {
    if (shareAsShared) return true;
    if (snapshot?.isShared) return true;
    return Boolean(catalogPackage?.isShared);
}

function isSharedSubscription(sub) {
    return Boolean(sub?.sharedGroupId);
}

function assertSharedFeatureOrThrow(tenant, plan, wantsShared) {
    if (!wantsShared) return;
    if (tenantHasSharedPackages(tenant, plan)) return;
    const err = new Error("Shared packages are not enabled for this gym");
    err.statusCode = 403;
    err.code = "FEATURE_NOT_IN_PLAN";
    throw err;
}

/**
 * Apply pooled counters from the group onto a member + their linked subscription.
 */
function applyGroupPoolToMember(member, group) {
    if (!member || !group) return;
    member.freezeDaysUsed = Number(group.freezeDaysUsed) || 0;
    member.invitationsUsed = Number(group.invitationsUsed) || 0;
    const holder = (group.holders || []).find(
        (h) => String(h.member) === String(member._id)
    );
    if (!holder) return;
    const sub = (member.subscriptions || []).find(
        (s) => Number(s.subscriptionId) === Number(holder.subscriptionId)
    );
    if (!sub) return;
    sub.sessionsUsed = Number(group.sessionsUsed) || 0;
    sub.classCreditsUsed = Number(group.classCreditsUsed) || 0;
    if (group.subscriptionStatus && sub.subscriptionStatus !== "cancelled") {
        if (group.subscriptionStatus === "completed" || group.subscriptionStatus === "expired") {
            sub.subscriptionStatus = group.subscriptionStatus;
        }
        if (group.subscriptionStatus === "cancelled") {
            sub.subscriptionStatus = "cancelled";
            sub.cancelled = true;
        }
    }
    if (group.endDate) sub.endDate = group.endDate;
    if (typeof member.markModified === "function") member.markModified("subscriptions");
}

async function loadSharedGroup(groupId) {
    if (!groupId) return null;
    return SharedPackageGroup.findById(groupId);
}

/**
 * Sync pool counters onto every holder membership document.
 * Skips `skipMemberId` when that member is already being saved by the caller.
 */
async function syncHoldersFromGroup(group, { skipMemberId = null } = {}) {
    if (!group) return;
    const holders = group.holders || [];
    for (const holder of holders) {
        if (skipMemberId && String(holder.member) === String(skipMemberId)) continue;
        const other = await Member.findById(holder.member);
        if (!other) continue;
        applyGroupPoolToMember(other, group);
        const matching = (other.subscriptions || []).find(
            (s) => Number(s.subscriptionId) === Number(holder.subscriptionId)
        );
        if (matching && group.subscriptionStatus === "cancelled") {
            matching.cancelled = true;
            matching.cancelledAt = group.cancelledAt || matching.cancelledAt;
            matching.cancelledBy = group.cancelledBy || matching.cancelledBy;
            matching.subscriptionStatus = "cancelled";
        }
        if (typeof other.markModified === "function") other.markModified("subscriptions");
        await other.save();
    }
}

async function burnSharedSubscriptionSession(member, sub) {
    if (!isSharedSubscription(sub)) {
        return { handled: false };
    }
    if (!isSessionPackage(sub)) {
        return { handled: true, ok: true, completed: false };
    }
    const limit = subscriptionSessionLimit(sub);
    const group = await SharedPackageGroup.findOneAndUpdate(
        {
            _id: sub.sharedGroupId,
            subscriptionStatus: { $nin: ["cancelled", "completed"] },
            sessionsUsed: { $lt: limit },
        },
        { $inc: { sessionsUsed: 1 } },
        { new: true }
    );
    if (!group) {
        const current = await loadSharedGroup(sub.sharedGroupId);
        if (current && (Number(current.sessionsUsed) || 0) >= limit) {
            return {
                handled: true,
                ok: false,
                message: "Cannot check in — this shared package has no sessions left",
            };
        }
        return {
            handled: true,
            ok: false,
            message: "Cannot check in — this shared package has no sessions left",
        };
    }

    let completed = false;
    if ((Number(group.sessionsUsed) || 0) >= limit) {
        group.subscriptionStatus = "completed";
        await group.save();
        completed = true;
    }

    applyGroupPoolToMember(member, group);
    await syncHoldersFromGroup(group, { skipMemberId: member._id });
    return { handled: true, ok: true, completed, group };
}

/**
 * Consume one class credit from the shared pool (same pattern as session burns).
 * Unlimited class packages do not increment the counter.
 */
async function burnSharedClassCredit(member, sub) {
    if (!isSharedSubscription(sub)) {
        return { handled: false };
    }
    if (!hasClassPool(sub)) {
        return {
            handled: true,
            ok: false,
            message: "Cannot check in — this package does not open any classes",
        };
    }

    const limit = classCreditLimit(sub);
    if (limit >= UNLIMITED_CLASS_CREDITS) {
        const group = await loadSharedGroup(sub.sharedGroupId);
        if (!group || ["cancelled", "completed"].includes(group.subscriptionStatus)) {
            return {
                handled: true,
                ok: false,
                message: "Cannot check in — this shared package has no class sessions left",
            };
        }
        applyGroupPoolToMember(member, group);
        return { handled: true, ok: true, completed: false, group };
    }

    const group = await SharedPackageGroup.findOneAndUpdate(
        {
            _id: sub.sharedGroupId,
            subscriptionStatus: { $nin: ["cancelled", "completed"] },
            classCreditsUsed: { $lt: limit },
        },
        { $inc: { classCreditsUsed: 1 } },
        { new: true }
    );
    if (!group) {
        return {
            handled: true,
            ok: false,
            message: "Cannot check in — this shared package has no class sessions left",
        };
    }

    let completed = false;
    if ((Number(group.classCreditsUsed) || 0) >= limit && !includesOpenGym(sub)) {
        group.subscriptionStatus = "completed";
        await group.save();
        completed = true;
    }

    applyGroupPoolToMember(member, group);
    await syncHoldersFromGroup(group, { skipMemberId: member._id });
    return { handled: true, ok: true, completed, group };
}

async function debitSharedFreezeDays(member, sub, days) {
    if (!isSharedSubscription(sub)) return { handled: false };
    const group = await SharedPackageGroup.findById(sub.sharedGroupId);
    if (!group) {
        const err = new Error("Shared package group not found");
        err.statusCode = 400;
        throw err;
    }
    const allowed = Number(subscriptionPackageTerms(sub)?.freezeLimitDays) || 0;
    const remaining = allowed - (Number(group.freezeDaysUsed) || 0);
    if (days > remaining) {
        const err = new Error(`Freeze limit exceeded. Remaining freeze days: ${remaining}`);
        err.statusCode = 400;
        throw err;
    }
    group.freezeDaysUsed = (Number(group.freezeDaysUsed) || 0) + days;
    await group.save();
    applyGroupPoolToMember(member, group);

    // Mirror freeze status onto the partner when freeze starts now/past
    const partnerHolder = (group.holders || []).find(
        (h) => String(h.member) !== String(member._id)
    );
    if (partnerHolder) {
        const partner = await Member.findById(partnerHolder.member);
        if (partner) {
            applyGroupPoolToMember(partner, group);
            if (member.status === "frozen" && partner.status === "active") {
                partner.status = "frozen";
            }
            await partner.save();
        }
    }
    return { handled: true, group, remaining: allowed - group.freezeDaysUsed };
}

async function debitSharedInvitation(member, sub) {
    if (!isSharedSubscription(sub)) return { handled: false };
    const group = await SharedPackageGroup.findById(sub.sharedGroupId);
    if (!group) {
        const err = new Error("Shared package group not found");
        err.statusCode = 400;
        throw err;
    }
    const allowed = Number(subscriptionPackageTerms(sub)?.invitationLimit) || 0;
    if ((Number(group.invitationsUsed) || 0) >= allowed) {
        const err = new Error(`Invitation limit reached. Allowed: ${allowed}`);
        err.statusCode = 400;
        throw err;
    }
    group.invitationsUsed = (Number(group.invitationsUsed) || 0) + 1;
    await group.save();
    applyGroupPoolToMember(member, group);
    await syncHoldersFromGroup(group, { skipMemberId: member._id });
    return { handled: true, group };
}

async function getSharedPoolUsage(sub) {
    if (!isSharedSubscription(sub)) return null;
    const group = await loadSharedGroup(sub.sharedGroupId);
    if (!group) return null;
    return {
        sessionsUsed: Number(group.sessionsUsed) || 0,
        classCreditsUsed: Number(group.classCreditsUsed) || 0,
        freezeDaysUsed: Number(group.freezeDaysUsed) || 0,
        invitationsUsed: Number(group.invitationsUsed) || 0,
        subscriptionStatus: group.subscriptionStatus,
        holders: group.holders,
    };
}

/**
 * Close the shared group and the partner's matching subscription.
 * Caller still cancels the acting member's subscription.
 */
async function closeSharedGroupWithPartner(sub, {
    actorId,
    now = new Date(),
    cancelReason = null,
    skipMemberId = null,
} = {}) {
    if (!isSharedSubscription(sub)) return { handled: false };
    const group = await SharedPackageGroup.findById(sub.sharedGroupId);
    if (!group || isClosedSubscription({
        cancelled: group.subscriptionStatus === "cancelled",
        subscriptionStatus: group.subscriptionStatus,
    })) {
        return { handled: true, group };
    }

    group.subscriptionStatus = "cancelled";
    group.cancelledAt = now;
    group.cancelledBy = actorId || null;
    await group.save();

    for (const holder of group.holders || []) {
        if (skipMemberId && String(holder.member) === String(skipMemberId)) continue;
        const other = await Member.findById(holder.member);
        if (!other) continue;
        const otherSub = (other.subscriptions || []).find(
            (s) => Number(s.subscriptionId) === Number(holder.subscriptionId)
        );
        if (otherSub && !isClosedSubscription(otherSub)) {
            otherSub.cancelled = true;
            otherSub.cancelledAt = now;
            otherSub.cancelledBy = actorId || null;
            otherSub.subscriptionStatus = "cancelled";
            if (cancelReason) otherSub.cancelReason = cancelReason;
            if (typeof other.markModified === "function") other.markModified("subscriptions");
            other.userlog = other.userlog || [];
            other.userlog.push({
                type: "other",
                text: "Shared package cancelled with linked member",
                createdBy: actorId || null,
            });
            await other.save();
        }
    }
    return { handled: true, group };
}

function assertTransferAllowedForSubscription(sub) {
    if (!isSharedSubscription(sub)) return;
    const err = new Error(
        "Shared packages cannot be transferred. Cancel the shared package first."
    );
    err.statusCode = 400;
    err.code = "SHARED_PACKAGE_TRANSFER_BLOCKED";
    throw err;
}

/**
 * Resolve secondary share partner from request payload.
 * `helpers` injects member create/lookup to avoid circular requires.
 */
async function resolveSharePartner(sharePartner, {
    primaryMember,
    actorId,
    tenantId,
    helpers,
} = {}) {
    if (!sharePartner || !sharePartner.mode) {
        const err = new Error("A share partner is required for shared packages");
        err.statusCode = 400;
        throw err;
    }

    const {
        findMemberByIdentifier,
        createMemberRecord,
        generateSystemId,
        assertPhoneAvailable,
        applyMemberLocations,
        resolveSalesAssignee,
    } = helpers;

    if (sharePartner.mode === "existing") {
        const systemId = sharePartner.systemId != null
            ? String(sharePartner.systemId).trim()
            : "";
        if (!systemId) {
            const err = new Error("Share partner system ID is required");
            err.statusCode = 400;
            throw err;
        }
        const partner = await findMemberByIdentifier(systemId);
        if (!partner) {
            const err = new Error("No person found with that system ID");
            err.statusCode = 404;
            throw err;
        }
        if (String(partner._id) === String(primaryMember._id)) {
            const err = new Error("Choose a different person as the share partner");
            err.statusCode = 400;
            throw err;
        }
        if (partner.isBlocked) {
            const err = new Error("Share partner is blocked");
            err.statusCode = 403;
            throw err;
        }
        return { partner, created: false };
    }

    if (sharePartner.mode === "new") {
        const name = String(sharePartner.name || "").trim();
        const phone = String(sharePartner.phone || "").trim();
        if (!name || !phone) {
            const err = new Error("Share partner name and phone are required");
            err.statusCode = 400;
            throw err;
        }
        const phoneKey = await assertPhoneAvailable(phone, {
            for: "member",
            tenantId,
        });
        const salesAssignee = await resolveSalesAssignee(null);
        const personData = {
            systemId: await generateSystemId(),
            name,
            phones: phone,
            phoneKey,
            gender: null,
            birthdate: null,
            locationId: primaryMember.locationId || null,
            createdBy: actorId,
            assignedSales: salesAssignee,
            status: "guest",
            isMember: false,
            subscriptions: [],
            userlog: [],
        };
        if (primaryMember.locationId && applyMemberLocations) {
            applyMemberLocations(personData, { primaryLocationId: primaryMember.locationId });
        }
        const partner = await createMemberRecord(personData);
        return { partner, created: true };
    }

    const err = new Error("Invalid share partner mode");
    err.statusCode = 400;
    throw err;
}

/**
 * Create SharedPackageGroup and push linked subscriptions onto both members.
 * Primary keeps pricePaid; secondary pricePaid is 0.
 */
async function enrollSharedOnMembers({
    primaryMember,
    secondaryMember,
    packageToAssign,
    snapshot,
    startDate,
    endDate,
    cashPaid,
    discountPercent = 0,
    paymentPlan,
    createdBy,
    approvedBy,
    salesManager = null,
    isRenewal = false,
    isUpgrade = false,
    primarySubscriptionId,
    secondarySubscriptionId,
    startsNowOrPast = true,
    generateMemberId,
    generateBarcode,
} = {}) {
    const sharedSnapshot = { ...snapshot, isShared: true };

    const group = await SharedPackageGroup.create({
        package: packageToAssign,
        packageSnapshot: sharedSnapshot,
        startDate,
        endDate,
        subscriptionStatus: "active",
        sessionsUsed: 0,
        classCreditsUsed: 0,
        freezeDaysUsed: 0,
        invitationsUsed: 0,
        holders: [
            {
                member: primaryMember._id,
                shareRole: "primary",
                subscriptionId: primarySubscriptionId,
            },
            {
                member: secondaryMember._id,
                shareRole: "secondary",
                subscriptionId: secondarySubscriptionId,
            },
        ],
        pricePaid: cashPaid,
        createdBy,
        approvedBy: approvedBy || createdBy,
    });

    async function promote(member) {
        if (!member.memberId) {
            member.memberId = await generateMemberId();
            member.barcode = generateBarcode(member.memberId);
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
    }

    await promote(primaryMember);
    await promote(secondaryMember);

    const baseSub = {
        package: packageToAssign,
        packageSnapshot: sharedSnapshot,
        startDate,
        endDate,
        discountPercent: Number(discountPercent) || 0,
        sessionsUsed: 0,
        classCreditsUsed: 0,
        subscriptionStatus: "active",
        isUpgrade: Boolean(isUpgrade),
        createdBy,
        approvedBy: approvedBy || createdBy,
        sharedGroupId: group._id,
    };

    primaryMember.subscriptions = primaryMember.subscriptions || [];
    primaryMember.subscriptions.push({
        ...baseSub,
        subscriptionId: primarySubscriptionId,
        pricePaid: cashPaid,
        isRenewal: Boolean(isRenewal),
        shareRole: "primary",
        salesManager: salesManager || null,
        ...(paymentPlan ? { paymentPlan } : {}),
    });

    const secondaryHad = (secondaryMember.subscriptions || []).length > 0;
    secondaryMember.subscriptions = secondaryMember.subscriptions || [];
    secondaryMember.subscriptions.push({
        ...baseSub,
        subscriptionId: secondarySubscriptionId,
        pricePaid: 0,
        isRenewal: secondaryHad,
        shareRole: "secondary",
        salesManager: null,
    });

    if (typeof primaryMember.markModified === "function") {
        primaryMember.markModified("subscriptions");
    }
    if (typeof secondaryMember.markModified === "function") {
        secondaryMember.markModified("subscriptions");
    }

    return group;
}

module.exports = {
    tenantHasSharedPackages,
    isEffectivelyShared,
    isSharedSubscription,
    assertSharedFeatureOrThrow,
    applyGroupPoolToMember,
    loadSharedGroup,
    syncHoldersFromGroup,
    burnSharedSubscriptionSession,
    burnSharedClassCredit,
    debitSharedFreezeDays,
    debitSharedInvitation,
    getSharedPoolUsage,
    closeSharedGroupWithPartner,
    assertTransferAllowedForSubscription,
    resolveSharePartner,
    enrollSharedOnMembers,
};

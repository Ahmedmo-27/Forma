/**
 * Shared multi-holder package helpers — pooled sessions / session credits / freeze / invitations.
 */
const SharedPackageGroup = require("../models/SharedPackageGroup");
const Member = require("../models/Member");
const { getEffectiveFeatures } = require("../models/Tenant");
const {
    isSessionPackage,
    subscriptionSessionLimit,
    subscriptionPackageTerms,
    isClosedSubscription,
    settleMembershipAfterPackageClose,
    closeRefundedSubscription,
} = require("./subscriptionUtils");
const {
    hasSessionPool,
    sessionCreditLimit,
    includesOpenGym,
    UNLIMITED_SESSION_CREDITS,
} = require("./sessionPackageUtils");

function tenantHasSharedPackages(tenant, plan) {
    const features = getEffectiveFeatures(tenant, plan) || [];
    return features.includes("shared_packages");
}

function isEffectivelyShared({ catalogPackage, shareAsShared = false, snapshot } = {}) {
    if (shareAsShared) return true;
    if (snapshot?.isShared) return true;
    return Boolean(catalogPackage?.isShared);
}

/**
 * Total holders for a shared sale. Catalog `sharedMemberCount` when the package
 * is marked shared; forced `shareAsShared` on a non-shared catalog package stays at 2.
 */
function resolveSharedMemberCount({ catalogPackage, snapshot } = {}) {
    const fromSnap = Number(snapshot?.sharedMemberCount);
    if (Number.isFinite(fromSnap) && fromSnap >= 2) {
        return Math.min(10, Math.floor(fromSnap));
    }
    if (catalogPackage?.isShared || snapshot?.isShared) {
        const n = Number(catalogPackage?.sharedMemberCount) || 2;
        return Math.min(10, Math.max(2, Math.floor(n)));
    }
    return 2;
}

/**
 * Normalize request body / exception doc into a sharePartners array.
 * Accepts `sharePartners[]` or legacy single `sharePartner`.
 */
function normalizeSharePartnersPayload(body = {}) {
    if (Array.isArray(body.sharePartners) && body.sharePartners.length > 0) {
        return body.sharePartners.filter((p) => p && p.mode);
    }
    if (body.sharePartner?.mode) {
        return [body.sharePartner];
    }
    return [];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Concurrent equal windows for unlimited shared packages:
 * same start for every holder; endDate = start + floor(fullWindow / N).
 */
function splitSharedUnlimitedEndDate(startDate, fullEndDate, sharedMemberCount) {
    const n = Math.max(2, Math.min(10, Math.floor(Number(sharedMemberCount) || 2)));
    const start = new Date(startDate).getTime();
    const fullEnd = new Date(fullEndDate).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(fullEnd) || fullEnd <= start) {
        return new Date(fullEndDate);
    }
    const totalMs = fullEnd - start;
    const shareMs = Math.max(DAY_MS, Math.floor(totalMs / n));
    return new Date(start + shareMs);
}

/**
 * Apply duration split for shared unlimited sales only.
 * Session-based shared packages keep the full endDate (pooled visits).
 */
function resolveSharedSaleEndDate({
    startDate,
    fullEndDate,
    wantsShared = false,
    accessType = "unlimited",
    sharedMemberCount = 2,
} = {}) {
    if (!wantsShared || accessType === "sessions") {
        return new Date(fullEndDate);
    }
    return splitSharedUnlimitedEndDate(startDate, fullEndDate, sharedMemberCount);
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
    sub.sessionCreditsUsed = Number(group.sessionCreditsUsed) || 0;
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
 * Consume one session credit from the shared pool (same pattern as session burns).
 * Unlimited session packages do not increment the counter.
 */
async function burnSharedSessionCredit(member, sub) {
    if (!isSharedSubscription(sub)) {
        return { handled: false };
    }
    if (!hasSessionPool(sub)) {
        return {
            handled: true,
            ok: false,
            message: "Cannot check in — this package does not open any sessions",
        };
    }

    const limit = sessionCreditLimit(sub);
    if (limit >= UNLIMITED_SESSION_CREDITS) {
        const group = await loadSharedGroup(sub.sharedGroupId);
        if (!group || ["cancelled", "completed"].includes(group.subscriptionStatus)) {
            return {
                handled: true,
                ok: false,
                message: "Cannot check in — this shared package has no session credits left",
            };
        }
        applyGroupPoolToMember(member, group);
        return { handled: true, ok: true, completed: false, group };
    }

    const group = await SharedPackageGroup.findOneAndUpdate(
        {
            _id: sub.sharedGroupId,
            subscriptionStatus: { $nin: ["cancelled", "completed"] },
            sessionCreditsUsed: { $lt: limit },
        },
        { $inc: { sessionCreditsUsed: 1 } },
        { new: true }
    );
    if (!group) {
        return {
            handled: true,
            ok: false,
            message: "Cannot check in — this shared package has no session credits left",
        };
    }

    let completed = false;
    if ((Number(group.sessionCreditsUsed) || 0) >= limit && !includesOpenGym(sub)) {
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

    // Mirror freeze status onto every other holder when freeze starts now/past
    for (const partnerHolder of group.holders || []) {
        if (String(partnerHolder.member) === String(member._id)) continue;
        const partner = await Member.findById(partnerHolder.member);
        if (!partner) continue;
        applyGroupPoolToMember(partner, group);
        if (member.status === "frozen" && partner.status === "active") {
            partner.status = "frozen";
        }
        await partner.save();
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
        sessionCreditsUsed: Number(group.sessionCreditsUsed) || 0,
        freezeDaysUsed: Number(group.freezeDaysUsed) || 0,
        invitationsUsed: Number(group.invitationsUsed) || 0,
        subscriptionStatus: group.subscriptionStatus,
        holders: group.holders,
    };
}

/**
 * Close the shared group and every other holder's matching subscription.
 * Caller still cancels the acting member's subscription.
 * Settles membership (guest/expired/active) for each linked holder so N
 * secondaries + primary all drop correctly when this was their only package.
 */
async function closeSharedGroupWithPartner(sub, {
    actorId,
    now = new Date(),
    cancelReason = null,
    skipMemberId = null,
    markRefunded = false,
    clawbackFreePt = false,
} = {}) {
    if (!isSharedSubscription(sub)) return { handled: false };
    const group = await SharedPackageGroup.findById(sub.sharedGroupId);
    if (!group) return { handled: true, group: null };

    const groupAlreadyClosed = isClosedSubscription({
        cancelled: group.subscriptionStatus === "cancelled",
        subscriptionStatus: group.subscriptionStatus,
    });

    if (!groupAlreadyClosed) {
        group.subscriptionStatus = "cancelled";
        group.cancelledAt = now;
        group.cancelledBy = actorId || null;
        await group.save();
    }

    for (const holder of group.holders || []) {
        if (skipMemberId && String(holder.member) === String(skipMemberId)) continue;
        const other = await Member.findById(holder.member);
        if (!other) continue;

        const otherSub = (other.subscriptions || []).find(
            (s) => Number(s.subscriptionId) === Number(holder.subscriptionId)
        );
        let mutated = false;

        if (otherSub && !isClosedSubscription(otherSub)) {
            otherSub.cancelled = true;
            otherSub.cancelledAt = now;
            otherSub.cancelledBy = actorId || null;
            otherSub.subscriptionStatus = "cancelled";
            if (cancelReason) otherSub.cancelReason = cancelReason;
            if (markRefunded) {
                otherSub.refunded = true;
                otherSub.refundedAt = now;
                otherSub.refundedBy = actorId || null;
                if (!otherSub.refundReason && cancelReason) {
                    otherSub.refundReason = cancelReason;
                }
                if (otherSub.reviewStatus === "under_review") {
                    otherSub.reviewStatus = "denied";
                    otherSub.reviewedBy = actorId || null;
                    otherSub.reviewedAt = now;
                    if (!otherSub.reviewReason && cancelReason) {
                        otherSub.reviewReason = cancelReason;
                    }
                }
            }
            closeRefundedSubscription(otherSub, now);
            mutated = true;
            other.userlog = other.userlog || [];
            other.userlog.push({
                type: "other",
                text: markRefunded
                    ? "Shared package refunded with linked member"
                    : "Shared package cancelled with linked member",
                createdBy: actorId || null,
            });
        }

        if (otherSub && clawbackFreePt) {
            const freePt = Number(otherSub.packageSnapshot?.free_pt_sessions) || 0;
            if (freePt > 0) {
                other.PT_sessions = Math.max(0, (other.PT_sessions || 0) - freePt);
                mutated = true;
            }
        }

        settleMembershipAfterPackageClose(other, now, actorId);
        mutated = true;

        if (mutated) {
            if (typeof other.markModified === "function") other.markModified("subscriptions");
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
 * `excludeMemberIds` blocks duplicates of primary / already-resolved partners.
 */
async function resolveSharePartner(sharePartner, {
    primaryMember,
    actorId,
    tenantId,
    helpers,
    excludeMemberIds = [],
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

    const excluded = new Set(
        [primaryMember?._id, ...excludeMemberIds]
            .filter(Boolean)
            .map((id) => String(id))
    );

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
        if (excluded.has(String(partner._id))) {
            const err = new Error("Each share partner must be a different person");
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
 * Resolve all share partners for a shared sale (exactly sharedMemberCount - 1).
 */
async function resolveSharePartners(sharePartners, {
    primaryMember,
    actorId,
    tenantId,
    helpers,
    sharedMemberCount = 2,
} = {}) {
    const expected = Math.max(1, (Number(sharedMemberCount) || 2) - 1);
    const list = Array.isArray(sharePartners) ? sharePartners.filter((p) => p && p.mode) : [];
    if (list.length !== expected) {
        const err = new Error(
            `Shared packages require exactly ${expected} share partner${expected === 1 ? "" : "s"}`
        );
        err.statusCode = 400;
        throw err;
    }

    const resolved = [];
    const seenSystemIds = new Set();
    const seenPhones = new Set();

    for (const payload of list) {
        if (payload.mode === "existing") {
            const sid = String(payload.systemId || "").trim().toLowerCase();
            if (sid && seenSystemIds.has(sid)) {
                const err = new Error("Each share partner must be a different person");
                err.statusCode = 400;
                throw err;
            }
            if (sid) seenSystemIds.add(sid);
        }
        if (payload.mode === "new") {
            const phone = String(payload.phone || "").trim().toLowerCase();
            if (phone && seenPhones.has(phone)) {
                const err = new Error("Each share partner must use a different phone number");
                err.statusCode = 400;
                throw err;
            }
            if (phone) seenPhones.add(phone);
        }

        const result = await resolveSharePartner(payload, {
            primaryMember,
            actorId,
            tenantId,
            helpers,
            excludeMemberIds: resolved.map((r) => r.partner._id),
        });
        resolved.push(result);
    }

    return resolved;
}

/**
 * Create SharedPackageGroup and push linked subscriptions onto all holders.
 * Primary keeps pricePaid; secondaries get pricePaid 0.
 *
 * Backward compatible: accepts legacy `secondaryMember` + `secondarySubscriptionId`
 * or `secondaryMembers: [{ member, subscriptionId }]`.
 */
async function enrollSharedOnMembers({
    primaryMember,
    secondaryMember,
    secondaryMembers,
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
    /** Sale date for back-dated records (imports). Defaults to now via timestamps. */
    soldAt = null,
} = {}) {
    let partners = Array.isArray(secondaryMembers) && secondaryMembers.length > 0
        ? secondaryMembers
        : null;
    if (!partners && secondaryMember) {
        partners = [{
            member: secondaryMember,
            subscriptionId: secondarySubscriptionId,
        }];
    }
    if (!partners || partners.length < 1) {
        const err = new Error("At least one share partner is required");
        err.statusCode = 400;
        throw err;
    }

    const sharedMemberCount = partners.length + 1;
    const sharedSnapshot = {
        ...snapshot,
        isShared: true,
        sharedMemberCount,
    };

    const holders = [
        {
            member: primaryMember._id,
            shareRole: "primary",
            subscriptionId: primarySubscriptionId,
        },
        ...partners.map((p) => ({
            member: p.member._id,
            shareRole: "secondary",
            subscriptionId: p.subscriptionId,
        })),
    ];

    const group = await SharedPackageGroup.create({
        package: packageToAssign,
        packageSnapshot: sharedSnapshot,
        startDate,
        endDate,
        subscriptionStatus: "active",
        sessionsUsed: 0,
        sessionCreditsUsed: 0,
        freezeDaysUsed: 0,
        invitationsUsed: 0,
        sharedMemberCount,
        holders,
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
    for (const p of partners) {
        await promote(p.member);
    }

    const baseSub = {
        package: packageToAssign,
        packageSnapshot: sharedSnapshot,
        startDate,
        endDate,
        discountPercent: Number(discountPercent) || 0,
        sessionsUsed: 0,
        sessionCreditsUsed: 0,
        subscriptionStatus: "active",
        reviewStatus: "under_review",
        isUpgrade: Boolean(isUpgrade),
        createdBy,
        approvedBy: approvedBy || createdBy,
        sharedGroupId: group._id,
        ...(soldAt ? { createdAt: soldAt, updatedAt: soldAt } : {}),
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

    for (const p of partners) {
        const secondaryHad = (p.member.subscriptions || []).length > 0;
        p.member.subscriptions = p.member.subscriptions || [];
        p.member.subscriptions.push({
            ...baseSub,
            subscriptionId: p.subscriptionId,
            pricePaid: 0,
            isRenewal: secondaryHad,
            shareRole: "secondary",
            salesManager: null,
        });
        if (typeof p.member.markModified === "function") {
            p.member.markModified("subscriptions");
        }
    }

    if (typeof primaryMember.markModified === "function") {
        primaryMember.markModified("subscriptions");
    }

    return group;
}

module.exports = {
    tenantHasSharedPackages,
    isEffectivelyShared,
    resolveSharedMemberCount,
    normalizeSharePartnersPayload,
    splitSharedUnlimitedEndDate,
    resolveSharedSaleEndDate,
    isSharedSubscription,
    assertSharedFeatureOrThrow,
    applyGroupPoolToMember,
    loadSharedGroup,
    syncHoldersFromGroup,
    burnSharedSubscriptionSession,
    burnSharedSessionCredit,
    debitSharedFreezeDays,
    debitSharedInvitation,
    getSharedPoolUsage,
    closeSharedGroupWithPartner,
    assertTransferAllowedForSubscription,
    resolveSharePartner,
    resolveSharePartners,
    enrollSharedOnMembers,
};

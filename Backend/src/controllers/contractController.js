const mongoose = require("mongoose");
const Member = require("../models/Member");
const PackageExceptionRequest = require("../models/PackageExceptionRequest");
const User = require("../models/User");
const ContractSignature = require("../models/ContractSignature");
const SharedPackageGroup = require("../models/SharedPackageGroup");
const { parsePagination, buildPagination } = require("../utils/pagination");
const { isSameDay, zonedMidnightUtc, addLocalDays, CAIRO_ZONE, subscriptionSalePrice } = require("../utils/revenueUtils");
const { resolveSubscriptionPackage } = require("../utils/packageSnapshot");
const { isForfeitedCancellation, getReviewStatus } = require("../utils/subscriptionUtils");
const { createdAtRange, loadDropInContracts, parseContractTypeFilter, summarizeDropInRows } = require("../utils/dropInContracts");
const { memberSaleLocationFilter, subscriptionInLocationScope } = require("../utils/locationScope");

const FINANCE_ROLES = ["Accountant", "Owner", "General Manager", "Sales Manager"];

const PACKAGE_FIELDS = "name duration activityType categoryId price freezeLimitDays invitationLimit renewalDiscountPercent hasException description";

const userRefId = (ref) => ref?._id?.toString?.() ?? ref?.toString?.() ?? null;

const matchAcceptedRequest = (requests, memberId, sub, timeZone = CAIRO_ZONE) =>
    requests.find(
        (req) =>
            req.member.toString() === memberId.toString() &&
            req.pricePaid === sub.pricePaid &&
            isSameDay(new Date(req.startDate), new Date(sub.startDate), timeZone)
    );

const resolveContractMeta = (sub, memberId, acceptedRequests, financeUserIds, timeZone = CAIRO_ZONE) => {
    const matched = matchAcceptedRequest(acceptedRequests, memberId, sub, timeZone);

    if (sub.approvedBy) {
        const salesManager = sub.salesManager ?? matched?.proposedBy ?? null;
        return {
            approvedBy: sub.approvedBy,
            salesManager,
            // Keep direct_assignment when no sales person; attributed sales are standard_sale
            // unless they came from an accepted package request.
            source: matched
                ? "approved_request"
                : (salesManager ? "standard_sale" : "direct_assignment"),
        };
    }

    if (matched) {
        return {
            approvedBy: matched.reviewedBy,
            salesManager: matched.proposedBy,
            source: "approved_request",
        };
    }

    const createdById = userRefId(sub.createdBy);
    if (createdById && financeUserIds.has(createdById) && !sub.salesManager) {
        return {
            approvedBy: sub.createdBy,
            salesManager: null,
            source: "direct_assignment",
        };
    }

    if (sub.createdBy) {
        return {
            approvedBy: sub.createdBy,
            salesManager: sub.salesManager || null,
            source: "standard_sale",
        };
    }

    return null;
};

/** Sales reps only see contracts they sold (salesManager) or personally created. */
const isSalesOwnContract = (sub, meta, salesUserId) => {
    if (!salesUserId) return false;
    return userRefId(meta.salesManager) === salesUserId || userRefId(sub.createdBy) === salesUserId;
};

const inDateRange = (date, dateFrom, dateTo, timeZone = CAIRO_ZONE) => {
    const d = new Date(date);
    if (isNaN(d.getTime())) return false;
    if (dateFrom) {
        const start = zonedMidnightUtc(dateFrom, timeZone);
        if (d < start) return false;
    }
    if (dateTo) {
        const nextDay = zonedMidnightUtc(addLocalDays(dateTo, 1), timeZone);
        if (d >= nextDay) return false;
    }
    return true;
};

/** Start/end filters look for packages, so drop-ins are left out unless the type asks for drop-ins only. */
const showsDropIns = (typeScope, { startFrom, startTo, endFrom, endTo } = {}) =>
    typeScope.includeDropIns && !(typeScope.includeSubscriptions && (startFrom || startTo || endFrom || endTo));

/** salesRep matches the sales person named on the contract row (packages and drop-ins). */
const isSoldBy = (salesManager, salesRep) => !salesRep || userRefId(salesManager) === String(salesRep);

/** Contracts-page filters on sales person and start/end days, shared with the Excel export. A drop-in row is its own meta. */
const matchesContractFilters = (sub, meta, query = {}, timeZone = CAIRO_ZONE) => {
    const { salesRep, startFrom, startTo, endFrom, endTo } = query;
    if (!isSoldBy(meta.salesManager, salesRep)) return false;
    if ((startFrom || startTo) && !(sub.startDate && inDateRange(sub.startDate, startFrom, startTo, timeZone))) return false;
    if ((endFrom || endTo) && !(sub.endDate && inDateRange(sub.endDate, endFrom, endTo, timeZone))) return false;
    return true;
};

/** Compact payment-plan projection for accounting contract views. */
const serializeContractPaymentPlan = (plan) => {
    if (!plan || typeof plan !== "object") return null;
    const payments = Array.isArray(plan.payments)
        ? plan.payments.map((entry) => ({
            at: entry.at,
            amount: entry.amount,
            method: entry.method || null,
            kind: entry.kind || null,
            installmentIndex: entry.installmentIndex ?? null,
            note: entry.note || null,
        }))
        : [];
    const methods = [];
    for (const entry of payments) {
        if (entry.method && !methods.includes(entry.method)) methods.push(entry.method);
    }
    return {
        mode: plan.mode || null,
        listPrice: plan.listPrice ?? null,
        amountPaidTotal: plan.amountPaidTotal ?? 0,
        balanceDue: plan.balanceDue ?? 0,
        status: plan.status || null,
        deposit: plan.deposit
            ? {
                initialPaid: plan.deposit.initialPaid ?? null,
                settleBy: plan.deposit.settleBy || null,
                settleByMode: plan.deposit.settleByMode || null,
            }
            : undefined,
        installments: Array.isArray(plan.installments) ? plan.installments : undefined,
        payments,
        methods,
        primaryMethod: methods[0] || null,
        restriction: plan.restriction
            ? { blockedForPayment: Boolean(plan.restriction.blockedForPayment) }
            : undefined,
    };
};

/** Fills signed / signedAt / signerName on the page's package rows. */
async function attachSignatures(pageItems) {
    const signatures = pageItems.length
        ? await ContractSignature.find({
            subscription: { $in: pageItems.filter((c) => c.type !== "drop_in").map((c) => c._id) },
        })
            .select("subscription signedAt signerName")
            .lean()
        : [];
    const signedBySub = new Map(signatures.map((s) => [String(s.subscription), s]));
    for (const item of pageItems) {
        if (item.type === "drop_in") continue;
        const signature = signedBySub.get(String(item._id));
        item.signed = Boolean(signature);
        item.signedAt = signature?.signedAt || null;
        item.signerName = signature?.signerName || null;
    }
}

/** Fills sharedMembers (the other holders) on the page's shared packages. */
async function attachSharedMembers(pageItems) {
    // Recover sharedGroupId when snapshot says shared but the sub field is missing.
    const orphanShared = pageItems.filter(
        (item) => item.isShared && !item.sharedGroupId && item.member?._id != null
    );
    if (orphanShared.length) {
        const orphanGroups = await SharedPackageGroup.find({
            $or: orphanShared.map((item) => ({
                holders: {
                    $elemMatch: {
                        member: item.member._id,
                        subscriptionId: item.subscriptionId,
                    },
                },
            })),
        })
            .select("holders sharedMemberCount")
            .lean();

        for (const item of orphanShared) {
            const match = orphanGroups.find((group) =>
                (group.holders || []).some(
                    (holder) =>
                        String(holder.member) === String(item.member._id)
                        && Number(holder.subscriptionId) === Number(item.subscriptionId)
                )
            );
            if (!match) continue;
            item.sharedGroupId = match._id;
            if (!item.sharedMemberCount && match.sharedMemberCount) {
                item.sharedMemberCount = match.sharedMemberCount;
            }
        }
    }

    const sharedGroupIds = [
        ...new Set(
            pageItems
                .filter((item) => item.sharedGroupId)
                .map((item) => String(item.sharedGroupId))
        ),
    ];
    if (sharedGroupIds.length) {
        const groupObjectIds = sharedGroupIds
            .filter((id) => mongoose.Types.ObjectId.isValid(id))
            .map((id) => new mongoose.Types.ObjectId(id));

        const [groups, coHolderMembers] = await Promise.all([
            SharedPackageGroup.find({ _id: { $in: groupObjectIds } })
                .select("holders sharedMemberCount")
                .lean(),
            // Resolve partners from member subscriptions too — survives missing/orphaned groups.
            Member.find({ "subscriptions.sharedGroupId": { $in: groupObjectIds } })
                .select("name systemId memberId status subscriptions.sharedGroupId subscriptions.shareRole")
                .lean(),
        ]);

        const holdersByGroup = new Map();
        const holdersByIdCache = new Map(
            coHolderMembers.map((m) => [String(m._id), m])
        );
        const missingHolderIds = [
            ...new Set(
                groups.flatMap((group) =>
                    (group.holders || []).map((holder) => String(holder.member))
                )
            ),
        ].filter((id) => !holdersByIdCache.has(id));

        if (missingHolderIds.length) {
            const extra = await Member.find({ _id: { $in: missingHolderIds } })
                .select("name systemId memberId status")
                .lean();
            for (const m of extra) holdersByIdCache.set(String(m._id), m);
        }

        for (const group of groups) {
            const fromGroup = (group.holders || []).map((holder) => {
                const m = holdersByIdCache.get(String(holder.member));
                if (!m) return null;
                return {
                    _id: m._id,
                    name: m.name,
                    systemId: m.systemId,
                    memberId: m.memberId,
                    status: m.status,
                    shareRole: holder.shareRole || null,
                };
            }).filter(Boolean);
            holdersByGroup.set(String(group._id), fromGroup);
        }

        for (const m of coHolderMembers) {
            for (const sub of m.subscriptions || []) {
                if (!sub.sharedGroupId) continue;
                const gid = String(sub.sharedGroupId);
                if (!sharedGroupIds.includes(gid)) continue;
                const list = holdersByGroup.get(gid) || [];
                if (!list.some((h) => String(h._id) === String(m._id))) {
                    list.push({
                        _id: m._id,
                        name: m.name,
                        systemId: m.systemId,
                        memberId: m.memberId,
                        status: m.status,
                        shareRole: sub.shareRole || null,
                    });
                }
                holdersByGroup.set(gid, list);
            }
        }

        for (const item of pageItems) {
            if (!item.sharedGroupId) continue;
            const holders = holdersByGroup.get(String(item.sharedGroupId)) || [];
            const selfId = String(item.member?._id || "");
            item.sharedMembers = holders.filter(
                (holder) => String(holder._id) !== selfId
            );
            if (!item.sharedMemberCount && holders.length) {
                item.sharedMemberCount = holders.length;
            }
        }
    }
}

const getContracts = async (req, res) => {
    try {
        // Auth is enforced by allowRoles("contracts", ...) on the route.
        const timeZone = req.tenant?.settings?.locale?.timezone || CAIRO_ZONE;
        const { page, limit, skip } = parsePagination(req.query);
        const { dateFrom, dateTo, reviewStatus: reviewStatusFilter } = req.query;
        // type: "subscription" | "drop_in" | "drop_in_gym" | "drop_in_class" (omit for all)
        const typeScope = parseContractTypeFilter(req.query.type);
        const { includeSubscriptions } = typeScope;
        // Drop-ins have no review step, so that filter shows packages only.
        const includeDropIns = showsDropIns(typeScope, req.query) && !reviewStatusFilter;
        const salesScoped = req.user?.role === "Sales";
        const salesUserId = salesScoped
            ? (req.user.id?.toString() || req.user._id?.toString() || null)
            : null;

        // Contracts belong to the branch they were sold at (members are gym-wide).
        const memberFilter = {
            "subscriptions.0": { $exists: true },
            ...memberSaleLocationFilter(req.locationScope),
        };
        // Skip members with no sale in the range; the loop below still checks each subscription.
        const addedRange = createdAtRange(dateFrom, dateTo, timeZone);
        if (addedRange) {
            memberFilter.subscriptions = {
                $elemMatch: { $or: [{ createdAt: addedRange }, { createdAt: null, startDate: addedRange }] },
            };
        }

        const [members, acceptedRequests, financeUsers, allDropInRows] = await Promise.all([
            (includeSubscriptions ? Member.find(memberFilter) : Member.find({ _id: null }))
                // Without this every member ships its whole activity log. Not lean: rows rely on schema defaults.
                .select("name systemId memberId status assignedSales subscriptions")
                .populate(`subscriptions.package`, PACKAGE_FIELDS)
                .populate("subscriptions.createdBy", "name email role")
                .populate("subscriptions.approvedBy", "name email role")
                .populate([
                    { path: "subscriptions.salesManager", select: "name email role" },
                    { path: "assignedSales", select: "name email role" },
                ])
                .populate("subscriptions.reviewedBy", "name email role"),
            PackageExceptionRequest.find({ status: "accepted" })
                .select("member pricePaid startDate proposedBy reviewedBy")
                .populate("proposedBy", "name email role")
                .populate("reviewedBy", "name email role"),
            User.find({ role: { $in: FINANCE_ROLES } }).select("_id"),
            includeDropIns
                ? loadDropInContracts({
                    dateFrom,
                    dateTo,
                    timeZone,
                    locationFilter: req.locationFilter || {},
                    salesUserId,
                    kind: typeScope.dropInKind,
                })
                : Promise.resolve([]),
        ]);

        const financeUserIds = new Set(financeUsers.map((u) => u._id.toString()));
        const dropInRows = allDropInRows.filter((row) => matchesContractFilters(row, row, req.query, timeZone));

        const contracts = [];
        let pendingReviewCount = 0;
        members.forEach((member) => {
            member.subscriptions.forEach((sub) => {
                if (!subscriptionInLocationScope(sub, req.locationScope)) return;
                const meta = resolveContractMeta(sub, member._id, acceptedRequests, financeUserIds, timeZone);
                if (!meta) return;
                // Older contracts saved no sales person: name the member's rep, as the targets do.
                meta.salesManager = meta.salesManager || member.assignedSales || null;
                if (salesScoped && !isSalesOwnContract(sub, meta, salesUserId)) return;
                if (!matchesContractFilters(sub, meta, req.query, timeZone)) return;

                const addedAt = sub.createdAt ?? sub.startDate;
                if (!inDateRange(addedAt, dateFrom, dateTo, timeZone)) return;

                const purchasedPkg = resolveSubscriptionPackage(sub);
                const refundAmount = Number(sub.refundAmount) || 0;
                const refunded = Boolean(sub.refunded) || refundAmount > 0;
                const cancelled = isForfeitedCancellation(sub);
                const reviewStatus = getReviewStatus(sub);
                const isPendingReview = reviewStatus === "under_review" && !refunded && !cancelled;
                if (isPendingReview) pendingReviewCount += 1;

                if (reviewStatusFilter) {
                    if (reviewStatusFilter === "under_review") {
                        if (!isPendingReview) return;
                    } else if (reviewStatus !== reviewStatusFilter) {
                        return;
                    }
                }

                const paymentPlan = serializeContractPaymentPlan(sub.paymentPlan);
                const sharedGroupId = sub.sharedGroupId || null;
                const sharedMemberCount = Number(
                    sub.packageSnapshot?.sharedMemberCount
                    ?? purchasedPkg?.sharedMemberCount
                ) || null;
                contracts.push({
                    _id: sub._id,
                    type: "subscription",
                    subscriptionId: sub.subscriptionId,
                    member: {
                        _id: member._id,
                        name: member.name,
                        systemId: member.systemId,
                        memberId: member.memberId,
                        status: member.status,
                    },
                    package: purchasedPkg,
                    packageSnapshot: sub.packageSnapshot || null,
                    startDate: sub.startDate,
                    endDate: sub.endDate,
                    pricePaid: sub.pricePaid,
                    refundAmount,
                    refunded,
                    cancelled,
                    cancelReason: sub.cancelReason || null,
                    reviewStatus,
                    reviewedBy: sub.reviewedBy || null,
                    reviewedAt: sub.reviewedAt || null,
                    reviewReason: sub.reviewReason || null,
                    netPaid: subscriptionSalePrice(sub),
                    discountPercent: sub.discountPercent,
                    isRenewal: sub.isRenewal,
                    hasException: purchasedPkg?.hasException ?? false,
                    createdAt: addedAt,
                    approvedBy: meta.approvedBy,
                    salesManager: meta.salesManager,
                    source: meta.source,
                    paymentPlan,
                    paymentMethod: paymentPlan?.primaryMethod || null,
                    sharedGroupId,
                    shareRole: sub.shareRole || null,
                    isShared: Boolean(
                        sharedGroupId
                        || sub.packageSnapshot?.isShared
                        || purchasedPkg?.isShared
                    ),
                    sharedMemberCount,
                    sharedMembers: [],
                });
            });
        });

        contracts.push(...dropInRows);
        contracts.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        const total = contracts.length;
        const totalRevenue = contracts.reduce((sum, c) => sum + (c.netPaid || 0), 0);
        const dropInSummary = summarizeDropInRows(dropInRows);
        const pageItems = contracts.slice(skip, skip + limit);
        await Promise.all([attachSignatures(pageItems), attachSharedMembers(pageItems)]);

        const currency = req.tenant?.settings?.locale?.currency || "EGP";

        res.json({
            contracts: pageItems,
            count: total,
            pendingReviewCount,
            totalRevenue,
            dropInCount: dropInSummary.count,
            dropInRevenue: dropInSummary.revenue,
            gymDropInCount: dropInSummary.gymCount,
            gymDropInRevenue: dropInSummary.gymRevenue,
            classDropInCount: dropInSummary.classCount,
            classDropInRevenue: dropInSummary.classRevenue,
            currency,
            pagination: buildPagination(page, limit, total),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = {
    getContracts,
    isSalesOwnContract,
    resolveContractMeta,
    serializeContractPaymentPlan,
    showsDropIns,
    matchesContractFilters,
};

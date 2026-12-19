const Member = require("../../models/Member");
const User = require("../../models/User");
const Sale = require("../../models/Sale");
const SalesRepRequest = require("../../models/SalesRepRequest");
const PackageExceptionRequest = require("../../models/PackageExceptionRequest");
const { buildMemberListFilter, buildDateRange } = require("../../utils/memberFilters");
const { redactMemberForViewer } = require("../../utils/memberPrivacy");
const {
    filterUsersByLocationScope,
    memberSaleLocationFilter,
    subscriptionInLocationScope,
} = require("../../utils/locationScope");
const { findStaffInTenant, withMembershipContext } = require("../../utils/staffMembership");
const { formatUserResponse } = require("../../utils/userAbilities");
const {
    resolveContractMeta,
    hasPackageDateFilter,
    isSoldBy,
    matchesContractFilters,
} = require("../../controllers/contractController");
const { loadDropInContracts, parseContractTypeFilter } = require("../../utils/dropInContracts");
const { resolveSubscriptionPackage } = require("../../utils/packageSnapshot");
const { isForfeitedCancellation, subscriptionActivityType } = require("../../utils/subscriptionUtils");
const {
    CAIRO_ZONE,
    subscriptionSalePrice,
    zonedMidnightUtc,
    addLocalDays,
    cairoDayBounds,
    dateRangeError,
} = require("../../utils/revenueUtils");
const { EXPORT_MAX_ROWS } = require("./workbook");
const { featureDecision } = require("../../middleware/accessMiddleware");
const { ForbiddenError, ValidationError } = require("../../utils/errors");
const inboxService = require("../inbox/inboxService");
const {
    locationFilterFor,
    resolveLocationId,
    assertId,
} = require("../retailService");
const { roundMoney } = require("../../utils/retailMath");
const mongoose = require("mongoose");

const oid = (id) => new mongoose.Types.ObjectId(String(id));

const MEMBER_EXPORT_SELECT =
    "systemId memberId name phones status gender source assignedSales current_couch subscriptions createdAt";

function systemIdLabel(value) {
    if (value == null || value === "") return "";
    const raw = String(value).trim();
    if (/^s\d+$/i.test(raw)) return `S${raw.slice(1)}`;
    if (/^\d+$/.test(raw)) return `S${raw}`;
    return raw;
}

function phoneOf(member) {
    const phones = member?.phones;
    if (phones == null || phones === "hidden") return "";
    if (Array.isArray(phones)) return phones.filter(Boolean).join(", ");
    return String(phones);
}

function personName(value) {
    if (!value) return "";
    if (typeof value === "object") return value.name || "";
    return "";
}

function latestSubscription(member) {
    const list = member?.subscriptions;
    if (!Array.isArray(list) || !list.length) return null;
    return list[list.length - 1];
}

/**
 * The subscription the list filter matched (package + type + end date in range),
 * so exported rows match the report screen. Falls back to the latest one.
 */
function matchedSubscription(member, query = {}) {
    const subs = member?.subscriptions || [];
    const pkgVal = query.packageId && !/^all$/i.test(query.packageId) ? String(query.packageId) : null;
    const rawType = query.activityType || query.type;
    const typeVal = rawType && !/^all$/i.test(rawType) ? String(rawType).toLowerCase() : null;
    const byEndDate = !query.dateField || query.dateField === "endDate";
    const hasRange = byEndDate && (query.dateFrom || query.dateTo);
    const activeInPeriod = String(query.statusInPeriod) === "true" && query.status === "active" && hasRange;
    const range = activeInPeriod ? buildDateRange(query.dateFrom, query.dateTo) : null;
    const from = range?.$gte || null;
    const to = range?.$lte || null;
    for (let i = subs.length - 1; i >= 0; i -= 1) {
        const sub = subs[i];
        if (pkgVal && String(sub.package?._id ?? sub.package) !== pkgVal) continue;
        if (typeVal && String(subscriptionActivityType(sub)).toLowerCase() !== typeVal) continue;
        if (activeInPeriod) {
            // "Active during the dates": the package overlapping them (same as the report screen).
            if (!sub.endDate || (from && new Date(sub.endDate) < from)) continue;
            if (to && sub.startDate && new Date(sub.startDate) > to) continue;
            if (sub.refunded || sub.cancelled || sub.subscriptionStatus === "cancelled" || Number(sub.refundAmount) > 0) continue;
            return sub;
        }
        if (hasRange && (!sub.endDate || !inDateRange(sub.endDate, query.dateFrom, query.dateTo))) continue;
        return sub;
    }
    return latestSubscription(member);
}

function packageName(member, sub = latestSubscription(member)) {
    if (!sub) return "";
    const pkg = resolveSubscriptionPackage(sub) || sub.package;
    if (!pkg) return "";
    return typeof pkg === "object" ? (pkg.name || "") : "";
}

function isoDate(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    try {
        return new Intl.DateTimeFormat("en-CA", { timeZone: CAIRO_ZONE }).format(d);
    } catch {
        return d.toISOString().slice(0, 10);
    }
}

function isoDateTime(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return d.toISOString();
}

function inDateRange(date, dateFrom, dateTo, timeZone = CAIRO_ZONE) {
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return false;
    if (dateFrom) {
        const start = zonedMidnightUtc(dateFrom, timeZone);
        if (d < start) return false;
    }
    if (dateTo) {
        const nextDay = zonedMidnightUtc(addLocalDays(dateTo, 1), timeZone);
        if (d >= nextDay) return false;
    }
    return true;
}

function memberListQuery(req) {
    return {
        status: req.query.status,
        search: req.query.search,
        assignedSales: req.query.assignedSales,
        subscribedToday: req.query.subscribedToday,
        transferred: req.query.transferred,
        recent: req.query.recent,
        expiringSoon: req.query.expiringSoon,
        expiringWithinDays: req.query.expiringWithinDays,
        currentCouch: req.query.currentCouch,
        dateFrom: req.query.dateFrom,
        dateTo: req.query.dateTo,
        dateField: req.query.dateField,
        packageId: req.query.packageId,
        gender: req.query.gender,
        transferType: req.query.transferType,
        source: req.query.source,
        activityType: req.query.activityType || req.query.type,
        categories: req.query.categories,
        statusInPeriod: req.query.statusInPeriod,
        locationScope: req.locationScope,
    };
}

/** Slice an in-memory row list for one export part. */
function pageRows(allRows, { offset = 0, limit = EXPORT_MAX_ROWS } = {}) {
    const total = allRows.length;
    const rows = allRows.slice(offset, offset + limit);
    return { rows, total };
}

async function fetchMembers(req, { offset = 0, limit = EXPORT_MAX_ROWS } = {}) {
    const filter = buildMemberListFilter(memberListQuery(req));
    const [total, members] = await Promise.all([
        Member.countDocuments(filter),
        Member.find(filter)
            .select(MEMBER_EXPORT_SELECT)
            .populate("subscriptions.package", "name duration activityType categoryId")
            .populate("assignedSales", "name role")
            .populate("current_couch", "name role")
            .sort({ createdAt: -1, _id: -1 })
            .skip(offset)
            .limit(limit)
            .lean(),
    ]);

    const rows = members.map((raw) => {
        const member = redactMemberForViewer(raw, req.user);
        const sub = matchedSubscription(member, req.query);
        return {
            name: member.name || "",
            memberId: member.memberId ?? "",
            systemId: systemIdLabel(member.systemId),
            phone: phoneOf(member),
            status: member.status || "",
            salesman: personName(member.assignedSales),
            coach: personName(member.current_couch),
            package: packageName(member, sub),
            startDate: isoDate(sub?.startDate),
            endDate: isoDate(sub?.endDate),
            source: member.source || "",
            gender: member.gender || "",
            joined: isoDate(member.createdAt),
        };
    });
    return { rows, total };
}

const MEMBER_COLUMNS = [
    { key: "name", label: "Name", width: 22 },
    { key: "memberId", label: "Member ID", width: 12 },
    { key: "systemId", label: "System ID", width: 12 },
    { key: "phone", label: "Phone", width: 16 },
    { key: "status", label: "Status", width: 12 },
    { key: "salesman", label: "Salesman", width: 18 },
    { key: "coach", label: "Coach", width: 18 },
    { key: "package", label: "Package", width: 18 },
    { key: "startDate", label: "Start date", width: 12 },
    { key: "endDate", label: "End date", width: 12 },
    { key: "source", label: "Source", width: 14 },
    { key: "gender", label: "Gender", width: 10 },
    { key: "joined", label: "Joined", width: 12 },
];

async function fetchStaff(req, page = {}) {
    const usersRaw = await findStaffInTenant(req.user.tenantId, {}, {
        select: "name email role mobile_number createdAt allowedLocationIds canAccessAllLocations tenantId memberships",
        sort: { name: 1 },
        lean: true,
    });
    const users = usersRaw
        .map((u) => withMembershipContext(u, req.user.tenantId))
        .filter(Boolean);
    const scoped = filterUsersByLocationScope(users, req.tenant, req.locationScope)
        .map((u) => formatUserResponse(u));

    const allRows = scoped.map((u) => ({
        name: u.name || "",
        email: u.email || "",
        role: u.role || "",
        phone: u.mobile_number || "",
        createdAt: isoDate(u.createdAt),
    }));
    return pageRows(allRows, page);
}

const STAFF_COLUMNS = [
    { key: "name", label: "Name", width: 22 },
    { key: "email", label: "Email", width: 28 },
    { key: "role", label: "Role", width: 16 },
    { key: "phone", label: "Phone", width: 16 },
    { key: "createdAt", label: "Joined", width: 12 },
];

async function fetchContracts(req, page = {}) {
    const timeZone = req.tenant?.settings?.locale?.timezone || CAIRO_ZONE;
    const { dateFrom, dateTo } = req.query;
    const FINANCE_ROLES = ["Accountant", "Owner", "General Manager", "Sales Manager"];
    const PACKAGE_FIELDS = "name duration activityType categoryId price freezeLimitDays invitationLimit renewalDiscountPercent hasException description";

    const typeScope = parseContractTypeFilter(req.query.type);
    const memberFilter = {
        "subscriptions.0": { $exists: true },
        ...memberSaleLocationFilter(req.locationScope),
    };

    const [members, acceptedRequests, financeUsers] = await Promise.all([
        Member.find(typeScope.includeSubscriptions ? memberFilter : { _id: null })
            .populate("subscriptions.package", PACKAGE_FIELDS)
            .populate("subscriptions.createdBy", "name email role")
            .populate("subscriptions.approvedBy", "name email role")
            .populate([
                { path: "subscriptions.salesManager", select: "name email role" },
                { path: "assignedSales", select: "name email role" },
            ]),
        PackageExceptionRequest.find({ status: "accepted" })
            .populate("proposedBy", "name email role")
            .populate("reviewedBy", "name email role"),
        User.find({ role: { $in: FINANCE_ROLES } }).select("_id"),
    ]);

    const financeUserIds = new Set(financeUsers.map((u) => u._id.toString()));
    const allRows = [];

    for (const member of members) {
        for (const sub of member.subscriptions || []) {
            if (!subscriptionInLocationScope(sub, req.locationScope)) continue;
            const meta = resolveContractMeta(sub, member._id, acceptedRequests, financeUserIds, timeZone);
            if (!meta) continue;
            meta.salesManager = meta.salesManager || member.assignedSales || null;
            if (!matchesContractFilters(sub, meta, req.query, timeZone)) continue;
            const addedAt = sub.createdAt ?? sub.startDate;
            if (!inDateRange(addedAt, dateFrom, dateTo, timeZone)) continue;

            const purchasedPkg = resolveSubscriptionPackage(sub);
            const refundAmount = Number(sub.refundAmount) || 0;
            allRows.push({
                type: "Package",
                memberName: member.name || "",
                systemId: systemIdLabel(member.systemId),
                memberId: member.memberId ?? "",
                package: purchasedPkg?.name || "",
                startDate: isoDate(sub.startDate),
                endDate: isoDate(sub.endDate),
                pricePaid: Number(sub.pricePaid) || 0,
                refundAmount,
                netPaid: subscriptionSalePrice(sub),
                refunded: Boolean(sub.refunded) || refundAmount > 0 ? "Yes" : "No",
                cancelled: isForfeitedCancellation(sub) ? "Yes" : "No",
                salesManager: personName(meta.salesManager),
                approvedBy: personName(meta.approvedBy),
                source: meta.source || "",
                createdAt: isoDate(addedAt),
            });
        }
    }

    const dropIns = !typeScope.includeDropIns || hasPackageDateFilter(req.query) ? [] : await loadDropInContracts({
        dateFrom,
        dateTo,
        timeZone,
        locationFilter: req.locationFilter || {},
        kind: typeScope.dropInKind,
    });
    for (const row of dropIns) {
        if (!isSoldBy(row.salesManager, req.query.salesRep)) continue;
        allRows.push({
            type: row.dropIn?.kind === "session" ? "Class drop-in" : "Gym drop-in",
            memberName: row.member?.name || "",
            systemId: row.member?.systemId != null ? systemIdLabel(row.member.systemId) : "",
            memberId: row.member?.memberId ?? "",
            package: row.package?.name || "",
            startDate: isoDate(row.startDate),
            endDate: isoDate(row.endDate),
            pricePaid: row.pricePaid,
            refundAmount: 0,
            netPaid: row.netPaid,
            refunded: "No",
            cancelled: "No",
            salesManager: personName(row.salesManager),
            approvedBy: personName(row.approvedBy),
            source: "drop_in",
            createdAt: isoDate(row.createdAt),
        });
    }

    allRows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return pageRows(allRows, page);
}

const CONTRACT_COLUMNS = [
    { key: "type", label: "Type", width: 10 },
    { key: "memberName", label: "Member", width: 22 },
    { key: "systemId", label: "System ID", width: 12 },
    { key: "memberId", label: "Member ID", width: 12 },
    { key: "package", label: "Package", width: 18 },
    { key: "startDate", label: "Start date", width: 12 },
    { key: "endDate", label: "End date", width: 12 },
    { key: "pricePaid", label: "Price paid", width: 12 },
    { key: "refundAmount", label: "Refund", width: 10 },
    { key: "netPaid", label: "Net paid", width: 12 },
    { key: "refunded", label: "Refunded", width: 10 },
    { key: "cancelled", label: "Cancelled", width: 10 },
    { key: "salesManager", label: "Sales manager", width: 18 },
    { key: "approvedBy", label: "Approved by", width: 18 },
    { key: "source", label: "Source", width: 16 },
    { key: "createdAt", label: "Created", width: 12 },
];

async function fetchRequests(req, { offset = 0, limit = EXPORT_MAX_ROWS } = {}) {
    const filter = {};
    if (req.query.status && req.query.status !== "all") {
        if (req.query.status === "resolved") filter.status = { $ne: "pending" };
        else filter.status = req.query.status;
    }
    if (req.query.requestedBy) filter.requestedBy = req.query.requestedBy;

    const [total, requests] = await Promise.all([
        SalesRepRequest.countDocuments(filter),
        SalesRepRequest.find(filter)
            .populate("member", "name systemId")
            .populate("requestedBy", "name email")
            .sort({ createdAt: -1 })
            .skip(offset)
            .limit(limit)
            .lean(),
    ]);

    const rows = requests.map((r) => ({
        member: r.member?.name || "",
        systemId: systemIdLabel(r.member?.systemId),
        requestedBy: r.requestedBy?.name || "",
        status: r.status || "",
        createdAt: isoDateTime(r.createdAt),
        updatedAt: isoDateTime(r.updatedAt),
    }));
    return { rows, total };
}

const REQUEST_COLUMNS = [
    { key: "member", label: "Member", width: 22 },
    { key: "systemId", label: "System ID", width: 12 },
    { key: "requestedBy", label: "Requested by", width: 18 },
    { key: "status", label: "Status", width: 12 },
    { key: "createdAt", label: "Created", width: 20 },
    { key: "updatedAt", label: "Updated", width: 20 },
];

async function fetchRetailSales(req, { offset = 0, limit = EXPORT_MAX_ROWS } = {}) {
    const filter = locationFilterFor(req);
    if (req.locationScope?.mode === "one" || req.query.locationId) {
        filter.locationId = oid(await resolveLocationId(req));
    }
    if (req.query.dateFrom || req.query.dateTo) {
        const { start, end } = cairoDayBounds(req.query.dateFrom, req.query.dateTo);
        filter.createdAt = { $gte: start, $lte: end };
    }
    if (req.query.vendorId) {
        assertId(req.query.vendorId, "vendor id");
        filter["items.vendorId"] = oid(req.query.vendorId);
    }
    if (req.query.memberId) {
        assertId(req.query.memberId, "member id");
        filter.memberId = oid(req.query.memberId);
    }
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.receipt && /^\d+$/.test(String(req.query.receipt))) {
        filter.receiptNumber = Number(req.query.receipt);
    }

    const [total, sales] = await Promise.all([
        Sale.countDocuments(filter),
        Sale.find(filter)
            .sort({ createdAt: -1 })
            .skip(offset)
            .limit(limit)
            .populate("cashier", "name username")
            .lean(),
    ]);

    const rows = sales.map((sale) => ({
        receipt: sale.receiptNumber ?? "",
        createdAt: isoDateTime(sale.createdAt),
        items: (sale.items || []).map((i) => `${i.qty}× ${i.name}`).join(", "),
        total: Number(sale.total) || 0,
        paymentMethod: sale.paymentMethod || "",
        member: sale.memberName || "Walk-in",
        status: sale.status || "",
        cashier: sale.cashier?.name || "",
        note: sale.note || "",
    }));
    return { rows, total };
}

const RETAIL_SALES_COLUMNS = [
    { key: "receipt", label: "Receipt", width: 10 },
    { key: "createdAt", label: "Time", width: 20 },
    { key: "items", label: "Items", width: 36 },
    { key: "total", label: "Total", width: 12 },
    { key: "paymentMethod", label: "Payment", width: 12 },
    { key: "member", label: "Member", width: 18 },
    { key: "status", label: "Status", width: 16 },
    { key: "cashier", label: "Cashier", width: 16 },
    { key: "note", label: "Note", width: 24 },
];

function inboxFilters(query = {}) {
    const filters = {};
    if (query.channelType) filters.channelType = String(query.channelType);
    if (query.channelId) filters.channelId = String(query.channelId);
    if (query.status) filters.status = String(query.status);
    if (query.assignedTo) filters.assignedTo = String(query.assignedTo);
    if (query.unread === "true") filters.unread = true;
    if (typeof query.search === "string" && query.search.trim()) {
        filters.search = query.search.trim().slice(0, 80);
    }
    return filters;
}

async function fetchInboxConversations(req, { offset = 0, limit = EXPORT_MAX_ROWS } = {}) {
    const { total, items } = await inboxService.listConversations({
        filters: inboxFilters(req.query),
        userId: req.user.id,
        skip: offset,
        limit,
    });

    const rows = items.map((c) => ({
        contactName: c.contactName || "",
        contactExternalId: c.contactExternalId || "",
        channelType: c.channelType || "",
        status: c.status || "",
        assignedTo: c.assignedTo?.name || "",
        member: c.memberId?.name || "",
        unreadCount: Number(c.unreadCount) || 0,
        lastMessageText: c.lastMessageText || "",
        lastMessageAt: isoDateTime(c.lastMessageAt),
    }));
    return { rows, total };
}

const INBOX_COLUMNS = [
    { key: "contactName", label: "Contact", width: 22 },
    { key: "contactExternalId", label: "External ID", width: 18 },
    { key: "channelType", label: "Channel", width: 12 },
    { key: "status", label: "Status", width: 12 },
    { key: "assignedTo", label: "Assigned to", width: 18 },
    { key: "member", label: "Member", width: 18 },
    { key: "unreadCount", label: "Unread", width: 10 },
    { key: "lastMessageText", label: "Last message", width: 36 },
    { key: "lastMessageAt", label: "Last activity", width: 20 },
];

/** One month's payslips. The export route only checks the role, so payroll access is checked here. */
async function fetchPayroll(req, page) {
    const allowed = req.planFeatures?.includes("payroll")
        && featureDecision(req, "payroll", ["Owner", "General Manager"]) === "allow";
    if (!allowed) throw new ForbiddenError("AUTH_FORBIDDEN", "You do not have access to payroll.");
    const Payslip = require("../../models/Payslip");
    const filter = { period: String(req.query.period || "") };
    // shortcut: the filtered screen sends its payslip ids in the URL, good to about 300 people; send the filters instead beyond that.
    if (req.query.ids) filter._id = { $in: String(req.query.ids).split(",").filter((value) => mongoose.isValidObjectId(value)) };
    const slips = await Payslip.find(filter).sort({ userName: 1 }).lean();
    const rows = slips.map((slip) => {
        const sum = (kind) => roundMoney(slip.lines.filter((l) => l.kind === kind).reduce((total, l) => total + l.amount, 0));
        return {
            period: slip.period,
            name: slip.userName,
            role: slip.roleSnapshot,
            base: sum("base"),
            commission: sum("commission"),
            ptShare: sum("pt_share"),
            bonus: sum("bonus"),
            deductions: slip.deductionsTotal,
            net: slip.net,
            status: slip.status,
            paymentMethod: slip.paymentMethod || "",
            paidAt: isoDateTime(slip.paidAt),
            changes: slip.lines.filter((l) => l.override)
                .map((l) => `${l.label || l.key}: ${l.computedAmount} to ${l.amount} by ${l.override.byName} (${l.override.reason})`)
                .join("; "),
        };
    });
    return pageRows(rows, page);
}

const PAYROLL_COLUMNS = [
    { key: "period", label: "Month", width: 10 },
    { key: "name", label: "Name", width: 24 },
    { key: "role", label: "Role", width: 16 },
    { key: "base", label: "Base salary", width: 14 },
    { key: "commission", label: "Commission", width: 14 },
    { key: "ptShare", label: "PT sessions", width: 14 },
    { key: "bonus", label: "Bonuses", width: 14 },
    { key: "deductions", label: "Deductions", width: 14 },
    { key: "net", label: "Net pay", width: 14 },
    { key: "status", label: "Status", width: 12 },
    { key: "paymentMethod", label: "Paid by", width: 18 },
    { key: "paidAt", label: "Paid at", width: 20 },
    { key: "changes", label: "Changed by hand", width: 50 },
];

/** PT report tables, for the dates and coach on screen. The export route only checks the role, so coaching access is checked here. */
const fetchPtReport = (list, toRow) => async (req, page) => {
    const allowed = req.planFeatures?.includes("coaching")
        && featureDecision(req, "pt_report", ["Head Coach", "Owner", "General Manager"]) === "allow";
    if (!allowed) throw new ForbiddenError("AUTH_FORBIDDEN", "You do not have access to PT reports.");
    const { from, to, coachId } = req.query;
    const problem = dateRangeError(from, to);
    if (problem) throw new ValidationError(problem);
    const report = await require("../ptReport").getPtReport(req, { from, to, coachId: coachId ? String(coachId) : null });
    const rows = list === "clients" && coachId ? report.clients.filter((row) => row.coachId === String(coachId)) : report[list];
    return pageRows(rows.map(toRow), page);
};

const ptMember = (row) => ({ memberId: row.memberId ?? "", name: row.name, phone: phoneOf(row) });
const PT_MEMBER_COLUMNS = [
    { key: "memberId", label: "Member ID", width: 12 },
    { key: "name", label: "Name", width: 24 },
    { key: "phone", label: "Phone", width: 18 },
];

/** @type {Record<string, { sheetName: string, filename: string, columns: object[], fetchRows: (req: any, page?: { offset?: number, limit?: number }) => Promise<{ rows: object[], total: number }> }>} */
const RESOURCES = {
    payroll: {
        sheetName: "Payroll",
        filename: "forma-payroll.xlsx",
        columns: PAYROLL_COLUMNS,
        fetchRows: fetchPayroll,
    },
    "pt-coaches": {
        sheetName: "PT by coach",
        filename: "forma-pt-coaches.xlsx",
        columns: [
            { key: "name", label: "Coach", width: 24 },
            { key: "sessions", label: "Sessions delivered", width: 18 },
            { key: "packages", label: "Packages sold", width: 16 },
            { key: "revenue", label: "Revenue (EGP)", width: 16 },
            { key: "activeClients", label: "Active clients", width: 16 },
            { key: "sessionsLeft", label: "Sessions left", width: 16 },
            { key: "low", label: "Low balance", width: 14 },
            { key: "ending", label: "Expiring in 7 days", width: 18 },
            { key: "replies", label: "Notes written", width: 14 },
            { key: "avgReplyHours", label: "Average response (hours)", width: 22 },
            { key: "onTargetPct", label: "Answered within target (%)", width: 24 },
            { key: "waitingPastTarget", label: "Waiting past target", width: 20 },
            { key: "planPct", label: "Plan follow-through (%)", width: 22 },
            { key: "renewDue", label: "PT packages ended", width: 18 },
            { key: "renewed", label: "Renewed", width: 12 },
            { key: "interested", label: "Asked about PT", width: 16 },
            { key: "interestConverted", label: "Asked, then bought PT", width: 22 },
            { key: "introMembers", label: "Got free PT sessions", width: 20 },
            { key: "introConverted", label: "Free sessions, then bought PT", width: 26 },
        ],
        fetchRows: fetchPtReport("coaches", (row) => ({ ...row, name: row.name || "No coach" })),
    },
    "pt-clients": {
        sheetName: "PT clients",
        filename: "forma-pt-clients.xlsx",
        columns: [
            { key: "lastSessionAt", label: "Last PT session", width: 20 },
            { key: "coach", label: "Coach", width: 24 },
            ...PT_MEMBER_COLUMNS,
            { key: "type", label: "Type", width: 10 },
            { key: "used", label: "Used", width: 10 },
            { key: "total", label: "Total", width: 10 },
            { key: "left", label: "Sessions left", width: 14 },
            { key: "endDate", label: "Expires", width: 14 },
            { key: "status", label: "Status", width: 12 },
        ],
        fetchRows: fetchPtReport("clients", (row) => ({
            ...ptMember(row),
            lastSessionAt: isoDateTime(row.pt.lastSessionAt),
            coach: row.coachName || "No coach",
            type: row.pt.type || "",
            used: row.used_PT_sessions,
            total: row.PT_sessions,
            left: Math.max(0, row.PT_sessions - row.used_PT_sessions),
            endDate: isoDate(row.pt.endDate),
            status: row.pt.status,
        })),
    },
    "pt-sessions": {
        sheetName: "PT sessions",
        filename: "forma-pt-sessions.xlsx",
        columns: [{ key: "at", label: "Date", width: 20 }, ...PT_MEMBER_COLUMNS, { key: "count", label: "Sessions", width: 12 }],
        fetchRows: fetchPtReport("sessions", (row) => ({ ...ptMember(row), at: isoDateTime(row.at), count: row.count })),
    },
    "pt-packages": {
        sheetName: "PT packages sold",
        filename: "forma-pt-packages.xlsx",
        columns: [
            { key: "at", label: "Date", width: 14 },
            ...PT_MEMBER_COLUMNS,
            { key: "sessions", label: "Sessions", width: 12 },
            { key: "amount", label: "Amount (EGP)", width: 16 },
            { key: "endDate", label: "Expires", width: 14 },
        ],
        fetchRows: fetchPtReport("packages", (row) => ({ ...ptMember(row), at: isoDate(row.at), sessions: row.sessions, amount: row.amount, endDate: isoDate(row.endDate) })),
    },
    members: {
        sheetName: "Members",
        filename: "forma-members.xlsx",
        columns: MEMBER_COLUMNS,
        fetchRows: fetchMembers,
    },
    staff: {
        sheetName: "Staff",
        filename: "forma-staff.xlsx",
        columns: STAFF_COLUMNS,
        fetchRows: fetchStaff,
    },
    contracts: {
        sheetName: "Contracts",
        filename: "forma-contracts.xlsx",
        columns: CONTRACT_COLUMNS,
        fetchRows: fetchContracts,
    },
    requests: {
        sheetName: "Requests",
        filename: "forma-requests.xlsx",
        columns: REQUEST_COLUMNS,
        fetchRows: fetchRequests,
    },
    "retail-sales": {
        sheetName: "Retail Sales",
        filename: "forma-retail-sales.xlsx",
        columns: RETAIL_SALES_COLUMNS,
        fetchRows: fetchRetailSales,
    },
    "inbox-conversations": {
        sheetName: "Inbox",
        filename: "forma-inbox.xlsx",
        columns: INBOX_COLUMNS,
        fetchRows: fetchInboxConversations,
    },
};

function listResources() {
    return Object.keys(RESOURCES);
}

function getResource(key) {
    return RESOURCES[key] || null;
}

module.exports = {
    RESOURCES,
    listResources,
    getResource,
    EXPORT_MAX_ROWS,
    pageRows,
    matchedSubscription,
};

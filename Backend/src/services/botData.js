/**
 * Loads the rows Forma Bot counts for a question (services/botQuery.js).
 * Every table follows the page that already shows its data: the same roles and plan feature, the same branch
 * filter and the same counting rules, so the bot and the page agree. No table holds phone numbers or IDs.
 */
const mongoose = require("mongoose");
const Member = require("../models/Member");
const { featureDecision } = require("../middleware/accessMiddleware");
const { memberListDecision } = require("../utils/accessControl");
const { buildMemberListFilter } = require("../utils/memberFilters");
const { memberSaleLocationFilter, subscriptionInLocationScope, scopeLocationIdStrings, filterUsersByLocationScope } = require("../utils/locationScope");
const { findStaffInTenant, withMembershipContext } = require("../utils/staffMembership");
const { resolveSubscriptionPackage } = require("../utils/packageSnapshot");
const { cairoDayBounds, dayKey, subscriptionSalePrice, CAIRO_ZONE } = require("../utils/revenueUtils");
const { dropInSellerId, dropInAmount, refId, subscriptionSellerId } = require("../utils/salesCredit");
const { dropInLocationFilter } = require("../utils/dropInContracts");
const { locationFilterFor } = require("./retailService");
const { roundMoney } = require("../utils/retailMath");
const { isMemberDepositOverdue } = require("./billing/memberPaymentPlan");
const { queryMaxTimeMS, withQueryMaxTime } = require("../config/queryBudgets");
const { zonedParts } = require("./bi/time");
const { TABLES, loadRange, summarise } = require("./botQuery");

const FINANCE = ["Sales Manager", "Owner", "General Manager", "Accountant"];
const DESK = ["Owner", "General Manager", "Sales Manager", "Receptionist", "Sales"];

const has = (req, feature) => Boolean(req.planFeatures?.includes(feature));
const may = (req, key, ...roles) => featureDecision(req, key, roles) === "allow";
const memberScope = (req) => memberListDecision(req.user, { roleAccess: req.tenant?.roleAccess || null, planFeatures: req.planFeatures || null });

/** Who may ask about each table: the rule of the route named beside it. */
const ALLOWED = {
    // GET /users/sales-manager/revenue
    sales: (req) => has(req, "accounting") && FINANCE.includes(req.user.role) && may(req, "reports", "Sales Manager", "Owner", "Accountant"),
    refunds: (req) => ALLOWED.sales(req),
    payments: (req) => ALLOWED.sales(req),
    unpaid: (req) => ALLOWED.sales(req),
    // GET /members
    members: (req) => has(req, "members") && memberScope(req) !== "deny",
    // GET /bi/dashboard, check-in and PT cards. A coach sees only their own clients elsewhere, so not here.
    checkins: (req) => has(req, "members") && has(req, "checkin") && DESK.includes(req.user.role) && may(req, "check_in", ...DESK),
    pt: (req) => has(req, "members") && has(req, "pt_tracking") && ["Owner", "General Manager", "Sales Manager", "Head Coach", "Accountant"].includes(req.user.role)
        && memberScope(req) !== "deny",
    // GET /schedule
    classes: (req) => has(req, "packages") && ["packages", "check_in"].some((key) => may(req, key, "Owner", "Sales Manager", "General Manager", "Receptionist", "Accountant", "Head Coach", "Sales")),
    // GET /app-inbox/bookings
    bookings: (req) => has(req, "mobile_app") && ["check_in", "members"].some((key) => may(req, key, ...DESK)),
    // GET /schedule/slots/:id/waitlist
    waitlist: (req) => has(req, "packages") && ["check_in", "packages"].some((key) => may(req, key, ...DESK, "Head Coach")),
    // GET /retail/reports/summary
    shop: (req) => has(req, "retail") && may(req, "retail_reports", "Accountant", "Owner", "General Manager"),
    products: (req) => ALLOWED.shop(req),
    // GET /users/allTeams
    staff: (req) => has(req, "staff_management") && may(req, "teams_overview", "Owner"),
};

const tablesFor = (req) => Object.keys(TABLES).filter((name) => ALLOWED[name](req));

const timeZoneOf = (req) => req.tenant?.settings?.locale?.timezone || CAIRO_ZONE;
const oid = (id) => new mongoose.Types.ObjectId(String(id));

async function namesOf(Model, ids) {
    const wanted = [...new Set(ids.filter(Boolean).map(String))];
    if (!wanted.length) return new Map();
    const rows = await Model.find({ _id: { $in: wanted } }).select("name").lean();
    return new Map(rows.map((row) => [String(row._id), row.name || ""]));
}

/** Staff can belong to several gyms, so a plain User query would miss some names. */
async function staffNames(req) {
    const staff = await findStaffInTenant(req.user.tenantId, {}, { select: "name", lean: true });
    return new Map(staff.map((user) => [String(user._id), user.name || ""]));
}

const branchNames = (ids) => namesOf(require("../models/Location"), ids);

/** The range in the gym's own days, as a Mongo condition. */
function within(range, timeZone) {
    const { start, end } = cairoDayBounds(range.from, range.to, timeZone);
    return { $gte: start, $lte: end };
}

/** Sales and refunds come from the same records. Rules: utils/revenueBreakdown.js. */
async function loadMoney(req, range, refunds) {
    const DropIn = require("../models/DropIn");
    require("../models/Package");
    const timeZone = timeZoneOf(req);
    const when = within(range, timeZone);
    const [subDate, packDate] = refunds ? ["refundedAt", "refundedAt"] : ["startDate", "createdAt"];
    const [members, dropIns, staff] = await Promise.all([
        Member.find({
            ...memberSaleLocationFilter(req.locationScope),
            $or: [
                { subscriptions: { $elemMatch: { [subDate]: when } } },
                { pt_subscriptions: { $elemMatch: { [packDate]: when } } },
            ],
        }).select("name assignedSales subscriptions pt_subscriptions").populate("subscriptions.package", "name price").lean(),
        refunds ? [] : DropIn.find({ ...dropInLocationFilter(req.locationFilter || {}), createdAt: when })
            .select("kind amount listPrice locationId memberName guestName soldBy createdBy createdAt sessionId memberId")
            .populate("createdBy", "role").populate("memberId", "name assignedSales").populate("sessionId", "name").lean(),
        staffNames(req),
    ]);
    const branches = await branchNames([
        ...members.flatMap((member) => (member.subscriptions || []).map((sub) => sub.locationId)),
        ...dropIns.map((row) => row.locationId),
    ]);
    const rows = [];
    const inRange = (date) => date && date >= when.$gte && date <= when.$lte;
    for (const member of members) {
        const who = { member: member.name || "", memberKey: String(member._id) };
        for (const sub of member.subscriptions || []) {
            if (!inRange(sub[subDate]) || !subscriptionInLocationScope(sub, req.locationScope)) continue;
            const money = refunds ? Number(sub.refundAmount) || 0 : subscriptionSalePrice(sub);
            // As on the Revenue page: a free or fully refunded package is not a sale.
            if (!money) continue;
            const listPrice = Number(sub.packageSnapshot?.price) || 0;
            rows.push({
                ...who,
                kind: "package",
                item: resolveSubscriptionPackage(sub)?.name || "",
                rep: staff.get(subscriptionSellerId(sub, member)) || "",
                branch: branches.get(refId(sub.locationId)) || "",
                renewal: sub.isRenewal ? "yes" : "no",
                money,
                discount: Math.max(0, listPrice - (Number(sub.pricePaid) || 0)),
                reason: sub.refundReason || "",
                date: dayKey(sub[subDate], timeZone),
            });
        }
        for (const pack of member.pt_subscriptions || []) {
            if (!inRange(pack[packDate])) continue;
            const money = refunds ? Number(pack.refundAmount) || 0 : Math.max(0, (Number(pack.pricePaid) || 0) - (Number(pack.refundAmount) || 0));
            if (!money) continue;
            rows.push({
                ...who,
                kind: "pt pack",
                item: `PT ${pack.sessions}`,
                rep: staff.get(refId(member.assignedSales) || refId(pack.createdBy)) || "",
                branch: "", // PT packs store no branch
                renewal: "no",
                money,
                discount: 0,
                reason: pack.refundReason || "",
                date: dayKey(pack[packDate], timeZone),
            });
        }
    }
    for (const dropIn of dropIns) {
        const money = dropInAmount(dropIn);
        if (!money) continue;
        rows.push({
            member: dropIn.memberId?.name || dropIn.memberName || dropIn.guestName || "",
            memberKey: refId(dropIn.memberId) || undefined,
            kind: dropIn.kind === "session" ? "class drop-in" : "gym drop-in",
            item: dropIn.sessionId?.name || "",
            rep: staff.get(dropInSellerId(dropIn)) || "",
            branch: branches.get(refId(dropIn.locationId)) || "",
            renewal: "no",
            money,
            discount: Math.max(0, (Number(dropIn.listPrice) || 0) - money),
            date: dayKey(dropIn.createdAt, timeZone),
        });
    }
    return rows;
}

/** Packages say visa or instapay_bank_transfer (older ones card or transfer), drop-ins and the shop say card or wallet. */
const METHODS = { cash: "cash", visa: "card", card: "card", instapay_bank_transfer: "instapay", transfer: "instapay", wallet: "wallet" };

/**
 * Money on the day it was received, so a deposit and its settlement are two rows. Refunds store no method and are
 * not taken off, except in the shop, where they belong to their receipt. The shop is left out for people who may not see its report.
 */
async function loadPayments(req, range) {
    const DropIn = require("../models/DropIn");
    const Sale = require("../models/Sale");
    require("../models/Package");
    const timeZone = timeZoneOf(req);
    const when = within(range, timeZone);
    const [members, dropIns, shop] = await Promise.all([
        Member.find({
            ...memberSaleLocationFilter(req.locationScope),
            $or: [
                { subscriptions: { $elemMatch: { "paymentPlan.payments": { $elemMatch: { at: when } } } } },
                { subscriptions: { $elemMatch: { startDate: when } } }, // sold without a payment record
                { pt_subscriptions: { $elemMatch: { createdAt: when } } },
            ],
        }).select("name subscriptions pt_subscriptions").populate("subscriptions.package", "name price").maxTimeMS(queryMaxTimeMS()).lean(),
        DropIn.find({ ...dropInLocationFilter(req.locationFilter || {}), createdAt: when })
            .select("kind amount locationId memberName guestName createdAt sessionId memberId paymentMethod")
            .populate("memberId", "name").populate("sessionId", "name").lean(),
        ALLOWED.shop(req)
            ? Sale.find({ ...locationFilterFor(req), createdAt: when }).select("total refundedTotal paymentMethod memberId memberName locationId createdAt").lean()
            : [],
    ]);
    const branches = await branchNames([
        ...members.flatMap((member) => (member.subscriptions || []).map((sub) => sub.locationId)),
        ...[...dropIns, ...shop].map((row) => row.locationId),
    ]);
    const rows = [];
    const add = (at, money, method, row) => {
        if (money > 0 && at >= when.$gte && at <= when.$lte) rows.push({ item: "", ...row, money: roundMoney(money), payment: METHODS[method] || "unknown", date: dayKey(at, timeZone) });
    };
    for (const member of members) {
        const who = { member: member.name || "", memberKey: String(member._id) };
        for (const sub of member.subscriptions || []) {
            if (!subscriptionInLocationScope(sub, req.locationScope)) continue;
            const row = { ...who, kind: "package", item: resolveSubscriptionPackage(sub)?.name || "", branch: branches.get(refId(sub.locationId)) || "" };
            const payments = sub.paymentPlan?.payments || [];
            if (payments.length) for (const { at, amount, method } of payments) add(at, Number(amount), method, row);
            else add(sub.startDate, subscriptionSalePrice({ ...sub, refundAmount: 0 }), null, row);
        }
        for (const pack of member.pt_subscriptions || []) add(pack.createdAt, Number(pack.pricePaid), null, { ...who, kind: "pt pack", item: `PT ${pack.sessions}`, branch: "" });
    }
    for (const dropIn of dropIns) {
        add(dropIn.createdAt, dropInAmount(dropIn), dropIn.paymentMethod, {
            member: dropIn.memberId?.name || dropIn.memberName || dropIn.guestName || "",
            memberKey: refId(dropIn.memberId) || undefined,
            kind: dropIn.kind === "session" ? "class drop-in" : "gym drop-in",
            item: dropIn.sessionId?.name || "",
            branch: branches.get(refId(dropIn.locationId)) || "",
        });
    }
    for (const sale of shop) {
        add(sale.createdAt, (Number(sale.total) || 0) - (Number(sale.refundedTotal) || 0), sale.paymentMethod, {
            member: sale.memberName || "", memberKey: refId(sale.memberId) || undefined, kind: "shop", branch: branches.get(refId(sale.locationId)) || "",
        });
    }
    return rows;
}

/** One row per amount still due. A package's rows add up to its balanceDue, which is what the member's profile shows. */
function unpaidRows(sub, now = new Date()) {
    const plan = sub.paymentPlan;
    const balance = Number(plan?.balanceDue) || 0;
    const closed = sub.refunded || sub.cancelled || ["cancelled", "completed"].includes(sub.subscriptionStatus) || Number(sub.refundAmount) > 0;
    if (closed || !["deposit", "installments"].includes(plan?.mode) || ["settled", "waived", "cancelled"].includes(plan.status) || balance <= 0.001) return [];
    if (plan.mode === "deposit") return [{ owed: roundMoney(balance), due: plan.deposit?.settleBy || null, late: isMemberDepositOverdue(sub, now) }];
    const rows = [];
    let left = balance;
    for (const { status, agreedAmount, paidAmount, dueAt } of plan.installments || []) {
        if (status === "paid" || status === "waived") continue;
        const owed = Math.min(left, (Number(agreedAmount) || 0) - (Number(paidAmount) || 0));
        if (owed <= 0.001) continue;
        left -= owed;
        rows.push({ owed: roundMoney(owed), due: dueAt || null, late: Boolean(dueAt && new Date(dueAt) <= now) });
    }
    // An edited installment can leave a balance that no row holds.
    if (left > 0.01) rows.push({ owed: roundMoney(left), due: null, late: !rows.length && plan.status === "overdue" });
    return rows;
}

async function loadUnpaid(req) {
    require("../models/Package");
    const timeZone = timeZoneOf(req);
    const [members, staff] = await Promise.all([
        Member.find({
            ...memberSaleLocationFilter(req.locationScope),
            subscriptions: { $elemMatch: { "paymentPlan.mode": { $in: ["deposit", "installments"] }, "paymentPlan.status": { $in: ["active", "overdue"] } } },
        }).select("name assignedSales subscriptions").populate("subscriptions.package", "name").maxTimeMS(queryMaxTimeMS()).lean(),
        staffNames(req),
    ]);
    const subs = members.flatMap((member) => (member.subscriptions || []).filter((sub) => subscriptionInLocationScope(sub, req.locationScope)).map((sub) => ({ member, sub, rows: unpaidRows(sub) })));
    const branches = await branchNames(subs.map(({ sub }) => sub.locationId));
    return subs.flatMap(({ member, sub, rows }) => rows.map(({ owed, due, late }) => ({
        member: member.name || "",
        memberKey: String(member._id),
        package: resolveSubscriptionPackage(sub)?.name || "",
        rep: staff.get(subscriptionSellerId(sub, member)) || "",
        branch: branches.get(refId(sub.locationId)) || "",
        plan: sub.paymentPlan.mode,
        late: late ? "yes" : "no",
        owed,
        due: due ? dayKey(due, timeZone) : "",
    })));
}

const AGES = [[18, "under 18"], [25, "18-24"], [35, "25-34"], [45, "35-44"], [55, "45-54"], [101, "55+"]];

/**
 * Age today, and the first birthday from `from` on. A birthdate is a plain date saved at midnight UTC, so it is read in UTC.
 * Nobody is over 100: such a date is a typing mistake or a stand-in for "unknown", and counts as not saved.
 */
function birthFields(birthdate, today, from = today) {
    const born = birthdate ? new Date(birthdate).toISOString().slice(0, 10) : "";
    const age = Number(today.slice(0, 4)) - Number(born.slice(0, 4)) - (today.slice(5) < born.slice(5) ? 1 : 0);
    if (!born || age < 0 || age > 100) return { age: null, agegroup: "", birthday: "" };
    const inYear = (year) => (born.endsWith("02-29") && new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1 ? `${year}-02-28` : `${year}${born.slice(4)}`);
    const year = Number(from.slice(0, 4));
    return { age, agegroup: AGES.find(([under]) => age < under)[1], birthday: inYear(year) >= from ? inYear(year) : inYear(year + 1) };
}

/** A question about how long people have been away. Only then are the visits read, because they are the heaviest part of a member. */
const asksAway = ({ field, where = [] }) => field === "away" || where.some((filter) => filter.field === "away");

/** "Active members away" needs no visits of guests and expired members. */
const withStatus = (members, { where = [] }) => {
    const status = where.find(({ field, is = "is" }) => field === "status" && is === "is")?.value;
    return status ? members.filter((member) => (member.status || "guest") === status) : members;
};

/** Days since each member's last visit to any branch: a check-in, a PT session or an open-gym drop-in, as on the profile. */
async function daysAway(members, timeZone, today) {
    const visits = await withQueryMaxTime(Member.aggregate([
        { $match: { _id: { $in: members.map((member) => member._id) } } },
        { $project: { logs: { $filter: { input: { $ifNull: ["$userlog", []] }, as: "log", cond: { $or: [
            { $in: ["$$log.type", ["check-in", "pt-session"]] },
            { $and: [{ $eq: ["$$log.type", "other"] }, { $eq: [{ $indexOfCP: [{ $ifNull: ["$$log.text", ""] }, "Open gym drop-in"] }, 0] }] },
        ] } } } } },
        { $project: { last: { $max: "$logs.createdAt" } } },
    ]));
    const last = new Map(visits.map((row) => [String(row._id), row.last]));
    // Someone who never came is away since they were added.
    return new Map(members.map((member) => [String(member._id), daysBetween(dayKey(last.get(String(member._id)) || member.createdAt, timeZone), today)]));
}

const daysBetween = (from, to) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86400000));

async function loadMembers(req, range, spec) {
    require("../models/Package");
    const timeZone = timeZoneOf(req);
    const today = dayKey(new Date(), timeZone);
    // A rep or coach without the full list sees their own people, as on their members page.
    const own = memberScope(req) === "scoped" ? { Sales: { assignedSales: req.user.id }, Coach: { currentCouch: req.user.id } }[req.user.role] : null;
    const [members, staff] = await Promise.all([
        Member.find(buildMemberListFilter({ ...own, locationScope: req.locationScope }))
            .select("name status gender source birthdate assignedSales current_couch isBlocked createdAt subscriptions.package subscriptions.packageSnapshot.name subscriptions.endDate")
            .populate("subscriptions.package", "name").lean(),
        staffNames(req),
    ]);
    const away = asksAway(spec) ? await daysAway(withStatus(members, spec), timeZone, today) : null;
    return members.map((member) => {
        const last = member.subscriptions?.at(-1);
        return {
            member: member.name || "",
            memberKey: String(member._id),
            status: member.status || "guest",
            gender: member.gender || "",
            source: member.source || "",
            rep: staff.get(refId(member.assignedSales)) || "",
            coach: staff.get(refId(member.current_couch)) || "",
            package: last?.packageSnapshot?.name || last?.package?.name || "",
            blocked: member.isBlocked ? "yes" : "no",
            joined: dayKey(member.createdAt, timeZone),
            ends: last?.endDate ? dayKey(last.endDate, timeZone) : "",
            ...(away && { away: away.get(String(member._id)) }),
            ...birthFields(member.birthdate, today, range?.from),
        };
    });
}

/** One row per check-in or PT entry, counted by its own day and desk like the Analytics page. */
async function loadVisits(req, range, type) {
    const timeZone = timeZoneOf(req);
    const when = within(range, timeZone);
    const branchIds = scopeLocationIdStrings(req.locationScope);
    const log = { "userlog.type": type, "userlog.createdAt": when, ...(branchIds && { "userlog.locationId": { $in: branchIds.map(oid) } }) };
    const logs = await withQueryMaxTime(Member.aggregate([
        { $match: { userlog: { $elemMatch: { type, createdAt: when } } } },
        { $project: { name: 1, current_couch: 1, "userlog.type": 1, "userlog.createdAt": 1, "userlog.locationId": 1, "userlog.sessionName": 1, "userlog.coachId": 1, "userlog.createdBy": 1, "userlog.sessionCount": 1 } },
        { $unwind: "$userlog" },
        { $match: log },
        {
            $project: {
                name: 1,
                current_couch: 1,
                log: "$userlog",
                date: { $dateToString: { format: "%Y-%m-%d", date: "$userlog.createdAt", timezone: timeZone } },
                hour: { $hour: { date: "$userlog.createdAt", timezone: timeZone } },
            },
        },
    ]));
    const pt = type === "pt-session";
    const [branches, staff] = await Promise.all([branchNames(logs.map((row) => row.log.locationId)), pt ? staffNames(req) : new Map()]);
    return logs.map(({ _id, name, current_couch, log: entry, date, hour }) => ({
        member: name || "",
        memberKey: String(_id),
        branch: branches.get(refId(entry.locationId)) || "",
        class: entry.sessionName || "",
        // As on the coach pages: older records have no coach, so the member's coach now is credited.
        coach: staff.get(refId(entry.coachId === undefined ? current_couch : entry.coachId)) || "",
        sessions: Number(entry.sessionCount) || 1,
        date,
        hour,
    }));
}

const clock = (date, timeZone) => ({ date: dayKey(date, timeZone), hour: zonedParts(date, timeZone).hour });

async function loadClasses(req, range) {
    const SessionSlot = require("../models/SessionSlot");
    require("../models/Session");
    const timeZone = timeZoneOf(req);
    const slots = await SessionSlot.find({ ...locationFilterFor(req), startAt: within(range, timeZone) })
        .select("sessionId locationId coachIds guestCoachName startAt capacity status bookedCount attendees.checkedInAt").populate("sessionId", "name").lean();
    const [branches, staff] = await Promise.all([branchNames(slots.map((slot) => slot.locationId)), staffNames(req)]);
    return slots.map((slot) => ({
        class: slot.sessionId?.name || "",
        coach: (slot.coachIds || []).map((id) => staff.get(String(id))).filter(Boolean).join(", ") || slot.guestCoachName || "",
        branch: branches.get(refId(slot.locationId)) || "",
        status: slot.status,
        places: slot.capacity,
        booked: slot.bookedCount || 0,
        attended: (slot.attendees || []).filter((person) => person.checkedInAt).length,
        ...clock(slot.startAt, timeZone),
    }));
}

async function loadBookings(req, range) {
    const SlotBooking = require("../models/SlotBooking");
    const timeZone = timeZoneOf(req);
    const bookings = await SlotBooking.find({ ...locationFilterFor(req), startAt: within(range, timeZone) })
        .select("sessionName memberName memberId locationId status startAt").lean();
    const branches = await branchNames(bookings.map((row) => row.locationId));
    return bookings.map((row) => ({
        class: row.sessionName || "",
        member: row.memberName || "",
        memberKey: refId(row.memberId),
        branch: branches.get(refId(row.locationId)) || "",
        status: row.status,
        ...clock(row.startAt, timeZone),
    }));
}

/** Entries stay open for a moment after the class starts, until the hold job closes them. */
async function loadWaitlist(req) {
    const WaitlistEntry = require("../models/WaitlistEntry");
    const timeZone = timeZoneOf(req);
    const entries = await WaitlistEntry.find({ ...locationFilterFor(req), status: { $in: WaitlistEntry.ACTIVE_WAITLIST_STATUSES }, startAt: { $gt: new Date() } })
        .select("sessionId memberName memberId locationId status startAt").maxTimeMS(queryMaxTimeMS()).lean();
    const [classes, branches] = await Promise.all([namesOf(require("../models/Session"), entries.map((row) => row.sessionId)), branchNames(entries.map((row) => row.locationId))]);
    return entries.map((row) => ({
        class: classes.get(refId(row.sessionId)) || "",
        member: row.memberName || "",
        memberKey: refId(row.memberId),
        branch: branches.get(refId(row.locationId)) || "",
        status: row.status === "NOTIFIED" ? "held" : "waiting",
        ...clock(row.startAt, timeZone),
    }));
}

/** Refunds are taken off their sale, as in utils/retailMath.js. Shop reports use Cairo days. */
async function loadShop(req, range) {
    const Sale = require("../models/Sale");
    const sales = await Sale.find({ ...locationFilterFor(req), createdAt: within(range, CAIRO_ZONE) })
        .select("items paymentMethod cashier locationId createdAt").lean();
    const [branches, staff] = await Promise.all([branchNames(sales.map((sale) => sale.locationId)), staffNames(req)]);
    return sales.flatMap((sale) => (sale.items || []).map((item) => ({
        product: item.name || "",
        vendor: item.vendorName || "",
        branch: branches.get(refId(sale.locationId)) || "",
        cashier: staff.get(refId(sale.cashier)) || "",
        payment: sale.paymentMethod || "cash",
        units: (Number(item.qty) || 0) - (Number(item.refundedQty) || 0),
        money: (Number(item.lineTotal) || 0) - (Number(item.refundedAmount) || 0),
        gymshare: (Number(item.gymShare) || 0) - (Number(item.refundedGymShare) || 0),
        ...clock(sale.createdAt, CAIRO_ZONE),
    }))).filter((row) => row.units > 0);
}

async function loadProducts(req) {
    const Product = require("../models/Product");
    const products = await Product.find({ ...locationFilterFor(req), active: true }).select("name vendorId locationId price trackStock stockQty lowStockThreshold").lean();
    const [branches, vendors] = await Promise.all([
        branchNames(products.map((product) => product.locationId)),
        namesOf(require("../models/Vendor"), products.map((product) => product.vendorId)),
    ]);
    return products.map((product) => ({
        product: product.name,
        vendor: vendors.get(refId(product.vendorId)) || "",
        branch: branches.get(refId(product.locationId)) || "",
        low: product.trackStock && product.stockQty <= product.lowStockThreshold ? "yes" : "no",
        stock: product.trackStock ? product.stockQty : null, // not counted: no number, not 0
        price: product.price,
    }));
}

async function loadStaff(req) {
    const users = await findStaffInTenant(req.user.tenantId, {}, { select: "name role allowedLocationIds canAccessAllLocations tenantId memberships", lean: true });
    return filterUsersByLocationScope(users.map((user) => withMembershipContext(user, req.user.tenantId)).filter(Boolean), req.tenant, req.locationScope)
        .map((user) => ({ staff: user.name || "", role: user.role || "" }));
}

const LOADERS = {
    sales: (req, range) => loadMoney(req, range, false),
    refunds: (req, range) => loadMoney(req, range, true),
    payments: loadPayments,
    unpaid: loadUnpaid,
    members: loadMembers,
    checkins: (req, range) => loadVisits(req, range, "check-in"),
    pt: (req, range) => loadVisits(req, range, "pt-session"),
    classes: loadClasses,
    bookings: loadBookings,
    waitlist: loadWaitlist,
    shop: loadShop,
    products: loadProducts,
    staff: loadStaff,
};

/** Answers a checked spec, or null when this person may not read that table. */
async function answer(req, spec) {
    if (!ALLOWED[spec.table](req)) return null;
    if (spec.table === "members" && asksAway(spec) && !has(req, "checkin")) return null;
    const rows = await LOADERS[spec.table](req, loadRange(spec), spec);
    return { ...summarise(rows, spec), currency: req.tenant?.settings?.locale?.currency || "EGP", own: spec.table === "members" && ["Sales", "Coach"].includes(req.user.role) && memberScope(req) === "scoped" };
}

module.exports = { ALLOWED, tablesFor, answer, timeZoneOf, loadPayments, loadWaitlist, unpaidRows, birthFields, loadVisits, loadMembers };

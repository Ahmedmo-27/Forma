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
const { withQueryMaxTime } = require("../config/queryBudgets");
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
                rep: staff.get(refId(pack.createdBy)) || "",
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

async function loadMembers(req) {
    require("../models/Package");
    const timeZone = timeZoneOf(req);
    // A rep or coach without the full list sees their own people, as on their members page.
    const own = memberScope(req) === "scoped" ? { Sales: { assignedSales: req.user.id }, Coach: { currentCouch: req.user.id } }[req.user.role] : null;
    const [members, staff] = await Promise.all([
        Member.find(buildMemberListFilter({ ...own, locationScope: req.locationScope }))
            .select("name status gender source assignedSales current_couch isBlocked createdAt subscriptions.package subscriptions.packageSnapshot.name subscriptions.endDate")
            .populate("subscriptions.package", "name").lean(),
        staffNames(req),
    ]);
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
        { $project: { name: 1, "userlog.type": 1, "userlog.createdAt": 1, "userlog.locationId": 1, "userlog.sessionName": 1, "userlog.coachId": 1, "userlog.createdBy": 1, "userlog.sessionCount": 1 } },
        { $unwind: "$userlog" },
        { $match: log },
        {
            $project: {
                name: 1,
                log: "$userlog",
                date: { $dateToString: { format: "%Y-%m-%d", date: "$userlog.createdAt", timezone: timeZone } },
                hour: { $hour: { date: "$userlog.createdAt", timezone: timeZone } },
            },
        },
    ]));
    const pt = type === "pt-session";
    const [branches, staff] = await Promise.all([branchNames(logs.map((row) => row.log.locationId)), pt ? staffNames(req) : new Map()]);
    return logs.map(({ _id, name, log: entry, date, hour }) => ({
        member: name || "",
        memberKey: String(_id),
        branch: branches.get(refId(entry.locationId)) || "",
        class: entry.sessionName || "",
        coach: staff.get(refId(entry.coachId) || refId(entry.createdBy)) || "",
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
    members: loadMembers,
    checkins: (req, range) => loadVisits(req, range, "check-in"),
    pt: (req, range) => loadVisits(req, range, "pt-session"),
    classes: loadClasses,
    bookings: loadBookings,
    shop: loadShop,
    products: loadProducts,
    staff: loadStaff,
};

/** Answers a checked spec, or null when this person may not read that table. */
async function answer(req, spec) {
    if (!ALLOWED[spec.table](req)) return null;
    const rows = await LOADERS[spec.table](req, loadRange(spec));
    return { ...summarise(rows, spec), currency: req.tenant?.settings?.locale?.currency || "EGP", own: spec.table === "members" && ["Sales", "Coach"].includes(req.user.role) && memberScope(req) === "scoped" };
}

module.exports = { ALLOWED, tablesFor, answer, timeZoneOf };

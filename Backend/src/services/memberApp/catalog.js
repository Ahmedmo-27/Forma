/**
 * Member app catalog (Phase 2: read-only showcase).
 *
 * Read-only projections of what a gym offers, for members and guests:
 * packages, the class schedule and drop-in prices. Only items staff marked
 * visibleInApp (the default) are listed, and internal fields (who created a
 * package, exception packages made for one member, ...) never leave the server.
 *
 * Prices are null when the owner hides them (settings.memberApp.catalog.showPrices).
 * Runs inside the member's tenant context (protectMember), so tenant scoping is
 * applied by the tenant plugin.
 */
const mongoose = require("mongoose");
const Package = require("../../models/Package");
const Session = require("../../models/Session");
const SessionSlot = require("../../models/SessionSlot");
const Location = require("../../models/Location");
const SessionCategory = require("../../models/SessionCategory");
const User = require("../../models/User");
const CoachAppProfile = require("../../models/CoachAppProfile");
const {
    allowsOpenGymDropIns,
    allowsSessionDropIns,
    allowsSessionsAndSchedule,
} = require("../../utils/tenantTypeBehavior");
const { getTenantDropInDefaults, asMoney } = require("../../utils/dropInPricing");
const { cairoDayBounds } = require("../../utils/revenueUtils");
const SlotBooking = require("../../models/SlotBooking");
const { findCoveringSubscription } = require("./booking");
const { sessionSplitView } = require("../../utils/sessionPackageUtils");
const { waitlistForSlots, WAITLIST_CUTOFF_MS } = require("./waitlist");
const { photoUrl: coachPhotoUrl } = require("./ptInterest");
const { signedImageUrl } = require("../../utils/signedImage");
const { scheduleLook, classLook } = require("../../utils/classIcons");

const MAX_SCHEDULE_DAYS = 14;
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const idOf = (value) => (value == null ? null : String(value._id || value));

function price(value, showPrices) {
    return showPrices ? asMoney(value, 0) : null;
}

/** Visible-in-app filter that also matches documents created before the flag existed. */
const VISIBLE = { visibleInApp: { $ne: false } };

function nameMap(docs) {
    return new Map(docs.map((d) => [String(d._id), d.name]));
}

function promotionView(line) {
    return {
        type: line.type,
        quantity: Number(line.quantity) || 1,
        name: line.name || "",
    };
}

function packageView(pkg, { showPrices, sessionNames, categoryNames, locationNames }) {
    const sessions = (pkg.opensSessionIds || []).map((id) => sessionNames.get(String(id))).filter(Boolean);
    const categories = (pkg.opensCategoryIds || []).map((id) => categoryNames.get(String(id))).filter(Boolean);
    const branches = pkg.locationScope === "branches"
        ? (pkg.eligibleLocationIds || []).map((id) => locationNames.get(String(id))).filter(Boolean)
        : [];
    return {
        id: String(pkg._id),
        name: pkg.name,
        description: pkg.description || null,
        category: categoryNames.get(idOf(pkg.categoryId)) || null,
        duration: pkg.duration,
        accessType: pkg.accessType === "sessions" ? "sessions" : "unlimited",
        sessionLimit: pkg.accessType === "sessions" ? Number(pkg.sessionLimit) || 0 : null,
        price: price(pkg.price, showPrices),
        freezeLimitDays: Number(pkg.freezeLimitDays) || 0,
        invitationLimit: Number(pkg.invitationLimit) || 0,
        ptSessions: Number(pkg.free_pt_sessions) || 0,
        includesOpenGym: pkg.includesOpenGym !== false,
        opensAllSessions: pkg.opensAllSessions === true,
        sessions,
        sessionCategories: categories,
        sessionCredits: Number(pkg.sessionCredits) || 0,
        sessionSplit: sessionSplitView(pkg, new Map([...sessionNames, ...categoryNames])),
        shared: pkg.isShared === true ? { members: Number(pkg.sharedMemberCount) || 2 } : null,
        branches,
        promotions: (pkg.promotions || []).map(promotionView),
    };
}

/** Packages anyone can buy at the gym: active, visible, not a one-member exception. */
const BUYABLE = {
    isActive: true,
    hasException: { $ne: true },
    forMember: null,
    ...VISIBLE,
};
const PACKAGE_FIELDS = "name description categoryId duration accessType sessionLimit price freezeLimitDays invitationLimit free_pt_sessions includesOpenGym opensAllSessions opensSessionIds opensCategoryIds sessionCredits sessionAllocations isShared sharedMemberCount locationScope eligibleLocationIds promotions";
const PACKAGE_SORT = { price: 1, name: 1, _id: 1 };

/** Category filter value for packages without a category. */
const NO_CATEGORY = "none";
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 50;
const MAX_SEARCH_LENGTH = 60;

async function listCatalogPackages({ showPrices }) {
    const packages = await Package.find(BUYABLE)
        .select(PACKAGE_FIELDS)
        .sort(PACKAGE_SORT)
        .lean()
        .exec();
    return packageViews(packages, showPrices);
}

/** Card view of each package, with session, category and branch ids resolved to names. */
async function packageViews(packages, showPrices) {
    const sessionIds = new Set();
    const categoryIds = new Set();
    const locationIds = new Set();
    for (const pkg of packages) {
        (pkg.opensSessionIds || []).forEach((id) => sessionIds.add(String(id)));
        (pkg.opensCategoryIds || []).forEach((id) => categoryIds.add(String(id)));
        if (pkg.categoryId) categoryIds.add(String(pkg.categoryId));
        (pkg.eligibleLocationIds || []).forEach((id) => locationIds.add(String(id)));
    }
    const [sessions, categories, locations] = await Promise.all([
        sessionIds.size
            ? Session.find({ _id: { $in: [...sessionIds] }, isActive: true }).select("name").lean().exec()
            : [],
        categoryIds.size
            ? SessionCategory.find({ _id: { $in: [...categoryIds] } }).select("name").lean().exec()
            : [],
        locationIds.size
            ? Location.find({ _id: { $in: [...locationIds] } }).select("name").lean().exec()
            : [],
    ]);
    const maps = {
        showPrices,
        sessionNames: nameMap(sessions),
        categoryNames: nameMap(categories),
        locationNames: nameMap(locations),
    };
    return packages.map((pkg) => packageView(pkg, maps));
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The package categories members can browse: each with how many buyable
 * packages it holds and its lowest price. Packages without a category are
 * grouped under id "none" (name null), listed last.
 */
async function listCatalogCategories({ showPrices }) {
    const rows = await Package.find(BUYABLE).select("categoryId price").lean().exec();
    const groups = new Map();
    for (const row of rows) {
        const id = idOf(row.categoryId) || NO_CATEGORY;
        const group = groups.get(id) || { id, count: 0, minPrice: null };
        group.count += 1;
        const value = Number(row.price) || 0;
        if (value > 0 && (group.minPrice == null || value < group.minPrice)) group.minPrice = value;
        groups.set(id, group);
    }
    const ids = [...groups.keys()].filter((id) => id !== NO_CATEGORY);
    const names = ids.length
        ? nameMap(await SessionCategory.find({ _id: { $in: ids } }).select("name").lean().exec())
        : new Map();
    const categories = [...groups.values()].map((g) => ({
        id: g.id,
        // A package pointing at a deleted category is shown with the uncategorised ones' label.
        name: g.id === NO_CATEGORY ? null : names.get(g.id) || null,
        count: g.count,
        minPrice: showPrices && g.minPrice != null ? asMoney(g.minPrice, 0) : null,
    }));
    return categories.sort((a, b) => {
        if (a.name == null || b.name == null) return a.name == null ? (b.name == null ? 0 : 1) : -1;
        return a.name.localeCompare(b.name);
    });
}

/**
 * One page of buyable packages, cheapest first, optionally narrowed to one
 * category (an id, or "none" for packages without one) and a name search.
 */
async function pageCatalogPackages({ showPrices, category, q, page, limit } = {}) {
    const size = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(Number(limit)) || DEFAULT_PAGE_SIZE));
    const pageNo = Math.max(1, Math.trunc(Number(page)) || 1);
    const filter = { ...BUYABLE };

    const cat = String(category || "").trim();
    if (cat === NO_CATEGORY) {
        filter.categoryId = null;
    } else if (cat) {
        if (!mongoose.isValidObjectId(cat)) return { packages: [], page: pageNo, limit: size, total: 0, hasMore: false };
        filter.categoryId = cat;
    }
    const search = String(q || "").trim().slice(0, MAX_SEARCH_LENGTH);
    if (search) filter.name = { $regex: escapeRegex(search), $options: "i" };

    const [rows, total] = await Promise.all([
        Package.find(filter)
            .select(PACKAGE_FIELDS)
            .sort(PACKAGE_SORT)
            .skip((pageNo - 1) * size)
            .limit(size)
            .lean()
            .exec(),
        Package.countDocuments(filter).exec(),
    ]);
    const packages = await packageViews(rows, showPrices);
    return { packages, page: pageNo, limit: size, total, hasMore: (pageNo - 1) * size + rows.length < total };
}

/**
 * Normalises the schedule window: from a Cairo day (default today, never in the
 * past) for `days` days (default the booking window, at most 14).
 */
function scheduleWindow({ from, days, defaultDays = 7, now = new Date() } = {}) {
    const today = cairoDayBounds(null, null).from;
    let fromKey = DAY_KEY_RE.test(String(from || "")) ? String(from) : today;
    if (fromKey < today) fromKey = today;
    const span = Math.min(MAX_SCHEDULE_DAYS, Math.max(1, Math.trunc(Number(days)) || defaultDays));
    const first = cairoDayBounds(fromKey, fromKey);
    const lastKey = new Date(Date.parse(`${fromKey}T12:00:00Z`) + (span - 1) * 86400000).toISOString().slice(0, 10);
    const last = cairoDayBounds(lastKey, lastKey);
    const start = first.start < now ? now : first.start;
    return { from: fromKey, to: lastKey, days: span, start, end: last.end };
}

async function sessionDropInPrices(tenant, sessions) {
    if (!allowsSessionDropIns(tenant)) return new Map();
    const defaults = await getTenantDropInDefaults(tenant._id);
    const prices = new Map();
    for (const s of sessions) {
        if (s.allowDropIn === false) continue;
        const amount = s.dropInPrice == null ? defaults.defaultSessionDropInPrice : asMoney(s.dropInPrice);
        // 0 means the gym never set a price: do not advertise free drop-ins.
        if (amount > 0) prices.set(String(s._id), amount);
    }
    return prices;
}

/**
 * Upcoming class slots in a window, with seats left and whether the viewer is
 * already on the list. Empty when the gym type has no sessions & schedule.
 *
 * With `booking` (Phase 3) each slot also says how the viewer could book it:
 * bookable "package" (included in their package), "drop_in" (pay at the gym),
 * or null, plus their active booking if they hold one.
 *
 * @param {object} [booking]
 * @param {boolean} booking.enabled     class booking module on for this viewer
 * @param {boolean} booking.dropIns     viewer can buy drop-ins in the app
 * @param {number}  booking.windowDays  how far ahead booking opens
 * @param {object}  booking.member      member with subscriptions/status (for package cover)
 */
async function listCatalogSchedule({ tenant, memberId, showPrices, from, days, defaultDays, locationId, booking = null, now = new Date() }) {
    const window = scheduleWindow({ from, days, defaultDays });
    if (!allowsSessionsAndSchedule(tenant)) {
        return { enabled: false, from: window.from, to: window.to, days: window.days, locations: [], slots: [] };
    }

    const sessions = await Session.find({ isActive: true, ...VISIBLE })
        .select("name description categoryId allowDropIn dropInPrice imageKey appPictures appIcon")
        .lean()
        .exec();
    const sessionById = new Map(sessions.map((s) => [String(s._id), s]));
    const gymLook = scheduleLook(tenant?.settings?.memberApp);
    const lookOf = (s) => classLook(s, gymLook);
    const picturesOn = (s) => lookOf(s) === "pictures";
    const classImages = new Map(await Promise.all(sessions
        .filter((s) => s.imageKey && picturesOn(s))
        .map(async (s) => [String(s._id), await signedImageUrl(tenant?._id, s.imageKey)])));
    const locations = await Location.find({}).select("name").sort({ name: 1 }).lean().exec();
    const locationNames = nameMap(locations);

    const filter = {
        status: "scheduled",
        sessionId: { $in: sessions.map((s) => s._id) },
        startAt: { $gte: window.start, $lte: window.end },
    };
    if (locationId && locationNames.has(String(locationId))) filter.locationId = locationId;

    const slots = sessions.length
        ? await SessionSlot.find(filter)
            .select("sessionId locationId coachIds guestCoachName startAt endAt capacity bookedCount attendees.memberId")
            .sort({ startAt: 1 })
            .limit(500)
            .lean()
            .exec()
        : [];

    const coachIds = new Set();
    const categoryIds = new Set();
    for (const slot of slots) (slot.coachIds || []).forEach((id) => coachIds.add(String(id)));
    for (const s of sessions) if (s.categoryId) categoryIds.add(String(s.categoryId));
    const [coaches, categories, dropInPrices, coachProfiles] = await Promise.all([
        coachIds.size ? User.find({ _id: { $in: [...coachIds] } }).select("name").lean().exec() : [],
        categoryIds.size ? SessionCategory.find({ _id: { $in: [...categoryIds] } }).select("name").lean().exec() : [],
        sessionDropInPrices(tenant, sessions),
        coachIds.size
            ? CoachAppProfile.find({ user: { $in: [...coachIds] }, photoKey: { $ne: null } })
                .select("user tenantId photoKey")
                .lean()
                .exec()
            : [],
    ]);
    const coachNames = nameMap(coaches);
    // Signed once per coach, not per class.
    const coachPhotos = new Map(
        await Promise.all(coachProfiles.map(async (p) => [String(p.user), await coachPhotoUrl(p)])),
    );
    const categoryNames = nameMap(categories);
    const me = memberId ? String(memberId) : null;

    const myBookings = new Map();
    if (me && slots.length) {
        const rows = await SlotBooking.find({ memberId: me, active: true, slotId: { $in: slots.map((s) => s._id) } })
            .select("slotId status coveredBy")
            .lean()
            .exec();
        for (const row of rows) myBookings.set(String(row.slotId), row);
    }
    const waitlist = booking?.enabled && slots.length
        ? await waitlistForSlots({ slotIds: slots.map((s) => s._id), memberId: me })
        : { counts: new Map(), mine: new Map() };
    const bookingOpenUntil = booking?.enabled
        ? now.getTime() + (Number(booking.windowDays) || 7) * 86400000
        : 0;

    function bookableAs(slot, session, { mine, seatsLeft, held = false }) {
        // A seat held for the viewer from the waitlist is theirs to book even on a full class.
        if (!booking?.enabled || mine || (seatsLeft <= 0 && !held)) return null;
        const start = new Date(slot.startAt).getTime();
        if (start <= now.getTime() || (start > bookingOpenUntil && !held)) return null;
        const covered = booking.member && findCoveringSubscription(booking.member, {
            sessionId: slot.sessionId,
            categoryId: session.categoryId,
            at: slot.startAt,
            locationId: slot.locationId,
        });
        if (covered) return "package";
        if (booking.dropIns && dropInPrices.has(String(slot.sessionId))) return "drop_in";
        return null;
    }

    return {
        enabled: true,
        from: window.from,
        to: window.to,
        days: window.days,
        locations: locations.map((l) => ({ id: String(l._id), name: l.name })),
        slots: slots.map((slot) => {
            const session = sessionById.get(String(slot.sessionId)) || {};
            const attendees = slot.attendees || [];
            const capacity = Number(slot.capacity) || 0;
            const seatsLeft = Math.max(0, capacity - attendees.length - (Number(slot.bookedCount) || 0));
            const myBooking = myBookings.get(String(slot._id)) || null;
            const attending = me ? attendees.some((a) => String(a.memberId) === me) : false;
            const mine = attending || Boolean(myBooking);
            const coachesList = (slot.coachIds || []).map((id) => coachNames.get(String(id))).filter(Boolean);
            if (slot.guestCoachName) coachesList.push(slot.guestCoachName);
            const dropIn = dropInPrices.get(String(slot.sessionId));
            const myWait = waitlist.mine.get(String(slot._id)) || null;
            const held = myWait?.status === "NOTIFIED"
                && new Date(myWait.reservationExpiresAt).getTime() > now.getTime();
            const start = new Date(slot.startAt).getTime();
            const waitlistJoinable = Boolean(booking?.enabled) && !mine && !myWait && seatsLeft <= 0
                && start - now.getTime() > WAITLIST_CUTOFF_MS && start <= bookingOpenUntil;
            return {
                id: String(slot._id),
                sessionId: String(slot.sessionId),
                name: session.name || "",
                description: session.description || null,
                category: categoryNames.get(idOf(session.categoryId)) || null,
                location: { id: String(slot.locationId), name: locationNames.get(String(slot.locationId)) || "" },
                coaches: coachesList,
                // pictures: photo (else icon) + coach photo; icons: icon only; plain: text only.
                look: lookOf(session),
                // Older apps read only this: false = plain. They pick their own icon.
                pictures: lookOf(session) !== "plain",
                // Chosen icon key; null = the app picks one from the name.
                icon: lookOf(session) === "plain" ? null : session.appIcon || null,
                image: classImages.get(String(slot.sessionId)) || null,
                // The first coach of the class who has an app photo.
                coachPhoto: picturesOn(session)
                    ? (slot.coachIds || []).map((id) => coachPhotos.get(String(id))).find(Boolean) || null
                    : null,
                startAt: slot.startAt,
                endAt: slot.endAt,
                capacity,
                seatsLeft,
                mine,
                // Checked in already: nothing left to cancel.
                booking: myBooking && !attending
                    ? { id: String(myBooking._id), status: myBooking.status, coveredBy: myBooking.coveredBy }
                    : null,
                bookable: bookableAs(slot, session, { mine, seatsLeft, held }),
                waitlistCount: waitlist.counts.get(String(slot._id)) || 0,
                waitlistJoinable,
                waitlistStatus: myWait?.status || null,
                waitlistPosition: myWait?.position ?? null,
                reservationExpiresAt: held ? myWait.reservationExpiresAt : null,
                dropIn: dropIn === undefined ? null : { price: price(dropIn, showPrices) },
            };
        }),
    };
}

/** Walk-in prices: open gym per branch and per class, as the gym type allows. */
async function listCatalogDropIns({ tenant, showPrices }) {
    const openGymAllowed = allowsOpenGymDropIns(tenant);
    const sessionAllowed = allowsSessionDropIns(tenant);
    if (!openGymAllowed && !sessionAllowed) return { enabled: false, openGym: [], sessions: [] };

    const defaults = await getTenantDropInDefaults(tenant._id);
    const [locations, sessions] = await Promise.all([
        openGymAllowed
            ? Location.find({}).select("name openGymDropInPrice").sort({ name: 1 }).lean().exec()
            : [],
        sessionAllowed
            ? Session.find({ isActive: true, allowDropIn: { $ne: false }, ...VISIBLE })
                .select("name description dropInPrice")
                .sort({ name: 1 })
                .lean()
                .exec()
            : [],
    ]);
    // A resolved price of 0 means the gym never set one: leave it out rather than
    // advertise a free visit.
    const openGym = locations
        .map((loc) => ({
            loc,
            amount: asMoney(loc.openGymDropInPrice == null ? defaults.defaultOpenGymDropInPrice : loc.openGymDropInPrice),
        }))
        .filter(({ amount }) => amount > 0);
    const sessionRows = sessions
        .map((s) => ({ s, amount: asMoney(s.dropInPrice == null ? defaults.defaultSessionDropInPrice : s.dropInPrice) }))
        .filter(({ amount }) => amount > 0);
    return {
        enabled: true,
        openGym: openGym.map(({ loc, amount }) => ({
            locationId: String(loc._id),
            name: loc.name,
            price: price(amount, showPrices),
        })),
        sessions: sessionRows.map(({ s, amount }) => ({
            sessionId: String(s._id),
            name: s.name,
            description: s.description || null,
            price: price(amount, showPrices),
        })),
    };
}

module.exports = {
    MAX_SCHEDULE_DAYS,
    scheduleWindow,
    NO_CATEGORY,
    listCatalogPackages,
    listCatalogCategories,
    pageCatalogPackages,
    listCatalogSchedule,
    listCatalogDropIns,
};

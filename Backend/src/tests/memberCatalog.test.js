import { describe, it, expect, vi, afterEach } from "vitest";
import mongoose from "mongoose";
import Package from "../models/Package";
import Session from "../models/Session";
import SessionSlot from "../models/SessionSlot";
import Location from "../models/Location";
import SessionCategory from "../models/SessionCategory";
import User from "../models/User";
import Tenant from "../models/Tenant";
import SlotBooking from "../models/SlotBooking";
import WaitlistEntry from "../models/WaitlistEntry";
import CoachAppProfile from "../models/CoachAppProfile";
import { createRequire } from "module";
import {
    scheduleWindow,
    listCatalogPackages,
    listCatalogCategories,
    pageCatalogPackages,
    listCatalogSchedule,
    listCatalogDropIns,
} from "../services/memberApp/catalog";
import { listMemberBookings } from "../services/memberApp/booking";
import { getCatalogPackages } from "../controllers/memberCatalogController";
import { updatePackageSchema, updateSessionSchema } from "../validation/schemas";

// The service code loads this with require(); spy on that same instance.
const storageService = createRequire(import.meta.url)("../services/storageService");

const oid = () => new mongoose.Types.ObjectId();

/** Chainable query stub that records the filter it was called with. */
function query(value) {
    const q = {
        select: vi.fn(() => q),
        sort: vi.fn(() => q),
        limit: vi.fn(() => q),
        lean: vi.fn(() => q),
        exec: vi.fn(() => Promise.resolve(value)),
        then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    };
    return q;
}

function stubFind(model, rows) {
    return vi.spyOn(model, "find").mockImplementation(() => query(typeof rows === "function" ? rows() : rows));
}

function stubTenantDefaults({ session = 150, openGym = 100 } = {}) {
    vi.spyOn(Tenant, "findById").mockImplementation(() => query({
        settings: { defaultSessionDropInPrice: session, defaultOpenGymDropInPrice: openGym },
    }));
}

const fullGym = {
    _id: oid(),
    tenantTypeId: { key: "gym", behavior: { openGymDropIns: true, sessionDropIns: true, sessionsAndSchedule: true } },
};
const academy = {
    _id: oid(),
    tenantTypeId: { key: "academy", behavior: { openGymDropIns: true, sessionDropIns: false, sessionsAndSchedule: false } },
};

afterEach(() => vi.restoreAllMocks());

describe("visibleInApp flag", () => {
    it("defaults to shown on packages and classes", () => {
        expect(new Package({}).visibleInApp).toBe(true);
        expect(new Session({}).visibleInApp).toBe(true);
    });

    it("is accepted by the package and class schemas", () => {
        const pkg = updatePackageSchema.safeParse({ visibleInApp: false });
        expect(pkg.success).toBe(true);
        expect(pkg.data.visibleInApp).toBe(false);
        expect(updateSessionSchema.safeParse({ visibleInApp: false }).success).toBe(true);
    });

    it("takes a class look and icon, and refuses unknown ones", () => {
        expect(updateSessionSchema.parse({ appPictures: "icons", appIcon: "yoga" })).toMatchObject({ appPictures: "icons", appIcon: "yoga" });
        expect(updateSessionSchema.parse({ appIcon: null }).appIcon).toBeNull();
        expect(updateSessionSchema.safeParse({ appIcon: "rocket" }).success).toBe(false);
        expect(updateSessionSchema.safeParse({ appPictures: "sometimes" }).success).toBe(false);
    });

    it("keeps an empty drop-in price as the gym default, not 0", () => {
        expect(updateSessionSchema.parse({ dropInPrice: null }).dropInPrice).toBeNull();
        expect(updateSessionSchema.parse({ dropInPrice: "" }).dropInPrice).toBeUndefined();
        expect(updateSessionSchema.parse({ dropInPrice: "150" }).dropInPrice).toBe(150);
        expect(updateSessionSchema.parse({ dropInPrice: 0 }).dropInPrice).toBe(0);
        expect(updateSessionSchema.safeParse({ dropInPrice: -5 }).success).toBe(false);
    });
});

describe("scheduleWindow", () => {
    it("never starts in the past and caps the span at 14 days", () => {
        const w = scheduleWindow({ from: "2000-01-01", days: 60 });
        expect(w.days).toBe(14);
        expect(w.start.getTime()).toBeGreaterThanOrEqual(Date.now() - 1000);
        expect(w.end > w.start).toBe(true);
    });

    it("uses the booking window when no span is given", () => {
        expect(scheduleWindow({ defaultDays: 5 }).days).toBe(5);
        expect(scheduleWindow({ days: "x", defaultDays: 3 }).days).toBe(3);
    });
});

describe("catalog packages", () => {
    const yoga = oid();
    const branch = oid();
    const rows = [{
        _id: oid(),
        name: "Gold",
        description: "All access",
        duration: "1 month",
        accessType: "sessions",
        sessionLimit: 12,
        price: 900,
        freezeLimitDays: 7,
        invitationLimit: 2,
        includesOpenGym: true,
        opensSessionIds: [yoga],
        opensCategoryIds: [],
        sessionCredits: 4,
        isShared: false,
        locationScope: "branches",
        eligibleLocationIds: [branch],
        promotions: [{ type: "product", quantity: 1, name: "Shaker", refId: oid() }],
        createdBy: oid(),
    }];

    it("lists only buyable, visible packages", async () => {
        const find = stubFind(Package, rows);
        stubFind(Session, [{ _id: yoga, name: "Yoga" }]);
        stubFind(SessionCategory, []);
        stubFind(Location, [{ _id: branch, name: "Maadi" }]);

        const [pkg] = await listCatalogPackages({ showPrices: true });

        expect(find.mock.calls[0][0]).toMatchObject({
            isActive: true,
            hasException: { $ne: true },
            forMember: null,
            visibleInApp: { $ne: false },
        });
        expect(pkg).toMatchObject({
            name: "Gold",
            price: 900,
            accessType: "sessions",
            sessionLimit: 12,
            sessions: ["Yoga"],
            branches: ["Maadi"],
            promotions: [{ type: "product", quantity: 1, name: "Shaker" }],
        });
        expect(pkg).not.toHaveProperty("createdBy");
        expect(pkg.promotions[0]).not.toHaveProperty("refId");
    });

    it("hides prices when the owner turns them off", async () => {
        stubFind(Package, rows);
        stubFind(Session, [{ _id: yoga, name: "Yoga" }]);
        stubFind(SessionCategory, []);
        stubFind(Location, []);
        const [pkg] = await listCatalogPackages({ showPrices: false });
        expect(pkg.price).toBeNull();
    });

    it("controller answers with showPrices from the gym's app config", async () => {
        stubFind(Package, []);
        const res = { status: vi.fn(() => res), json: vi.fn(() => res) };
        await getCatalogPackages({ memberAppConfig: { catalog: { showPrices: false } } }, res);
        expect(res.json).toHaveBeenCalledWith({ showPrices: false, packages: [] });
    });
});

describe("catalog packages, paged", () => {
    const cardio = oid();
    const strength = oid();

    function stubPage(pageRows, total) {
        const q = query(pageRows);
        q.skip = vi.fn(() => q);
        const find = vi.spyOn(Package, "find").mockImplementation(() => q);
        vi.spyOn(Package, "countDocuments").mockImplementation(() => query(total));
        stubFind(Session, []);
        stubFind(SessionCategory, []);
        stubFind(Location, []);
        return { find, q };
    }

    it("skips to the page asked for and says whether more remain", async () => {
        const rows = [{ _id: oid(), name: "A", duration: "1 month", price: 100 }];
        const { find, q } = stubPage(rows, 21);
        const out = await pageCatalogPackages({ showPrices: true, page: "2", limit: "10" });
        expect(q.skip).toHaveBeenCalledWith(10);
        expect(q.limit).toHaveBeenCalledWith(10);
        expect(out).toMatchObject({ page: 2, limit: 10, total: 21, hasMore: true });
        const last = await pageCatalogPackages({ showPrices: true, page: "3", limit: "10" });
        expect(last.hasMore).toBe(false);
        expect(out.packages).toHaveLength(1);
        expect(find.mock.calls[0][0]).toMatchObject({ isActive: true, forMember: null });
    });

    it("caps the page size and filters by category and escaped name search", async () => {
        const { find, q } = stubPage([], 0);
        await pageCatalogPackages({ showPrices: true, category: String(cardio), q: "gold+", limit: 500 });
        expect(q.limit).toHaveBeenCalledWith(50);
        const filter = find.mock.calls[0][0];
        expect(String(filter.categoryId)).toBe(String(cardio));
        expect(filter.name).toEqual({ $regex: "gold\\+", $options: "i" });
    });

    it("lists uncategorised packages with category none, and nothing for a bad id", async () => {
        const { find } = stubPage([], 0);
        await pageCatalogPackages({ showPrices: true, category: "none" });
        expect(find.mock.calls[0][0].categoryId).toBeNull();
        const bad = await pageCatalogPackages({ showPrices: true, category: "not-an-id" });
        expect(bad).toMatchObject({ packages: [], total: 0, hasMore: false });
    });

    it("summarises categories with counts and lowest price, uncategorised last", async () => {
        stubFind(Package, [
            { categoryId: strength, price: 900 },
            { categoryId: strength, price: 500 },
            { categoryId: cardio, price: 0 },
            { categoryId: null, price: 300 },
        ]);
        stubFind(SessionCategory, [{ _id: strength, name: "Strength" }, { _id: cardio, name: "Cardio" }]);
        const cats = await listCatalogCategories({ showPrices: true });
        expect(cats).toEqual([
            { id: String(cardio), name: "Cardio", count: 1, minPrice: null },
            { id: String(strength), name: "Strength", count: 2, minPrice: 500 },
            { id: "none", name: null, count: 1, minPrice: 300 },
        ]);
        const hidden = await listCatalogCategories({ showPrices: false });
        expect(hidden.every((c) => c.minPrice === null)).toBe(true);
    });

    it("controller pages when ?page is sent and adds categories on page 1", async () => {
        const q = query([]);
        q.skip = vi.fn(() => q);
        vi.spyOn(Package, "find").mockImplementation(() => q);
        vi.spyOn(Package, "countDocuments").mockImplementation(() => query(0));
        const res = { status: vi.fn(() => res), json: vi.fn(() => res) };
        await getCatalogPackages({ memberAppConfig: {}, query: { page: "1" } }, res);
        expect(res.json).toHaveBeenCalledWith({
            showPrices: true, packages: [], page: 1, limit: 10, total: 0, hasMore: false, categories: [],
        });
    });
});

describe("catalog schedule", () => {
    const me = oid();
    const spin = { _id: oid(), name: "Spin", allowDropIn: true, dropInPrice: null };
    const pilates = { _id: oid(), name: "Pilates", allowDropIn: false, dropInPrice: 200 };
    const branch = { _id: oid(), name: "Maadi" };
    const coach = { _id: oid(), name: "Coach Sara" };
    const soon = new Date(Date.now() + 3600000);

    function stubSchedule(slots) {
        stubTenantDefaults({ session: 150 });
        const sessionFind = stubFind(Session, [spin, pilates]);
        stubFind(Location, [branch]);
        const slotFind = stubFind(SessionSlot, slots);
        stubFind(User, [coach]);
        stubFind(SessionCategory, []);
        stubFind(CoachAppProfile, [{ user: coach._id, tenantId: oid(), photoKey: "coach.jpg" }]);
        vi.spyOn(storageService, "getSignedUrl").mockResolvedValue("https://signed/coach.jpg");
        return { sessionFind, slotFind };
    }

    it("shows seats left, my bookings and drop-in prices", async () => {
        const { sessionFind, slotFind } = stubSchedule([
            {
                _id: oid(), sessionId: spin._id, locationId: branch._id, coachIds: [coach._id],
                startAt: soon, endAt: soon, capacity: 3,
                attendees: [{ memberId: me }, { memberId: oid() }],
            },
            {
                _id: oid(), sessionId: pilates._id, locationId: branch._id, coachIds: [],
                guestCoachName: "Guest coach", startAt: soon, endAt: soon, capacity: 2, attendees: [],
            },
        ]);

        stubFind(SlotBooking, []);
        const out = await listCatalogSchedule({ tenant: fullGym, memberId: String(me), showPrices: true });

        expect(sessionFind.mock.calls[0][0]).toMatchObject({ isActive: true, visibleInApp: { $ne: false } });
        expect(slotFind.mock.calls[0][0]).toMatchObject({ status: "scheduled" });
        expect(out.enabled).toBe(true);
        expect(out.locations).toEqual([{ id: String(branch._id), name: "Maadi" }]);
        const [spinSlot, pilatesSlot] = out.slots;
        expect(spinSlot).toMatchObject({
            name: "Spin", seatsLeft: 1, mine: true, coaches: ["Coach Sara"],
            location: { name: "Maadi" }, dropIn: { price: 150 },
        });
        expect(spinSlot).not.toHaveProperty("attendees");
        expect(pilatesSlot).toMatchObject({ mine: false, seatsLeft: 2, coaches: ["Guest coach"], dropIn: null });
        expect(spinSlot.coachPhoto).toBe("https://signed/coach.jpg");
        expect(pilatesSlot.coachPhoto).toBeNull();
        // Without the booking module nothing is bookable.
        expect(spinSlot.bookable).toBeNull();
    });

    it("shows pictures by the gym switch unless a class says always or never", async () => {
        const yoga = { _id: oid(), name: "Yoga", imageKey: "class-yoga.jpg", appPictures: "default" };
        const boxing = { _id: oid(), name: "Boxing", imageKey: "class-box.jpg", appPictures: "show" };
        const swim = { _id: oid(), name: "Swim", imageKey: "class-swim.jpg", appPictures: "hide" };
        const spin = { _id: oid(), name: "Spin", imageKey: "class-spin.jpg", appPictures: "icons", appIcon: "cycling" };
        const slot = (s) => ({
            _id: oid(), sessionId: s._id, locationId: branch._id, coachIds: [coach._id],
            startAt: soon, endAt: soon, capacity: 5, attendees: [],
        });
        const run = async (schedule) => {
            vi.restoreAllMocks();
            stubSchedule([slot(yoga), slot(boxing), slot(swim), slot(spin)]);
            stubFind(Session, [yoga, boxing, swim, spin]);
            stubFind(SlotBooking, []);
            vi.spyOn(storageService, "getSignedUrl").mockImplementation(async (_t, key) => `https://signed/${key}`);
            const tenant = { ...fullGym, settings: { memberApp: { schedule } } };
            const out = await listCatalogSchedule({ tenant, memberId: String(me), showPrices: true });
            return Object.fromEntries(out.slots.map((s) => [s.name, s]));
        };

        const on = await run({ showPictures: true });
        expect(on.Yoga).toMatchObject({ look: "pictures", pictures: true, image: "https://signed/class-yoga.jpg", icon: null });
        expect(on.Boxing).toMatchObject({ look: "pictures", pictures: true, image: "https://signed/class-box.jpg" });
        expect(on.Swim).toMatchObject({ look: "plain", pictures: false, image: null, coachPhoto: null });
        // A class set to icons: its chosen icon, never its photo or the coach's.
        expect(on.Spin).toMatchObject({ look: "icons", pictures: true, icon: "cycling", image: null, coachPhoto: null });

        // Old switch off: the plain schedule, except classes with their own look.
        const off = await run({ showPictures: false });
        expect(off.Yoga).toMatchObject({ look: "plain", pictures: false, image: null, coachPhoto: null });
        expect(off.Boxing).toMatchObject({ look: "pictures", image: "https://signed/class-box.jpg" });
        expect(off.Swim).toMatchObject({ look: "plain", image: null });
        expect(off.Spin).toMatchObject({ look: "icons", icon: "cycling" });

        // Gym look = icons (wins over the old switch): icons only, no photos at all.
        const icons = await run({ look: "icons", showPictures: true });
        expect(icons.Yoga).toMatchObject({ look: "icons", pictures: true, image: null, coachPhoto: null, icon: null });
        expect(icons.Boxing).toMatchObject({ look: "pictures", image: "https://signed/class-box.jpg" });
    });

    it("gives upcoming bookings their class photo, under the same rule", async () => {
        const yoga = { _id: oid(), imageKey: "class-yoga.jpg", appPictures: "default" };
        const swim = { _id: oid(), imageKey: "class-swim.jpg", appPictures: "hide" };
        const booking = (s) => ({ _id: oid(), slotId: oid(), sessionId: s._id, status: "confirmed", coveredBy: "package", startAt: soon, endAt: soon });
        vi.spyOn(SlotBooking, "find")
            .mockImplementationOnce(() => query([booking(yoga), booking(swim)]))
            .mockImplementationOnce(() => query([booking(yoga)]));
        stubFind(Session, [yoga, swim]);
        stubFind(SessionSlot, []);
        vi.spyOn(storageService, "getSignedUrl").mockImplementation(async (_t, key) => `https://signed/${key}`);
        const out = await listMemberBookings({ tenant: fullGym, memberId: String(me) });
        expect(out.upcoming.map((b) => b.image)).toEqual(["https://signed/class-yoga.jpg", null]);
        expect(out.past[0]).not.toHaveProperty("image");
    });

    it("counts app bookings as taken seats and says how each class can be booked", async () => {
        const later = new Date(Date.now() + 2 * 86400000);
        const bookedSlot = oid();
        stubSchedule([
            {
                _id: bookedSlot, sessionId: spin._id, locationId: branch._id, coachIds: [],
                startAt: later, endAt: later, capacity: 4, bookedCount: 2, attendees: [{ memberId: oid() }],
            },
            {
                _id: oid(), sessionId: pilates._id, locationId: branch._id, coachIds: [],
                startAt: later, endAt: later, capacity: 2, bookedCount: 0, attendees: [],
            },
        ]);
        stubFind(SlotBooking, [{ _id: oid(), slotId: bookedSlot, status: "confirmed", coveredBy: "package" }]);
        vi.spyOn(WaitlistEntry, "aggregate").mockImplementation(() => query([]));
        stubFind(WaitlistEntry, []);
        const member = {
            status: "active",
            subscriptions: [{
                startDate: new Date(Date.now() - 86400000),
                endDate: new Date(Date.now() + 30 * 86400000),
                packageSnapshot: { opensSessionIds: [pilates._id], sessionCredits: 9999 },
            }],
        };

        const out = await listCatalogSchedule({
            tenant: fullGym, memberId: String(me), showPrices: true,
            booking: { enabled: true, dropIns: true, windowDays: 7, member },
        });
        const [spinSlot, pilatesSlot] = out.slots;
        expect(spinSlot).toMatchObject({ seatsLeft: 1, mine: true, bookable: null, booking: { status: "confirmed" } });
        expect(pilatesSlot).toMatchObject({ seatsLeft: 2, mine: false, bookable: "package" });
    });

    it("shows the waitlist on full classes and lets a held seat be booked", async () => {
        const later = new Date(Date.now() + 2 * 86400000);
        const fullSlot = oid();
        const heldSlot = oid();
        stubSchedule([
            {
                _id: fullSlot, sessionId: spin._id, locationId: branch._id, coachIds: [],
                startAt: later, endAt: later, capacity: 2, bookedCount: 2, attendees: [],
            },
            {
                _id: heldSlot, sessionId: pilates._id, locationId: branch._id, coachIds: [],
                startAt: later, endAt: later, capacity: 1, bookedCount: 1, attendees: [],
            },
        ]);
        stubFind(SlotBooking, []);
        const expires = new Date(Date.now() + 20 * 60000);
        vi.spyOn(WaitlistEntry, "aggregate").mockImplementation(() => query([{ _id: fullSlot, n: 3 }]));
        stubFind(WaitlistEntry, [{
            _id: oid(), slotId: heldSlot, sessionId: pilates._id, locationId: branch._id, memberId: me,
            status: "NOTIFIED", position: 1, reservationExpiresAt: expires, startAt: later,
        }]);
        const member = {
            status: "active",
            subscriptions: [{
                startDate: new Date(Date.now() - 86400000),
                endDate: new Date(Date.now() + 30 * 86400000),
                packageSnapshot: { opensAllSessions: true, sessionCredits: 9999 },
            }],
        };
        const out = await listCatalogSchedule({
            tenant: fullGym, memberId: String(me), showPrices: true,
            booking: { enabled: true, dropIns: true, windowDays: 7, member },
        });
        const [full, held] = out.slots;
        expect(full).toMatchObject({
            seatsLeft: 0, bookable: null, waitlistCount: 3, waitlistJoinable: true, waitlistStatus: null,
        });
        expect(held).toMatchObject({
            seatsLeft: 0, bookable: "package", waitlistJoinable: false, waitlistStatus: "NOTIFIED",
        });
        expect(held.reservationExpiresAt).toEqual(expires);
    });

    it("ignores a branch filter that is not one of the gym's branches", async () => {
        const { slotFind } = stubSchedule([]);
        await listCatalogSchedule({ tenant: fullGym, memberId: String(me), showPrices: true, locationId: String(oid()) });
        expect(slotFind.mock.calls[0][0]).not.toHaveProperty("locationId");
    });

    it("is off for gym types without a class schedule", async () => {
        const find = vi.spyOn(SessionSlot, "find");
        const out = await listCatalogSchedule({ tenant: academy, memberId: String(me), showPrices: true });
        expect(out).toMatchObject({ enabled: false, slots: [] });
        expect(find).not.toHaveBeenCalled();
    });
});

describe("catalog drop-ins", () => {
    it("uses branch prices when set and the gym default otherwise", async () => {
        stubTenantDefaults({ session: 150, openGym: 100 });
        stubFind(Location, [{ _id: oid(), name: "Maadi", openGymDropInPrice: 80 }, { _id: oid(), name: "Zayed", openGymDropInPrice: null }]);
        const sessionFind = stubFind(Session, [{ _id: oid(), name: "Spin", dropInPrice: null }]);

        const out = await listCatalogDropIns({ tenant: fullGym, showPrices: true });

        expect(out.openGym.map((o) => o.price)).toEqual([80, 100]);
        expect(out.sessions[0]).toMatchObject({ name: "Spin", price: 150 });
        expect(sessionFind.mock.calls[0][0]).toMatchObject({ allowDropIn: { $ne: false }, visibleInApp: { $ne: false } });
    });

    it("leaves out drop-ins whose price was never set (0)", async () => {
        stubTenantDefaults({ session: 0, openGym: 0 });
        stubFind(Location, [{ _id: oid(), name: "Maadi", openGymDropInPrice: 80 }, { _id: oid(), name: "Zayed", openGymDropInPrice: null }]);
        stubFind(Session, [{ _id: oid(), name: "Spin", dropInPrice: null }, { _id: oid(), name: "Box", dropInPrice: 120 }]);

        const out = await listCatalogDropIns({ tenant: fullGym, showPrices: true });

        expect(out.openGym.map((o) => o.name)).toEqual(["Maadi"]);
        expect(out.sessions.map((s) => s.name)).toEqual(["Box"]);
    });

    it("lists only open gym for gyms without class drop-ins", async () => {
        stubTenantDefaults();
        stubFind(Location, [{ _id: oid(), name: "Main", openGymDropInPrice: null }]);
        const sessionFind = vi.spyOn(Session, "find");
        const out = await listCatalogDropIns({ tenant: academy, showPrices: false });
        expect(out.sessions).toEqual([]);
        expect(out.openGym[0].price).toBeNull();
        expect(sessionFind).not.toHaveBeenCalled();
    });
});

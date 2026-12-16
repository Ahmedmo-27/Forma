import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import mongoose from "mongoose";

const SessionSlot = require("../models/SessionSlot");
const Session = require("../models/Session");
const SlotBooking = require("../models/SlotBooking");
const Member = require("../models/Member");
const WaitlistEntry = require("../models/WaitlistEntry");
const push = require("../services/push/memberPush");
const booking = require("../services/memberApp/booking");
const waitlist = require("../services/memberApp/waitlist");
const { runWithTenant } = require("../context/tenantContext");
const { subscribeLive } = require("../utils/liveEvents");

const oid = () => new mongoose.Types.ObjectId();
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/* ── a tiny in-memory store for the queries the waitlist makes ─────────────── */

const same = (a, b) => String(a) === String(b);

function cmp(value, cond) {
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !mongoose.isValidObjectId(cond)) {
        return Object.entries(cond).every(([op, arg]) => {
            const v = value instanceof Date ? value.getTime() : value;
            const a = arg instanceof Date ? arg.getTime() : arg;
            if (op === "$in") return arg.some((x) => same(x, value));
            if (op === "$lt") return v != null && v < a;
            if (op === "$lte") return v != null && v <= a;
            if (op === "$gt") return v != null && v > a;
            if (op === "$gte") return v != null && v >= a;
            if (op === "$ne") return !same(value, arg);
            throw new Error(`unsupported op ${op}`);
        });
    }
    if (value instanceof Date && cond instanceof Date) return value.getTime() === cond.getTime();
    return same(value, cond);
}

function matches(doc, filter = {}) {
    return Object.entries(filter).every(([key, cond]) => {
        if (key === "$or") return cond.some((f) => matches(doc, f));
        if (key === "$expr") return true; // seat checks are handled by the slot fake
        return cmp(doc[key], cond);
    });
}

function chain(resolve) {
    const q = {
        select: () => q,
        sort: (s) => { q._sort = s; return q; },
        limit: () => q,
        lean: () => q,
        populate: () => q,
        exec: () => Promise.resolve(resolve(q)),
        then: (ok, bad) => Promise.resolve(resolve(q)).then(ok, bad),
    };
    return q;
}

function sortRows(rows, sort) {
    if (!sort) return rows;
    const keys = Object.entries(sort);
    return [...rows].sort((a, b) => {
        for (const [k, dir] of keys) {
            const x = a[k] instanceof Date ? a[k].getTime() : a[k];
            const y = b[k] instanceof Date ? b[k].getTime() : b[k];
            if (x < y) return -dir;
            if (x > y) return dir;
        }
        return 0;
    });
}

function fakeDb() {
    const db = { slots: [], entries: [], bookings: [], members: [], sessions: [] };

    const seats = (slot) => slot.capacity - (slot.attendees || []).length - (slot.bookedCount || 0);

    vi.spyOn(SessionSlot, "findById").mockImplementation((id) => chain(() => {
        const s = db.slots.find((x) => same(x._id, id));
        return s ? { ...s } : null;
    }));
    vi.spyOn(SessionSlot, "exists").mockImplementation(() => chain(() => null));
    vi.spyOn(SessionSlot, "updateOne").mockImplementation((filter, update) => chain(() => {
        const s = db.slots.find((x) => same(x._id, filter._id));
        if (!s) return { modifiedCount: 0 };
        if (filter.$expr && (s.status !== "scheduled" || seats(s) <= 0)) return { modifiedCount: 0 };
        if (filter.bookedCount && !(s.bookedCount > 0)) return { modifiedCount: 0 };
        if (update.$inc) s.bookedCount += update.$inc.bookedCount;
        if (update.$set) Object.assign(s, update.$set);
        return { modifiedCount: 1 };
    }));
    vi.spyOn(Session, "findById").mockImplementation((id) => chain(() => db.sessions.find((x) => same(x._id, id)) || null));
    vi.spyOn(Session, "findOne").mockImplementation((f) => chain(() => db.sessions.find((x) => same(x._id, f._id)) || null));
    vi.spyOn(Session, "find").mockImplementation(() => chain(() => db.sessions));
    vi.spyOn(Member, "findById").mockImplementation((id) => chain(() => db.members.find((x) => same(x._id, id)) || null));
    vi.spyOn(Member, "find").mockImplementation(() => chain(() => db.members));

    vi.spyOn(SlotBooking, "exists").mockImplementation((f) => chain(() => (db.bookings.some((b) => matches(b, f)) ? { _id: 1 } : null)));
    vi.spyOn(SlotBooking, "findOne").mockImplementation((f) => chain(() => db.bookings.find((b) => matches(b, f)) || null));
    vi.spyOn(SlotBooking, "countDocuments").mockImplementation((f) => chain(() => db.bookings.filter((b) => matches(b, f)).length));
    vi.spyOn(SlotBooking, "create").mockImplementation(async (doc) => {
        const row = { _id: oid(), createdAt: new Date(), ...doc, save: async () => row };
        db.bookings.push(row);
        return row;
    });
    vi.spyOn(SlotBooking, "updateOne").mockImplementation(() => chain(() => ({ modifiedCount: 1 })));

    const E = WaitlistEntry;
    vi.spyOn(E, "countDocuments").mockImplementation((f) => chain(() => db.entries.filter((e) => matches(e, f)).length));
    vi.spyOn(E, "exists").mockImplementation((f) => chain(() => (db.entries.some((e) => matches(e, f)) ? { _id: 1 } : null)));
    // Reads return copies, like .lean() does.
    vi.spyOn(E, "findOne").mockImplementation((f) => chain((q) => {
        const row = sortRows(db.entries.filter((e) => matches(e, f)), q._sort)[0];
        return row ? { ...row } : null;
    }));
    vi.spyOn(E, "find").mockImplementation((f) => chain((q) => sortRows(db.entries.filter((e) => matches(e, f)), q._sort).map((r) => ({ ...r }))));
    vi.spyOn(E, "create").mockImplementation(async (doc) => {
        if (db.entries.some((e) => same(e.slotId, doc.slotId) && same(e.memberId, doc.memberId) && ["WAITING", "NOTIFIED"].includes(e.status))) {
            throw Object.assign(new Error("dup"), { code: 11000 });
        }
        const row = { _id: oid(), notifiedAt: null, reservationExpiresAt: null, isManual: false, ...doc };
        db.entries.push(row);
        return row;
    });
    vi.spyOn(E, "findOneAndUpdate").mockImplementation((f, update, opts = {}) => chain(() => {
        const row = sortRows(db.entries.filter((e) => matches(e, f)), opts.sort)[0];
        if (!row) return null;
        const before = { ...row };
        Object.assign(row, update.$set);
        return opts.new ? { ...row } : before;
    }));
    vi.spyOn(E, "updateOne").mockImplementation((f, update) => chain(() => {
        const row = db.entries.find((e) => matches(e, f));
        if (!row) return { modifiedCount: 0 };
        Object.assign(row, update.$set);
        return { modifiedCount: 1 };
    }));
    vi.spyOn(E, "updateMany").mockImplementation((f, update) => chain(() => {
        const rows = db.entries.filter((e) => matches(e, f));
        rows.forEach((r) => Object.assign(r, update.$set));
        return { modifiedCount: rows.length };
    }));
    return db;
}

/* ── fixtures ───────────────────────────────────────────────────────────────── */

const tenantId = oid();
const inTenant = (fn) => runWithTenant({ tenantId: String(tenantId) }, fn);
const tenant = { _id: tenantId };
const config = { booking: { windowDays: 7, maxActiveBookings: 3 }, modules: { purchases: false }, paymentModes: [] };

function memberWith({ pkg = true } = {}) {
    return {
        _id: oid(),
        name: `Member ${Math.random().toString(36).slice(2, 6)}`,
        status: "active",
        isBlocked: false,
        subscriptions: pkg
            ? [{
                _id: oid(),
                startDate: new Date(Date.now() - 10 * DAY),
                endDate: new Date(Date.now() + 30 * DAY),
                subscriptionStatus: "active",
                packageSnapshot: { opensAllSessions: true, sessionCredits: 9999 },
            }]
            : [],
    };
}

function addSlot(db, { startsIn = 2 * DAY, capacity = 2, bookedCount = 2, attendees = [] } = {}) {
    const session = { _id: oid(), name: "Spin", categoryId: null, isActive: true };
    db.sessions.push(session);
    const slot = {
        _id: oid(),
        sessionId: session._id,
        locationId: oid(),
        startAt: new Date(Date.now() + startsIn),
        endAt: new Date(Date.now() + startsIn + HOUR),
        capacity,
        bookedCount,
        attendees,
        status: "scheduled",
    };
    db.slots.push(slot);
    return slot;
}

let db;
let pushes;
beforeEach(() => {
    db = fakeDb();
    pushes = vi.spyOn(push, "notifyMember").mockImplementation(() => Promise.resolve({ sent: 1 }));
});
afterEach(() => vi.restoreAllMocks());

/* ── tests ──────────────────────────────────────────────────────────────────── */

describe("waitlist model", () => {
    it("holds at most one active entry per member per class, per gym", () => {
        const idx = WaitlistEntry.schema.indexes().find(([f, o]) => f.slotId && f.memberId && o.unique);
        expect(idx[0]).toEqual({ tenantId: 1, slotId: 1, memberId: 1 });
        expect(idx[1].partialFilterExpression).toEqual({ status: { $in: ["WAITING", "NOTIFIED"] } });
        const queue = WaitlistEntry.schema.indexes().find(([f]) => f.position);
        expect(queue[0]).toEqual({ tenantId: 1, slotId: 1, status: 1, position: 1, joinedAt: 1 });
    });

    it("defaults to a self-joined waiting entry", () => {
        const e = new WaitlistEntry({});
        expect(e.status).toBe("WAITING");
        expect(e.isManual).toBe(false);
        expect(e.addedBy).toBeNull();
    });
});

describe("hold window", () => {
    const { computeHoldWindowMs } = waitlist;

    it("caps at 120 minutes far ahead and 45 minutes within 6 hours", () => {
        expect(computeHoldWindowMs(2 * DAY, 1)).toBe(120 * MIN);
        expect(computeHoldWindowMs(5 * HOUR, 1)).toBe(45 * MIN);
    });

    it("shares the time before the cutoff among everyone waiting", () => {
        // 3h left, 2h before the cutoff, 6 waiting: 20 minutes each.
        expect(computeHoldWindowMs(3 * HOUR, 6)).toBe(20 * MIN);
        // 10h left, 9h before the cutoff, 9 waiting: 60 minutes each (under the 120 cap).
        expect(computeHoldWindowMs(10 * HOUR, 9)).toBe(60 * MIN);
    });

    it("never goes under 5 minutes", () => {
        expect(computeHoldWindowMs(70 * MIN, 50)).toBe(5 * MIN);
    });
});

describe("joining", () => {
    it("joins a full class at the end of the queue", async () => {
        const slot = addSlot(db);
        const a = memberWith();
        const b = memberWith();
        await inTenant(async () => {
            const first = await waitlist.joinWaitlist({ tenant, member: a, slotId: slot._id, config });
            const second = await waitlist.joinWaitlist({ tenant, member: b, slotId: slot._id, config });
            expect(first.position).toBe(1);
            expect(second.position).toBe(2);
            expect(second.entry).toMatchObject({ status: "WAITING", position: 2, isManual: false, addedBy: null });
        });
    });

    it("refuses a class that still has seats", async () => {
        const slot = addSlot(db, { capacity: 3, bookedCount: 2 });
        await inTenant(async () => {
            await expect(waitlist.joinWaitlist({ tenant, member: memberWith(), slotId: slot._id, config }))
                .rejects.toMatchObject({ code: "SLOTS_AVAILABLE", statusCode: 409 });
        });
        expect(db.entries).toHaveLength(0);
    });

    it("refuses a member already booked or already waiting", async () => {
        const slot = addSlot(db);
        const m = memberWith();
        db.bookings.push({ _id: oid(), slotId: slot._id, memberId: m._id, active: true });
        await inTenant(async () => {
            await expect(waitlist.joinWaitlist({ tenant, member: m, slotId: slot._id, config }))
                .rejects.toMatchObject({ code: "ALREADY_BOOKED" });
            const other = memberWith();
            await waitlist.joinWaitlist({ tenant, member: other, slotId: slot._id, config });
            await expect(waitlist.joinWaitlist({ tenant, member: other, slotId: slot._id, config }))
                .rejects.toMatchObject({ code: "ALREADY_WAITLISTED" });
        });
    });

    it("closes an hour before the class and once it started", async () => {
        const soon = addSlot(db, { startsIn: 50 * MIN });
        const started = addSlot(db, { startsIn: -10 * MIN });
        await inTenant(async () => {
            await expect(waitlist.joinWaitlist({ tenant, member: memberWith(), slotId: soon._id, config }))
                .rejects.toMatchObject({ code: "WAITLIST_CLOSED" });
            await expect(waitlist.joinWaitlist({ tenant, member: memberWith(), slotId: started._id, config }))
                .rejects.toMatchObject({ code: "SLOT_STARTED" });
        });
    });
});

describe("promotion", () => {
    it("holds a freed seat for the next in line and pushes them", async () => {
        const slot = addSlot(db, { capacity: 2, bookedCount: 2 });
        const a = memberWith();
        const b = memberWith();
        const now = new Date();
        await inTenant(async () => {
            await waitlist.joinWaitlist({ tenant, member: a, slotId: slot._id, config });
            await waitlist.joinWaitlist({ tenant, member: b, slotId: slot._id, config });
            await booking.releaseSeat(slot._id); // someone cancelled
            expect(slot.bookedCount).toBe(1);

            const notified = await waitlist.processWaitlist(slot._id, { now });
            expect(notified).toHaveLength(1);
        });
        // The held seat is counted again, so nobody else can book it.
        expect(slot.bookedCount).toBe(2);
        const [first, second] = db.entries;
        expect(first.status).toBe("NOTIFIED");
        expect(first.reservationExpiresAt.getTime() - now.getTime()).toBe(120 * MIN);
        expect(second.status).toBe("WAITING");
        expect(pushes).toHaveBeenCalledWith(a._id, "waitlist_spot_available", expect.objectContaining({ minutes: 120 }));
    });

    it("offers one hold per open seat only", async () => {
        const slot = addSlot(db, { capacity: 5, bookedCount: 5 });
        await inTenant(async () => {
            for (let i = 0; i < 4; i += 1) await waitlist.joinWaitlist({ tenant, member: memberWith(), slotId: slot._id, config });
            slot.bookedCount = 3; // two seats free
            await waitlist.processWaitlist(slot._id);
            // Run again: no new seat opened, so no new hold.
            await waitlist.processWaitlist(slot._id);
        });
        expect(db.entries.filter((e) => e.status === "NOTIFIED")).toHaveLength(2);
        expect(slot.bookedCount).toBe(5);
    });

    it("stops within the last hour: the seat stays open for anyone", async () => {
        const slot = addSlot(db, { startsIn: 3 * HOUR, capacity: 1, bookedCount: 1 });
        await inTenant(async () => {
            await waitlist.joinWaitlist({ tenant, member: memberWith(), slotId: slot._id, config });
            slot.bookedCount = 0;
            const late = new Date(slot.startAt.getTime() - 30 * MIN);
            expect(await waitlist.processWaitlist(slot._id, { now: late })).toHaveLength(0);
        });
        expect(slot.bookedCount).toBe(0);
        expect(db.entries[0].status).toBe("WAITING");
    });

    it("gives the seat back when nobody is waiting", async () => {
        const slot = addSlot(db, { capacity: 2, bookedCount: 1 });
        await inTenant(async () => {
            expect(await waitlist.processWaitlist(slot._id)).toHaveLength(0);
        });
        expect(slot.bookedCount).toBe(1);
    });

    it("runs when a member cancels their booking", async () => {
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const holder = memberWith();
        const waiting = memberWith();
        const bookingRow = { _id: oid(), slotId: slot._id, memberId: holder._id, active: true, startAt: slot.startAt, orderId: null };
        db.bookings.push(bookingRow);
        vi.spyOn(SlotBooking, "findOneAndUpdate").mockImplementation(() => chain(() => ({ ...bookingRow, status: "cancelled" })));
        await inTenant(async () => {
            await waitlist.joinWaitlist({ tenant, member: waiting, slotId: slot._id, config });
            await booking.cancelBooking({ bookingId: String(bookingRow._id), memberId: holder._id, by: "member", config });
        });
        expect(db.entries[0].status).toBe("NOTIFIED");
        expect(slot.bookedCount).toBe(1);
    });
});

describe("claiming a held spot", () => {
    it("turns the hold into a booking without counting the seat twice", async () => {
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const m = memberWith();
        await inTenant(async () => {
            await waitlist.joinWaitlist({ tenant, member: m, slotId: slot._id, config });
            slot.bookedCount = 0;
            await waitlist.processWaitlist(slot._id);
            expect(slot.bookedCount).toBe(1);

            const { booking: b } = await waitlist.claimWaitlistSpot({ tenant, member: m, viewer: "member", config, slotId: slot._id });
            expect(b).toMatchObject({ status: "confirmed", coveredBy: "package" });
        });
        expect(slot.bookedCount).toBe(1);
        expect(db.entries[0].status).toBe("BOOKED");
        expect(db.bookings).toHaveLength(1);
    });

    it("refuses a hold that ran out", async () => {
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const m = memberWith();
        db.entries.push({
            _id: oid(), slotId: slot._id, memberId: m._id, status: "NOTIFIED", position: 1,
            reservationExpiresAt: new Date(Date.now() - MIN), startAt: slot.startAt,
        });
        await inTenant(async () => {
            await expect(waitlist.claimWaitlistSpot({ tenant, member: m, config, slotId: slot._id }))
                .rejects.toMatchObject({ code: "HOLD_EXPIRED" });
        });
    });

    it("keeps the hold when the booking itself fails", async () => {
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const m = memberWith({ pkg: false }); // not covered, gym sells no drop-ins in the app
        db.entries.push({
            _id: oid(), slotId: slot._id, memberId: m._id, status: "NOTIFIED", position: 1,
            reservationExpiresAt: new Date(Date.now() + 10 * MIN), startAt: slot.startAt, joinedAt: new Date(),
        });
        await inTenant(async () => {
            await expect(waitlist.claimWaitlistSpot({ tenant, member: m, config, slotId: slot._id }))
                .rejects.toMatchObject({ code: "NOT_COVERED" });
        });
        expect(db.entries[0].status).toBe("NOTIFIED");
        expect(slot.bookedCount).toBe(1);
    });
});

describe("leaving and expiry", () => {
    it("leaving with a hold frees the seat for the next member", async () => {
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const a = memberWith();
        const b = memberWith();
        await inTenant(async () => {
            await waitlist.joinWaitlist({ tenant, member: a, slotId: slot._id, config });
            await waitlist.joinWaitlist({ tenant, member: b, slotId: slot._id, config });
            slot.bookedCount = 0;
            await waitlist.processWaitlist(slot._id);
            await waitlist.leaveWaitlist({ memberId: a._id, slotId: slot._id });
        });
        expect(db.entries.map((e) => e.status)).toEqual(["CANCELLED", "NOTIFIED"]);
        expect(slot.bookedCount).toBe(1);
    });

    it("expires a hold that ran out and promotes the next in line", async () => {
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const a = memberWith();
        const b = memberWith();
        const t0 = new Date();
        await inTenant(async () => {
            await waitlist.joinWaitlist({ tenant, member: a, slotId: slot._id, config, now: t0 });
            await waitlist.joinWaitlist({ tenant, member: b, slotId: slot._id, config, now: new Date(t0.getTime() + 1) });
            slot.bookedCount = 0;
            await waitlist.processWaitlist(slot._id, { now: t0 });
            const later = new Date(db.entries[0].reservationExpiresAt.getTime() + MIN);
            const res = await waitlist.expireWaitlistHolds(later);
            expect(res.expired).toBe(1);
        });
        expect(db.entries.map((e) => e.status)).toEqual(["EXPIRED", "NOTIFIED"]);
        expect(slot.bookedCount).toBe(1);
        expect(pushes).toHaveBeenCalledWith(b._id, "waitlist_spot_available", expect.anything());
    });

    it("closes waiting places of classes that started", async () => {
        const slot = addSlot(db, { startsIn: -5 * MIN });
        db.entries.push({ _id: oid(), slotId: slot._id, memberId: oid(), status: "WAITING", position: 1, startAt: slot.startAt });
        await inTenant(async () => {
            expect((await waitlist.expireWaitlistHolds(new Date())).closed).toBe(1);
        });
        expect(db.entries[0].status).toBe("EXPIRED");
    });
});

describe("manual waitlist", () => {
    it("alerts reception when a manual entry gets a hold but has no package", async () => {
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const m = memberWith({ pkg: false });
        db.members.push(m);
        const staff = oid();
        const events = [];
        const stop = subscribeLive(tenantId, (e) => events.push(e));
        await inTenant(async () => {
            const { entry } = await waitlist.joinWaitlist({ tenant, member: m, slotId: slot._id, isManual: true, addedBy: staff });
            expect(entry).toMatchObject({ isManual: true });
            expect(String(entry.addedBy)).toBe(String(staff));
            slot.bookedCount = 0;
            await waitlist.processWaitlist(slot._id);
        });
        stop();
        const alert = events.find((e) => e.type === "waitlist-manual-no-package");
        expect(alert).toMatchObject({ slotId: String(slot._id), memberId: String(m._id) });
        expect(alert.reservationExpiresAt).toBeTruthy();
    });

    it("does not alert when the manual member's package covers the class", async () => {
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const m = memberWith({ pkg: true });
        db.members.push(m);
        const events = [];
        const stop = subscribeLive(tenantId, (e) => events.push(e));
        await inTenant(async () => {
            await waitlist.joinWaitlist({ tenant, member: m, slotId: slot._id, isManual: true, addedBy: oid() });
            slot.bookedCount = 0;
            await waitlist.processWaitlist(slot._id);
        });
        stop();
        expect(events.some((e) => e.type === "waitlist-manual-no-package")).toBe(false);
    });

    it("staff can hold a seat out of turn once one is free", async () => {
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const a = memberWith();
        const b = memberWith();
        await inTenant(async () => {
            await waitlist.joinWaitlist({ tenant, member: a, slotId: slot._id, config });
            const { entry } = await waitlist.joinWaitlist({ tenant, member: b, slotId: slot._id, config });
            await expect(waitlist.promoteWaitlistEntry({ slotId: slot._id, entryId: entry._id }))
                .rejects.toMatchObject({ code: "SLOT_FULL" });
            slot.capacity = 2;
            await waitlist.promoteWaitlistEntry({ slotId: slot._id, entryId: entry._id });
        });
        expect(db.entries.map((e) => e.status)).toEqual(["WAITING", "NOTIFIED"]);
        expect(slot.bookedCount).toBe(2);
    });
});

describe("tenant isolation", () => {
    // The tenant plugin's hook (mongoose's own timestamp hook may come first on updates).
    const hook = (name) => WaitlistEntry.schema.s.hooks._pres.get(name)
        .find((h) => /tenant/i.test(h.fn.toString())).fn;

    it("scopes every waitlist read and write to the signed-in gym", () => {
        const gymA = oid();
        for (const op of ["find", "findOne", "findOneAndUpdate", "updateOne", "updateMany", "countDocuments"]) {
            const q = { where: vi.fn(), getFilter: () => ({}), getQuery: () => ({}) };
            runWithTenant({ tenantId: String(gymA) }, () => hook(op).call(q));
            expect(q.where, op).toHaveBeenCalledWith({ tenantId: gymA });
        }
    });

    it("refuses waitlist queries with no gym context", () => {
        const q = { where: vi.fn() };
        expect(() => hook("find").call(q)).toThrow(/TenantContextMissingError/);
    });

    it("prepends the gym to waitlist count aggregations", () => {
        const gymA = oid();
        const pipeline = [{ $match: { status: "WAITING" } }];
        const agg = { pipeline: () => pipeline };
        runWithTenant({ tenantId: String(gymA) }, () => hook("aggregate").call(agg));
        expect(pipeline[0]).toEqual({ $match: { tenantId: gymA } });
    });

    it("a member of another gym cannot see or claim this gym's queue", async () => {
        // The tenant plugin adds tenantId to every query; the fake store applies it the same way.
        const gymA = oid();
        const gymB = oid();
        const slot = addSlot(db, { capacity: 1, bookedCount: 1 });
        const m = memberWith();
        db.entries.push({
            _id: oid(), tenantId: gymA, slotId: slot._id, memberId: m._id, status: "NOTIFIED", position: 1,
            reservationExpiresAt: new Date(Date.now() + 10 * MIN), startAt: slot.startAt,
        });
        const scoped = (fn) => (f, ...rest) => fn({ ...f, tenantId: gymB }, ...rest);
        for (const name of ["exists", "findOne", "findOneAndUpdate", "find"]) {
            const original = WaitlistEntry[name].getMockImplementation();
            WaitlistEntry[name].mockImplementation(scoped(original));
        }
        await runWithTenant({ tenantId: String(gymB) }, async () => {
            expect(await waitlist.hasWaitlistHold({ slotId: slot._id, memberId: m._id })).toBe(false);
            await expect(waitlist.claimWaitlistSpot({ tenant: { _id: gymB }, member: m, config, slotId: slot._id }))
                .rejects.toMatchObject({ code: "WAITLIST_NOT_FOUND" });
            expect(await waitlist.listMemberWaitlist({ memberId: m._id })).toEqual([]);
        });
        expect(db.entries[0].status).toBe("NOTIFIED");
    });
});

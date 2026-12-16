import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";

const DropIn = require("../models/DropIn");
const Location = require("../models/Location");
const Member = require("../models/Member");
const MemberOrder = require("../models/MemberOrder");
const Session = require("../models/Session");
const SessionSlot = require("../models/SessionSlot");
const SlotBooking = require("../models/SlotBooking");
const Tenant = require("../models/Tenant");
const WaitlistEntry = require("../models/WaitlistEntry");
const { recordSessionDropIn } = require("../controllers/dropInController");
const { checkInToSlot } = require("../controllers/classCheckInController");

const oid = () => new mongoose.Types.ObjectId();
const HOUR = 3600000;

function query(value) {
    const q = { then: (ok, no) => Promise.resolve(value).then(ok, no), exec: () => Promise.resolve(value), catch: () => q };
    for (const k of ["select", "sort", "limit", "lean", "populate"]) q[k] = () => q;
    return q;
}

const { runWithTenant } = require("../context/tenantContext");

const tenantId = oid();
const user = { id: String(oid()), role: "Owner", tenantId: String(tenantId) };
let slot, member, booking, order, sales, roster;

async function call(handler, req) {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await runWithTenant({ tenantId: String(tenantId) }, () => handler({ user, tenant: null, headers: {}, query: {}, params: {}, body: {}, ...req }, res));
    return res;
}
const pay = () => call(recordSessionDropIn, { body: { slotId: String(slot._id), memberId: String(member._id), amount: 150 } });
const checkIn = () => call(checkInToSlot, { params: { id: String(slot._id) }, body: { member: String(member._id) } });

function setStart(inHours) {
    slot.startAt = new Date(Date.now() + inHours * HOUR);
    slot.endAt = new Date(slot.startAt.getTime() + HOUR);
}

beforeEach(() => {
    const session = { _id: oid(), name: "Yoga", isActive: true, allowDropIn: true, dropInPrice: 150 };
    slot = { _id: oid(), sessionId: session._id, locationId: oid(), status: "scheduled", capacity: 10, bookedCount: 1, attendees: [] };
    member = {
        _id: oid(), name: "Mona", status: "guest", assignedSales: oid(), isMember: false, subscriptions: [], freeze: [], userlog: [],
        save: vi.fn(async () => {}), markModified: () => {},
    };
    order = { _id: oid(), status: "pending_payment" };
    booking = { _id: oid(), slotId: slot._id, memberId: member._id, active: true, status: "reserved", coveredBy: "drop_in", orderId: order._id };
    sales = [];
    roster = slot.attendees;

    vi.spyOn(Tenant, "findById").mockImplementation(() => query({
        _id: tenantId, settings: {}, tenantTypeId: { key: "gym", behavior: { sessionsAndSchedule: true, sessionDropIns: true, openGymDropIns: true } },
    }));
    vi.spyOn(Location, "findById").mockImplementation(() => query({ name: "Maadi" }));
    vi.spyOn(Session, "findById").mockImplementation(() => query(session));
    vi.spyOn(Session, "findOne").mockImplementation(() => query(session));
    vi.spyOn(Member, "findById").mockImplementation(() => query(member));
    vi.spyOn(Member, "findOne").mockImplementation(() => query(member));
    // The check-in handler gets the session populated; the drop-in handler gets its id.
    vi.spyOn(SessionSlot, "findById").mockImplementation(() => {
        const q = query(slot);
        q.populate = (path) => { if (path === "sessionId") q.then = (ok, no) => Promise.resolve({ ...slot, sessionId: session }).then(ok, no); return q; };
        return q;
    });
    vi.spyOn(SessionSlot, "updateOne").mockImplementation((_f, change) => {
        if (change.$push) roster.push(change.$push.attendees);
        if (change.$inc) slot.bookedCount += change.$inc.bookedCount;
        return query({ modifiedCount: 1 });
    });
    const active = (f) => (booking?.active && (!f.$or || booking.status === "reserved" || booking.coveredBy === "package") ? booking : null);
    vi.spyOn(SlotBooking, "exists").mockImplementation((f) => query(active(f)));
    vi.spyOn(SlotBooking, "findOne").mockImplementation((f) => query(active(f)));
    vi.spyOn(SlotBooking, "findOneAndUpdate").mockImplementation((f, change) => {
        const found = active(f);
        const before = found && { ...found };
        if (found) Object.assign(found, change.$set);
        return query(before);
    });
    vi.spyOn(SlotBooking, "updateOne").mockImplementation((_f, change) => { Object.assign(booking, change.$set); return query({}); });
    vi.spyOn(SlotBooking, "create").mockImplementation(async (row) => { booking = { _id: oid(), active: true, ...row }; return booking; });
    vi.spyOn(WaitlistEntry, "exists").mockImplementation(() => query(null));
    vi.spyOn(WaitlistEntry, "findOneAndUpdate").mockImplementation(() => query(null));
    vi.spyOn(WaitlistEntry, "updateOne").mockImplementation(() => query({}));
    vi.spyOn(MemberOrder, "findOneAndUpdate").mockImplementation((_f, change) => { Object.assign(order, change.$set); return query(order); });
    vi.spyOn(DropIn, "create").mockImplementation(async (row) => { const d = { _id: oid(), ...row }; sales.push(d); return d; });
    vi.spyOn(DropIn, "findOne").mockImplementation(() => query(sales[0] || null));
});
afterEach(() => vi.restoreAllMocks());

describe("paying for a class drop-in at the desk", () => {
    it("only confirms the booking, even when check-in is open; check-in comes after", async () => {
        setStart(1);
        const paid = await pay();
        expect(paid.body).toMatchObject({ checkedIn: false });
        expect(paid.statusCode).toBe(201);
        expect(roster).toHaveLength(0);
        expect(booking).toMatchObject({ status: "confirmed", active: true });
        expect(order.status).toBe("fulfilled");
        expect(slot.bookedCount).toBe(1);
        expect(member.userlog.some((l) => l.type === "check-in")).toBe(false);

        const inside = await checkIn();
        expect(inside.statusCode).toBe(201);
        expect(roster).toHaveLength(1);
        expect(roster[0]).toMatchObject({ method: "drop_in", dropInId: sales[0]._id });
        expect(booking).toMatchObject({ status: "attended", active: false });
        expect(slot.bookedCount).toBe(0);
    });

    it("refuses check-in before it opens, and never charges twice", async () => {
        setStart(48);
        await pay();
        expect((await checkIn()).body.code).toBe("CLASS_CHECKIN_NOT_OPEN");
        expect((await pay()).body.code).toBe("ALREADY_PAID");
        expect(sales).toHaveLength(1);
        expect(roster).toHaveLength(0);
    });

    it("secures a place for someone with no booking who pays ahead", async () => {
        booking = null;
        slot.bookedCount = 0;
        setStart(48);
        expect((await pay()).body).toMatchObject({ checkedIn: false });
        expect(booking).toMatchObject({ status: "confirmed", coveredBy: "drop_in", viewer: "guest" });
        expect(slot.bookedCount).toBe(1);
        expect(roster).toHaveLength(0);
    });

    it("gives the booking back when the sale cannot be saved", async () => {
        setStart(48);
        DropIn.create.mockRejectedValueOnce(new Error("db down"));
        expect((await pay()).statusCode).toBe(500);
        expect(booking).toMatchObject({ status: "reserved", active: true });
        expect(order.status).toBe("pending_payment");
    });

    it("still checks in a walk-in with no booking once check-in is open", async () => {
        booking = null;
        slot.bookedCount = 0;
        setStart(0.5);
        expect((await pay()).body).toMatchObject({ checkedIn: true });
        expect(roster).toHaveLength(1);
    });

    it("does not let an unpaid drop-in booking check in", async () => {
        setStart(1);
        expect((await checkIn()).body.code).toBe("NO_PACKAGE_FOR_CLASS");
        expect(roster).toHaveLength(0);
    });
});

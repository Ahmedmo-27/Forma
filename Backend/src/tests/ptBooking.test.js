import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const Member = require("../models/Member");
const PtBooking = require("../models/PtBooking");
const PtSlot = require("../models/PtSlot");
const User = require("../models/User");
const push = require("../services/push/memberPush");
const pt = require("../services/coaching/ptBooking");

const NOW = new Date("2026-12-18T08:00:00Z"); // 10:00 in Cairo
const HOUR = 60 * 60 * 1000;
const oid = () => new mongoose.Types.ObjectId();
const coachId = oid();
const memberId = oid();
const config = { booking: { windowDays: 7, ptCancelCutoffHours: 12 } };

function query(value) {
    const q = {};
    for (const m of ["select", "sort", "limit", "populate", "lean"]) q[m] = () => q;
    q.exec = async () => value;
    q.then = (ok, fail) => Promise.resolve(value).then(ok, fail);
    return q;
}

const member = (over = {}) => ({
    _id: memberId, name: "Sara", current_couch: coachId, couch_subscription_status: "active",
    PT_sessions: 8, used_PT_sessions: 2, PT_sessions_expDate: new Date("2027-01-31"), ...over,
});
const slot = (over = {}) => ({
    _id: oid(), coachId, status: "open", startAt: new Date(NOW.getTime() + 30 * HOUR), endAt: new Date(NOW.getTime() + 31 * HOUR),
    max: 1, allowOverMax: false, bookedCount: 0, ...over,
});

beforeEach(() => {
    vi.spyOn(push, "notifyMember").mockResolvedValue();
});
afterEach(() => vi.restoreAllMocks());

describe("who can book", () => {
    it("needs active PT, a coach, unexpired sessions and a free session for each booking", () => {
        expect(pt.bookingBlock(member(), 0, NOW)).toBeNull();
        expect(pt.bookingBlock(member({ couch_subscription_status: "inactive" }), 0, NOW)).toBe("PT_REQUIRED");
        expect(pt.bookingBlock(member({ current_couch: null }), 0, NOW)).toBe("PT_REQUIRED");
        expect(pt.bookingBlock(member({ PT_sessions_expDate: new Date("2026-12-01") }), 0, NOW)).toBe("PT_REQUIRED");
        // 6 sessions left, 6 already booked ahead.
        expect(pt.bookingBlock(member(), 6, NOW)).toBe("NO_SESSIONS_LEFT");
    });
});

describe("member books", () => {
    it("books their own coach's open time and takes a place only while one is free", async () => {
        const s = slot();
        vi.spyOn(PtSlot, "findById").mockReturnValue(query(s));
        vi.spyOn(Member, "findById").mockReturnValue(query(member()));
        vi.spyOn(PtBooking, "countDocuments").mockReturnValue(query(0));
        const take = vi.spyOn(PtSlot, "updateOne").mockReturnValue(query({ modifiedCount: 1 }));
        const create = vi.spyOn(PtBooking, "create").mockImplementation(async (doc) => ({ _id: oid(), ...doc }));

        const out = await pt.memberBook({ memberId, config, slotId: String(s._id), now: NOW });
        expect(out.booking.status).toBe("booked");
        expect(take.mock.calls[0][0].$or).toBeDefined(); // the place is taken only under the limit
        expect(create.mock.calls[0][0]).toMatchObject({ coachId, memberId, bookedBy: "member", dayKey: "2026-12-19" });

        take.mockReturnValue(query({ modifiedCount: 0 }));
        await expect(pt.memberBook({ memberId, config, slotId: String(s._id), now: NOW })).rejects.toMatchObject({ code: "PT_SLOT_FULL" });
    });

    it("refuses another coach's time, a second booking that day, and a day after the package ends", async () => {
        const s = slot();
        const findSlot = vi.spyOn(PtSlot, "findById").mockReturnValue(query({ ...s, coachId: oid() }));
        const findMember = vi.spyOn(Member, "findById").mockReturnValue(query(member()));
        vi.spyOn(PtBooking, "countDocuments").mockReturnValue(query(0));
        await expect(pt.memberBook({ memberId, config, slotId: String(s._id), now: NOW })).rejects.toMatchObject({ code: "PT_NOT_THIS_COACH" });

        findSlot.mockReturnValue(query(s));
        vi.spyOn(PtSlot, "updateOne").mockReturnValue(query({ modifiedCount: 1 }));
        vi.spyOn(PtBooking, "create").mockRejectedValue(Object.assign(new Error("dup"), { code: 11000 }));
        await expect(pt.memberBook({ memberId, config, slotId: String(s._id), now: NOW })).rejects.toMatchObject({ code: "PT_ONE_A_DAY" });
        // The place taken is given back.
        expect(PtSlot.updateOne).toHaveBeenLastCalledWith(expect.anything(), { $inc: { bookedCount: -1 } });

        findMember.mockReturnValue(query(member({ PT_sessions_expDate: new Date("2026-12-18T12:00:00Z") })));
        await expect(pt.memberBook({ memberId, config, slotId: String(s._id), now: NOW })).rejects.toMatchObject({ code: "PT_ENDS_BEFORE" });
    });

    it("never tells the app the limit or how many booked", async () => {
        vi.spyOn(Member, "findById").mockReturnValue(query(member()));
        vi.spyOn(PtBooking, "countDocuments").mockReturnValue(query(0));
        vi.spyOn(PtBooking, "find").mockReturnValue(query([]));
        vi.spyOn(PtSlot, "find").mockReturnValue(query([slot({ bookedCount: 1 }), slot({ max: 1, bookedCount: 1, allowOverMax: true }), slot({ max: null })]));
        const out = await pt.memberView({ memberId, config, now: NOW });
        expect(out.slots.map((s) => s.available)).toEqual([false, true, true]);
        expect(JSON.stringify(out)).not.toMatch(/"max"|bookedCount|allowOverMax/);
        expect(out).toMatchObject({ canBook: true, sessionsLeft: 6, cancelCutoffHours: 12 });
    });

    it("cancels free until the cut-off, then sends the member to their coach", async () => {
        const booking = { _id: oid(), slotId: oid(), memberId, status: "booked", startAt: new Date(NOW.getTime() + 13 * HOUR) };
        const find = vi.spyOn(PtBooking, "findOne").mockReturnValue(query(booking));
        vi.spyOn(PtBooking, "updateOne").mockReturnValue(query({ modifiedCount: 1 }));
        const seat = vi.spyOn(PtSlot, "updateOne").mockReturnValue(query({ modifiedCount: 1 }));
        await expect(pt.memberCancel({ memberId, config, bookingId: String(booking._id), now: NOW })).resolves.toEqual({ cancelled: true });
        expect(seat).toHaveBeenCalledWith({ _id: booking.slotId, bookedCount: { $gt: 0 } }, { $inc: { bookedCount: -1 } });

        find.mockReturnValue(query({ ...booking, startAt: new Date(NOW.getTime() + 11 * HOUR) }));
        await expect(pt.memberCancel({ memberId, config, bookingId: String(booking._id), now: NOW })).rejects.toMatchObject({ code: "TOO_LATE_TO_CANCEL" });
    });
});

describe("coach side", () => {
    const coach = { id: String(coachId), role: "Coach" };

    it("a coach manages only their own times", async () => {
        await expect(pt.listSlots({ id: String(oid()), role: "Coach" }, { coachId: String(coachId) })).rejects.toMatchObject({ status: 403 });
        vi.spyOn(PtSlot, "find").mockReturnValue(query([]));
        vi.spyOn(User, "find").mockReturnValue(query([{ _id: coachId, name: "Omar" }]));
        vi.spyOn(Member, "find").mockReturnValue(query([{ _id: memberId, name: "Sara", systemId: 7 }]));
        await expect(pt.listSlots({ id: String(oid()), role: "Head Coach" }, { coachId: String(coachId) })).resolves.toMatchObject({
            slots: [], coaches: [{ name: "Omar" }], clients: [{ name: "Sara", systemId: 7 }],
        });
    });

    it("repeats a weekly time and skips weeks already past", async () => {
        vi.spyOn(User, "findById").mockReturnValue(query({ _id: coachId, role: "Coach" }));
        const insert = vi.spyOn(PtSlot, "insertMany").mockImplementation(async (docs) => docs);
        const out = await pt.createSlots(coach, { date: "2026-12-11", start: "18:00", minutes: 60, repeatWeeks: 3, max: 2 }, NOW);
        expect(out.created).toBe(2);
        expect(insert.mock.calls[0][0][0].startAt).toEqual(new Date("2026-12-18T16:00:00Z")); // 18:00 Cairo
    });

    it("marks a late cancel or no-show used only near or after the time, dated on the booked day", async () => {
        const booking = { _id: oid(), slotId: oid(), coachId, memberId, status: "booked", dayKey: "2026-12-18", startAt: new Date(NOW.getTime() + 20 * HOUR) };
        const find = vi.spyOn(PtBooking, "findById").mockReturnValue(query(booking));
        await expect(pt.staffResolveBooking(coach, String(booking._id), { useSession: true }, 12, NOW)).rejects.toMatchObject({ code: "PT_NOT_LATE" });

        const past = { ...booking, startAt: new Date(NOW.getTime() - 2 * HOUR) };
        find.mockReturnValue(query(past));
        const use = vi.spyOn(Member, "findOneAndUpdate").mockReturnValue(query({ _id: memberId, userlog: [] }));
        vi.spyOn(Member.collection, "updateOne").mockResolvedValue({ modifiedCount: 1 });
        const save = vi.spyOn(PtBooking, "updateOne").mockReturnValue(query({ modifiedCount: 1 }));
        vi.spyOn(PtSlot, "updateOne").mockReturnValue(query({ modifiedCount: 1 }));
        await expect(pt.staffResolveBooking(coach, String(booking._id), { useSession: true }, 12, NOW)).resolves.toEqual({ status: "used" });
        const [filter, update] = use.mock.calls[0];
        expect(filter.userlog.$not.$elemMatch.createdAt).toEqual({ $gte: new Date("2026-12-17T22:00:00Z"), $lt: new Date("2026-12-18T22:00:00Z") });
        expect(update.$inc).toEqual({ used_PT_sessions: 1 });
        expect(update.$push.userlog).toMatchObject({ type: "pt-session", createdAt: past.startAt, coachId });
        expect(Member.collection.updateOne.mock.calls[0][1].$set["userlog.$.createdAt"]).toEqual(past.startAt);
        expect(save.mock.calls[0][1].$set.status).toBe("used");

        // No session left, or one already used that day: nothing changes.
        use.mockReturnValue(query(null));
        save.mockClear();
        await expect(pt.staffResolveBooking(coach, String(booking._id), { useSession: true }, 12, NOW)).rejects.toMatchObject({ code: "PT_SESSION_NOT_USABLE" });
        expect(save).not.toHaveBeenCalled();
    });

    it("the desk check-in marks today's booking attended", async () => {
        const update = vi.spyOn(PtBooking, "updateOne").mockReturnValue(query({ modifiedCount: 1 }));
        await pt.markAttended(memberId, NOW);
        expect(update).toHaveBeenCalledWith({ memberId, dayKey: "2026-12-18", status: "booked" }, { $set: { status: "attended" } });
    });
});

describe("priority class booking", () => {
    const { bookingWindowDays } = require("../services/memberApp/booking");
    const cfg = { booking: { windowDays: 7, ptPriorityDays: 2 } };
    it("gives members with active PT the extra days, others the normal window", () => {
        expect(bookingWindowDays(cfg, { couch_subscription_status: "active", PT_sessions_expDate: new Date("2027-01-01") }, NOW)).toBe(9);
        expect(bookingWindowDays(cfg, { couch_subscription_status: "active", PT_sessions_expDate: new Date("2026-12-01") }, NOW)).toBe(7);
        expect(bookingWindowDays(cfg, { couch_subscription_status: "inactive" }, NOW)).toBe(7);
        expect(bookingWindowDays({ booking: { windowDays: 7, ptPriorityDays: 0 } }, { couch_subscription_status: "active" }, NOW)).toBe(7);
    });
});

describe("session reminders", () => {
    it("reminds once, about 2 hours before, and not for a booking made inside that window", async () => {
        const tenantId = oid();
        const early = { _id: oid(), memberId, startAt: new Date(NOW.getTime() + 1.5 * HOUR), createdAt: new Date(NOW.getTime() - 24 * HOUR) };
        const lastMinute = { _id: oid(), memberId: oid(), startAt: new Date(NOW.getTime() + HOUR), createdAt: new Date(NOW.getTime() - 0.5 * HOUR) };
        const taken = { _id: oid(), memberId: oid(), startAt: new Date(NOW.getTime() + HOUR), createdAt: new Date(NOW.getTime() - 24 * HOUR) };
        vi.spyOn(PtBooking, "distinct").mockResolvedValue([tenantId]);
        const find = vi.spyOn(PtBooking, "find").mockReturnValue(query([early, lastMinute, taken]));
        // Another run already claimed `taken`.
        vi.spyOn(PtBooking, "updateOne").mockImplementation((filter) => query({ modifiedCount: String(filter._id) === String(taken._id) ? 0 : 1 }));

        const out = await pt.runPtReminders(NOW);

        expect(out.sent).toBe(1);
        expect(push.notifyMember).toHaveBeenCalledTimes(1);
        expect(push.notifyMember).toHaveBeenCalledWith(memberId, "pt_booking_reminder", expect.objectContaining({ when: expect.any(String) }));
        const filter = find.mock.calls[0][0];
        expect(filter).toMatchObject({ status: "booked", remindedAt: null });
        expect(filter.startAt.$lte.getTime()).toBe(NOW.getTime() + 2 * HOUR);
    });
});

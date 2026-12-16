import { describe, it, expect, vi, afterEach } from "vitest";
import mongoose from "mongoose";
import SessionSlot from "../models/SessionSlot";
import SlotBooking from "../models/SlotBooking";
import MemberOrder from "../models/MemberOrder";
import WaitlistEntry from "../models/WaitlistEntry";
import MemberRequest from "../models/MemberRequest";
import {
    findCoveringSubscription,
    canBuyDropIns,
    takeSeat,
    cancelBooking,
    expireEndedBookings,
    BookingError,
} from "../services/memberApp/booking";
import { assertPaymentMode, OrderError, orderView } from "../services/memberApp/orders";
import { createMemberRequest, freezeAllowance, RequestError } from "../services/memberApp/requests";
import { applyMemberFreeze, FreezeError } from "../utils/memberFreeze";
import { newOrderNo } from "../services/memberApp/orderNumbers";
import { resolveMemberAppConfig, unentitledSwitches, memberAppEntitlements } from "../services/memberApp/config";
import { memberAppSettingsSchema } from "../validation/schemas";

const oid = () => new mongoose.Types.ObjectId();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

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

afterEach(() => vi.restoreAllMocks());

const ALL_APP_KEYS = ["mobile_app", "app_catalog", "app_booking", "app_purchases", "app_requests", "app_pay_at_gym"];

function tenantWith(memberApp) {
    return { settings: { memberApp }, tenantTypeId: { behavior: { sessionsAndSchedule: true, sessionDropIns: true } } };
}

describe("pay at the gym switch", () => {
    it("turns purchases on only when granted and switched on", () => {
        const on = { modules: { purchases: true }, payments: { atGym: { enabled: true, holdHours: 24 } } };
        const cfg = resolveMemberAppConfig(tenantWith(on), { features: ALL_APP_KEYS });
        expect(cfg.paymentModes).toEqual(["at_gym"]);
        expect(cfg.modules.purchases).toBe(true);
        expect(cfg.atGym.holdHours).toBe(24);

        const notGranted = resolveMemberAppConfig(tenantWith(on), {
            features: ALL_APP_KEYS.filter((k) => k !== "app_pay_at_gym"),
        });
        expect(notGranted.paymentModes).toEqual([]);
        expect(notGranted.modules.purchases).toBe(false);

        const off = resolveMemberAppConfig(tenantWith({ modules: { purchases: true } }), { features: ALL_APP_KEYS });
        expect(off.modules.purchases).toBe(false);
        expect(off.atGym.holdHours).toBe(48);
    });

    it("refuses switching on a payment mode the gym is not granted", () => {
        const ent = memberAppEntitlements(null, ["mobile_app"]);
        expect(unentitledSwitches({}, ent, { atGym: { enabled: true } })).toEqual(["app_pay_at_gym"]);
        expect(unentitledSwitches({}, ent, { atGym: { enabled: false } })).toEqual([]);
    });

    it("validates the owner payload", () => {
        expect(memberAppSettingsSchema.safeParse({ payments: { atGym: { enabled: true, holdHours: 72 } } }).success).toBe(true);
        expect(memberAppSettingsSchema.safeParse({ payments: { atGym: { holdHours: 0 } } }).success).toBe(false);
        // Card payments (Phase 5) take only known providers.
        expect(memberAppSettingsSchema.safeParse({ payments: { online: { provider: "stripe" } } }).success).toBe(false);
    });
});

describe("package cover for a class", () => {
    const yoga = oid();
    const now = new Date();
    const sub = (over = {}) => ({
        _id: oid(),
        startDate: new Date(now.getTime() - 10 * DAY),
        endDate: new Date(now.getTime() + 10 * DAY),
        subscriptionStatus: "active",
        packageSnapshot: { opensAllSessions: true, includesOpenGym: true, sessionCredits: 9999 },
        ...over,
    });

    it("finds a running package that opens the class", () => {
        const member = { status: "active", subscriptions: [sub()] };
        expect(findCoveringSubscription(member, { sessionId: yoga, at: now })).toBeTruthy();
    });

    it("ignores frozen members, closed packages and packages that end before the class", () => {
        expect(findCoveringSubscription({ status: "frozen", subscriptions: [sub()] }, { sessionId: yoga, at: now })).toBeNull();
        expect(findCoveringSubscription({ status: "active", subscriptions: [sub({ refunded: true })] }, { sessionId: yoga, at: now })).toBeNull();
        const later = new Date(now.getTime() + 20 * DAY);
        expect(findCoveringSubscription({ status: "active", subscriptions: [sub()] }, { sessionId: yoga, at: later })).toBeNull();
    });
});

describe("drop-in buying", () => {
    it("needs purchases and pay at the gym", () => {
        expect(canBuyDropIns({ modules: { purchases: true }, paymentModes: ["at_gym"] })).toBe(true);
        expect(canBuyDropIns({ modules: { purchases: false }, paymentModes: ["at_gym"] })).toBe(false);
        expect(canBuyDropIns({ modules: { purchases: true }, paymentModes: [] })).toBe(false);
    });

    it("refuses a payment mode the gym does not take", () => {
        expect(() => assertPaymentMode({ modules: { purchases: true }, paymentModes: ["at_gym"] }, "online"))
            .toThrow(OrderError);
        expect(() => assertPaymentMode({ modules: { purchases: false }, paymentModes: ["at_gym"] }, "at_gym"))
            .toThrow(/not available/);
        expect(() => assertPaymentMode({ modules: { purchases: true }, paymentModes: ["at_gym"] }, "at_gym")).not.toThrow();
    });
});

describe("seats", () => {
    it("takes a seat only while attendees + bookings are under capacity", async () => {
        const update = vi.spyOn(SessionSlot, "updateOne").mockImplementation(() => query({ modifiedCount: 1 }));
        expect(await takeSeat("slot")).toBe(true);
        const [filter, change] = update.mock.calls[0];
        expect(filter.status).toBe("scheduled");
        expect(filter.$expr.$lt[1]).toBe("$capacity");
        expect(JSON.stringify(filter.$expr)).toContain("$bookedCount");
        expect(JSON.stringify(filter.$expr)).toContain("$attendees");
        expect(change).toEqual({ $inc: { bookedCount: 1 } });

        update.mockImplementation(() => query({ modifiedCount: 0 }));
        expect(await takeSeat("slot")).toBe(false);
    });

    it("starts every slot with no held seats", () => {
        expect(new SessionSlot({}).bookedCount).toBe(0);
    });
});

describe("cancelling a booking", () => {
    it("refuses members inside the cut-off, but not staff", async () => {
        const now = new Date();
        const booking = { _id: oid(), slotId: oid(), startAt: new Date(now.getTime() + HOUR), orderId: null };
        vi.spyOn(SlotBooking, "findOne").mockImplementation(() => query(booking));
        const update = vi.spyOn(SlotBooking, "findOneAndUpdate").mockImplementation(() => query({ ...booking, status: "cancelled" }));
        vi.spyOn(SessionSlot, "updateOne").mockImplementation(() => query({ modifiedCount: 1 }));
        vi.spyOn(SessionSlot, "exists").mockImplementation(() => query(null));

        await expect(cancelBooking({
            bookingId: String(booking._id), memberId: "m", by: "member", config: { booking: { cancelCutoffHours: 2 } }, now,
        })).rejects.toMatchObject({ code: "TOO_LATE_TO_CANCEL", statusCode: 409 });
        expect(update).not.toHaveBeenCalled();

        const done = await cancelBooking({ bookingId: String(booking._id), by: "staff", userId: "u", now });
        expect(done.status).toBe("cancelled");
        expect(update.mock.calls[0][1].$set).toMatchObject({ status: "cancelled", active: false, cancelledBy: "staff" });
    });

    it("never cancels a class the member is checked in to, and closes the booking", async () => {
        const booking = { _id: oid(), slotId: oid(), memberId: oid(), startAt: new Date(Date.now() + DAY), orderId: null };
        vi.spyOn(SlotBooking, "findOne").mockImplementation(() => query(booking));
        vi.spyOn(SessionSlot, "exists").mockImplementation(() => query({ _id: booking.slotId }));
        vi.spyOn(SessionSlot, "updateOne").mockImplementation(() => query({ modifiedCount: 1 }));
        vi.spyOn(WaitlistEntry, "findOneAndUpdate").mockImplementation(() => query(null));
        const update = vi.spyOn(SlotBooking, "findOneAndUpdate").mockImplementation(() => query(booking));
        for (const by of ["member", "staff"]) {
            await expect(cancelBooking({ bookingId: String(booking._id), by })).rejects.toMatchObject({ code: "ALREADY_CHECKED_IN" });
        }
        for (const [, change] of update.mock.calls) expect(change.$set.status).toBe("attended");
    });

    it("closes an ended class as attended for people on the roster, missed for the rest", async () => {
        const came = { _id: oid(), slotId: oid(), memberId: oid() };
        const missed = { _id: oid(), slotId: oid(), memberId: oid() };
        vi.spyOn(SlotBooking, "find").mockImplementation(() => query([came, missed]));
        vi.spyOn(SessionSlot, "exists").mockImplementation((f) => query(f._id === came.slotId ? { _id: f._id } : null));
        vi.spyOn(SessionSlot, "updateOne").mockImplementation(() => query({ modifiedCount: 1 }));
        const update = vi.spyOn(SlotBooking, "updateOne").mockImplementation(() => query({ modifiedCount: 1 }));
        expect(await expireEndedBookings()).toBe(2);
        expect(update.mock.calls.map(([, change]) => change.$set.status)).toEqual(["attended", "no_show"]);
    });

    it("sends a member who already paid to the gym", async () => {
        const booking = { _id: oid(), slotId: oid(), memberId: oid(), startAt: new Date(Date.now() + DAY), coveredBy: "drop_in", status: "confirmed" };
        vi.spyOn(SlotBooking, "findOne").mockImplementation(() => query(booking));
        vi.spyOn(SessionSlot, "exists").mockImplementation(() => query(null));
        await expect(cancelBooking({ bookingId: String(booking._id), by: "member" })).rejects.toMatchObject({ code: "PAID_BOOKING" });
    });

    it("rejects an unknown booking id", async () => {
        await expect(cancelBooking({ bookingId: "nope" })).rejects.toBeInstanceOf(BookingError);
    });
});

describe("orders", () => {
    it("hides the amount when the gym hides prices", () => {
        const order = { _id: oid(), orderNo: "AO-ABCDE", kind: "package", status: "pending_payment", amount: 900, item: { name: "Gold" } };
        expect(orderView(order, { showPrices: true }).amount).toBe(900);
        expect(orderView(order, { showPrices: false }).amount).toBeNull();
    });

    it("makes short readable order numbers", () => {
        const no = newOrderNo();
        expect(no).toMatch(/^AO-[2-9A-HJ-NP-Z]{5}$/);
    });

    it("holds one active booking per class and one pending request per type", () => {
        const bookingIdx = SlotBooking.schema.indexes().find(([fields]) => fields.slotId && fields.memberId);
        expect(bookingIdx[1]).toMatchObject({ unique: true, partialFilterExpression: { active: true } });
        const requestIdx = MemberRequest.schema.indexes().find(([fields]) => fields.type && fields.memberId);
        expect(requestIdx[1]).toMatchObject({ unique: true, partialFilterExpression: { status: "pending" } });
        const keyIdx = MemberOrder.schema.indexes().find(([fields]) => fields.idempotencyKey);
        expect(keyIdx[1].unique).toBe(true);
    });
});

function memberWithPackage({ freezeLimitDays = 10, used = 0, status = "active" } = {}) {
    const now = Date.now();
    return {
        _id: oid(),
        name: "Mona",
        status,
        isBlocked: false,
        freezeDaysUsed: used,
        freeze: [],
        subscriptions: [{
            _id: oid(),
            startDate: new Date(now - 5 * DAY),
            endDate: new Date(now + 25 * DAY),
            subscriptionStatus: "active",
            packageSnapshot: { name: "Gold", freezeLimitDays },
        }],
    };
}

describe("freeze requests", () => {
    it("reports the freeze days a member has left", () => {
        expect(freezeAllowance(memberWithPackage({ freezeLimitDays: 10, used: 3 }))).toMatchObject({
            hasPackage: true, canFreeze: true, daysLeft: 7,
        });
        expect(freezeAllowance(memberWithPackage({ freezeLimitDays: 5, used: 5 })).canFreeze).toBe(false);
        expect(freezeAllowance({ status: "active", subscriptions: [] }).hasPackage).toBe(false);
    });

    it("refuses more days than are left, or a start in the past", async () => {
        const tenant = { _id: oid() };
        const member = memberWithPackage({ freezeLimitDays: 10, used: 8 });
        await expect(createMemberRequest({ tenant, member, type: "freeze", body: { days: 3 } }))
            .rejects.toMatchObject({ code: "FREEZE_LIMIT" });
        await expect(createMemberRequest({ tenant, member, type: "freeze", body: { days: 1, startDate: "2000-01-01" } }))
            .rejects.toMatchObject({ code: "INVALID_START" });
        await expect(createMemberRequest({ tenant, member, type: "other" }))
            .rejects.toBeInstanceOf(RequestError);
    });

    it("asks a PT request for some detail", async () => {
        await expect(createMemberRequest({ tenant: { _id: oid() }, member: memberWithPackage(), type: "pt_session", body: {} }))
            .rejects.toMatchObject({ code: "DETAILS_REQUIRED" });
    });

    it("saves a valid freeze request starting today", async () => {
        const create = vi.spyOn(MemberRequest, "create").mockImplementation(async (doc) => ({ _id: oid(), ...doc }));
        const request = await createMemberRequest({
            tenant: { _id: oid() }, member: memberWithPackage(), type: "freeze", body: { days: 4, note: " back  injury " },
        });
        expect(create).toHaveBeenCalled();
        expect(request.freeze.days).toBe(4);
        expect(request.note).toBe("back injury");
    });
});

describe("applyMemberFreeze", () => {
    it("freezes now and debits the member's own allowance", async () => {
        const member = memberWithPackage({ freezeLimitDays: 10 });
        const start = new Date();
        const out = await applyMemberFreeze(member, { startDate: start, endDate: new Date(start.getTime() + 3 * DAY), createdBy: "u" });
        expect(out.requestedDays).toBe(3);
        expect(member.status).toBe("frozen");
        expect(member.freezeDaysUsed).toBe(3);
        expect(member.freeze).toHaveLength(1);
    });

    it("refuses inactive members and limits", async () => {
        const start = new Date();
        const end = new Date(start.getTime() + 20 * DAY);
        await expect(applyMemberFreeze(memberWithPackage({ status: "expired" }), { startDate: start, endDate: end }))
            .rejects.toBeInstanceOf(FreezeError);
        await expect(applyMemberFreeze(memberWithPackage({ freezeLimitDays: 10 }), { startDate: start, endDate: end }))
            .rejects.toMatchObject({ code: "FREEZE_LIMIT" });
    });
});

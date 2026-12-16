import { afterEach, describe, expect, it, vi } from "vitest";

const SessionSlot = require("../models/SessionSlot");
const SlotBooking = require("../models/SlotBooking");
const { isBookedClassNotOpenYet } = require("../utils/sessionSlotAttendance");

afterEach(() => vi.restoreAllMocks());
const now = new Date("2026-12-17T12:00:00Z");
const setup = ({ bookedLater, openNow }) => {
    vi.spyOn(SessionSlot, "exists").mockResolvedValue(openNow ? { _id: 1 } : null);
    return vi.spyOn(SlotBooking, "exists").mockResolvedValue(bookedLater ? { _id: 1 } : null);
};
const check = () => isBookedClassNotOpenYet({ memberId: "m", sessionId: "s", now });

describe("front-desk check-in for a booked class", () => {
    it("waits until check-in opens, two hours before the class", async () => {
        const booking = setup({ bookedLater: true, openNow: false });
        expect(await check()).toBe(true);
        expect(booking.mock.calls[0][0].startAt.$gt).toEqual(new Date("2026-12-17T14:00:00Z"));
    });
    it("lets them join another class of the session that is open now", async () => {
        setup({ bookedLater: true, openNow: true });
        expect(await check()).toBe(false);
    });
    it("does not affect members without a later booking today", async () => {
        setup({ bookedLater: false, openNow: false });
        expect(await check()).toBe(false);
    });
});

const {
    checkInDeniedPayload,
    checkInDeniedMessage,
} = require("./memberRestriction");

describe("checkInDeniedPayload payment plans", () => {
    const now = new Date("2026-03-10T12:00:00.000Z");

    it("returns PACKAGE_DEPOSIT_OVERDUE with details", () => {
        const member = {
            subscriptions: [{
                paymentPlan: {
                    mode: "deposit",
                    status: "overdue",
                    balanceDue: 100,
                    deposit: { settleBy: new Date("2026-03-01T00:00:00.000Z") },
                    restriction: { blockedForPayment: true },
                },
            }],
        };
        const payload = checkInDeniedPayload(member, now);
        expect(payload.code).toBe("PACKAGE_DEPOSIT_OVERDUE");
        expect(payload.details.dueDate).toBe("2026-03-01");
        expect(checkInDeniedMessage(member, now)).toBe(payload.message);
    });

    it("returns CHECKIN_MEMBER_BLOCKED for locked members", () => {
        const payload = checkInDeniedPayload({ isBlocked: true, restrictionType: "block" }, now);
        expect(payload.code).toBe("CHECKIN_MEMBER_BLOCKED");
        expect(payload.message).toMatch(/blocked/i);
    });

    it("returns CHECKIN_MEMBER_SUSPENDED for timed suspend", () => {
        const payload = checkInDeniedPayload({
            isBlocked: true,
            restrictionType: "suspend",
            suspendedUntil: new Date("2026-04-01T00:00:00.000Z"),
        }, now);
        expect(payload.code).toBe("CHECKIN_MEMBER_SUSPENDED");
    });
});

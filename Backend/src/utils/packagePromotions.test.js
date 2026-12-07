const {
    normalizePromotions,
    promotionsDiffer,
    snapshotPromotions,
} = require("./packagePromotions");
const { applyEntitlementPromotions } = require("./packagePromotionFulfillment");

describe("packagePromotions", () => {
    it("normalizes promotion lines and drops invalid refs", () => {
        expect(normalizePromotions([
            { type: "freeze_days", quantity: 3 },
            { type: "package", refId: "507f1f77bcf86cd799439011", quantity: 2, name: "PT Intro" },
            { type: "product", quantity: 1 },
            { type: "bogus", quantity: 1 },
        ])).toEqual([
            { type: "freeze_days", refId: null, quantity: 3, name: "" },
            {
                type: "package",
                refId: "507f1f77bcf86cd799439011",
                quantity: 2,
                name: "PT Intro",
            },
        ]);
    });

    it("detects order-insensitive promotion diffs", () => {
        const a = [
            { type: "freeze_days", quantity: 2 },
            { type: "pt_sessions", quantity: 1 },
        ];
        const b = [
            { type: "pt_sessions", quantity: 1 },
            { type: "freeze_days", quantity: 2 },
        ];
        const c = [
            { type: "freeze_days", quantity: 2 },
            { type: "pt_sessions", quantity: 1 },
            { type: "invitations", quantity: 1 },
        ];
        expect(promotionsDiffer(a, b)).toBe(false);
        expect(promotionsDiffer(a, c)).toBe(true);
        expect(promotionsDiffer(a, [])).toBe(true);
        expect(promotionsDiffer([], [])).toBe(false);
    });

    it("snapshots promotions for packageSnapshot", () => {
        expect(snapshotPromotions([
            { type: "session_credits", quantity: "4" },
        ])).toEqual([
            { type: "session_credits", refId: null, quantity: 4, name: "" },
        ]);
    });
});

describe("applyEntitlementPromotions", () => {
    it("bumps freeze, invites, session credits and returns PT extras", () => {
        const snap = {
            freezeLimitDays: 5,
            invitationLimit: 1,
            sessionCredits: 8,
            opensAllSessions: false,
        };
        const pt = applyEntitlementPromotions(snap, [
            { type: "freeze_days", quantity: 3 },
            { type: "invitations", quantity: 2 },
            { type: "session_credits", quantity: 4 },
            { type: "pt_sessions", quantity: 5 },
            { type: "package", refId: "x", quantity: 1 },
        ]);
        expect(pt).toBe(5);
        expect(snap).toMatchObject({
            freezeLimitDays: 8,
            invitationLimit: 3,
            sessionCredits: 12,
        });
    });

    it("skips session credit bumps for all-access snapshots", () => {
        const snap = { sessionCredits: 10000, opensAllSessions: true };
        applyEntitlementPromotions(snap, [{ type: "session_credits", quantity: 9 }]);
        expect(snap.sessionCredits).toBe(10000);
    });
});

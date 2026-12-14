import { describe, expect, it } from "vitest";

const {
    subscriptionSellerId,
    resolveDropInSoldBy,
    resolveDropInSeller,
    dropInSellerId,
    buildRepStats,
    buildTeamRevenue,
} = require("./salesCredit");

const NOW = new Date("2026-12-15T12:00:00Z");
const THIS_MONTH = new Date("2026-12-05T10:00:00Z");
const LAST_MONTH = new Date("2026-11-20T10:00:00Z");

const REP_A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const REP_B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const MANAGER = "cccccccccccccccccccccccc";
const ACCOUNTANT = "dddddddddddddddddddddddd";
const RECEPTIONIST = "eeeeeeeeeeeeeeeeeeeeeeee";

function sub(overrides = {}) {
    return { pricePaid: 1000, startDate: THIS_MONTH, createdBy: ACCOUNTANT, salesManager: null, ...overrides };
}

describe("contract attribution", () => {
    it("credits the rep whose package request was approved, even on another rep's book", () => {
        const member = { assignedSales: REP_B, subscriptions: [] };
        expect(subscriptionSellerId(sub({ salesManager: REP_A }), member)).toBe(REP_A);
    });

    it("credits the assigned rep when the desk assigns a contract to their guest", () => {
        const guest = { status: "guest", assignedSales: REP_A };
        expect(subscriptionSellerId(sub(), guest)).toBe(REP_A);
    });

    it("falls back to the creator when nobody is assigned", () => {
        expect(subscriptionSellerId(sub({ createdBy: REP_B }), { assignedSales: null })).toBe(REP_B);
    });
});

describe("drop-in attribution at creation", () => {
    const guest = { assignedSales: REP_A };

    it("credits the Sales rep who records it", () => {
        expect(resolveDropInSoldBy({ id: REP_B, role: "Sales" }, guest)).toBe(REP_B);
    });

    it("credits the Sales Manager who records it", () => {
        expect(resolveDropInSoldBy({ id: MANAGER, role: "Sales Manager" }, guest)).toBe(MANAGER);
    });

    it("credits the General Manager who records it", () => {
        const GM = "gm-1";
        expect(resolveDropInSoldBy({ id: GM, role: "General Manager" }, guest)).toBe(GM);
    });

    it("credits the guest's assigned rep when the desk records it", () => {
        expect(resolveDropInSoldBy({ id: RECEPTIONIST, role: "Receptionist" }, guest)).toBe(REP_A);
    });

    it("credits nobody for an anonymous walk-in recorded by the desk", () => {
        expect(resolveDropInSoldBy({ id: RECEPTIONIST, role: "Receptionist" }, null)).toBeNull();
    });
});

describe("drop-in attribution for stored rows", () => {
    it("uses the stamped soldBy", () => {
        expect(dropInSellerId({ soldBy: REP_A, createdBy: { _id: REP_B, role: "Sales" } })).toBe(REP_A);
    });

    it("resolves legacy rows from a sales creator, then the member's assigned rep", () => {
        expect(dropInSellerId({ createdBy: { _id: REP_B, role: "Sales" }, memberId: { assignedSales: REP_A } })).toBe(REP_B);
        expect(dropInSellerId({ createdBy: { _id: RECEPTIONIST, role: "Receptionist" }, memberId: { assignedSales: REP_A } })).toBe(REP_A);
        expect(dropInSellerId({ createdBy: { _id: RECEPTIONIST, role: "Receptionist" }, memberId: null })).toBeNull();
        // Legacy rows a GM recorded keep crediting the member's rep, so past numbers don't move.
        expect(dropInSellerId({ createdBy: { _id: "gm-1", role: "General Manager" }, memberId: { assignedSales: REP_A } })).toBe(REP_A);
    });
});

describe("target progress", () => {
    const members = [
        // Rep A's guest: desk-assigned contract this month → Rep A
        { status: "guest", assignedSales: REP_A, subscriptions: [sub({ pricePaid: 1000 })] },
        // Rep B's member, but Rep A sold this contract → Rep A
        { status: "active", assignedSales: REP_B, subscriptions: [sub({ pricePaid: 500, salesManager: REP_A })] },
        // Rep B's own contract, plus one from last month that must not count
        { status: "active", assignedSales: REP_B, subscriptions: [
            sub({ pricePaid: 700 }),
            sub({ pricePaid: 9999, startDate: LAST_MONTH }),
        ] },
        // Manager's own sale
        { status: "active", assignedSales: MANAGER, subscriptions: [sub({ pricePaid: 300, salesManager: MANAGER })] },
    ];
    const dropIns = [
        { amount: 150, createdAt: THIS_MONTH, soldBy: REP_A },
        { amount: 80, createdAt: THIS_MONTH, soldBy: null, createdBy: { _id: RECEPTIONIST, role: "Receptionist" }, memberId: { assignedSales: REP_B } },
        { amount: 60, createdAt: THIS_MONTH, soldBy: MANAGER },
        { amount: 999, createdAt: LAST_MONTH, soldBy: REP_A },
        { amount: 40, createdAt: THIS_MONTH, soldBy: null, createdBy: { _id: RECEPTIONIST, role: "Receptionist" }, memberId: null },
    ];

    it("adds contracts and drop-ins to each rep's own target", () => {
        const a = buildRepStats(members, REP_A, NOW, dropIns);
        expect(a).toMatchObject({ contractRevenue: 1500, dropInRevenue: 150, dropInCount: 1, monthlyRevenue: 1650, total: 1, guests: 1 });

        const b = buildRepStats(members, REP_B, NOW, dropIns);
        expect(b).toMatchObject({ contractRevenue: 700, dropInRevenue: 80, monthlyRevenue: 780, total: 2 });
    });

    it("gives the Sales Manager the whole team's contracts and drop-ins", () => {
        const team = buildTeamRevenue(members, [REP_A, REP_B, MANAGER], NOW, dropIns);
        expect(team).toMatchObject({
            contractRevenue: 1000 + 500 + 700 + 300,
            dropInRevenue: 150 + 80 + 60,
            monthlyRevenue: 2500 + 290,
        });
    });
});

describe("resolveDropInSeller", () => {
    const gm = async () => "gm-default";
    it("credits the GM when the Owner or Receptionist records for someone with no rep", async () => {
        expect(await resolveDropInSeller({ id: "owner", role: "Owner" }, { assignedSales: null }, gm)).toBe("gm-default");
        expect(await resolveDropInSeller({ id: "desk", role: "Receptionist" }, null, gm)).toBe("gm-default");
    });
    it("keeps the person's rep, or the recording seller, ahead of the GM", async () => {
        expect(await resolveDropInSeller({ id: "desk", role: "Receptionist" }, { assignedSales: "rep-a" }, gm)).toBe("rep-a");
        expect(await resolveDropInSeller({ id: "rep-b", role: "Sales" }, { assignedSales: "rep-a" }, gm)).toBe("rep-b");
    });
});

import { afterEach, describe, expect, it, vi } from "vitest";

const User = require("../models/User");
const Member = require("../models/Member");
const DropIn = require("../models/DropIn");
const { getSalesTeam, getSalesProfile, getSalesRevenue } = require("../controllers/userController");

const REP_A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const REP_B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const MANAGER = "cccccccccccccccccccccccc";
const ACCOUNTANT = "dddddddddddddddddddddddd";
const RECEPTIONIST = "eeeeeeeeeeeeeeeeeeeeeeee";

/** Chainable stand-in for a mongoose query that resolves to `rows`. */
function query(rows) {
    const q = {
        select: () => q,
        sort: () => q,
        populate: () => q,
        lean: () => q,
        then: (resolve, reject) => Promise.resolve(rows).then(resolve, reject),
    };
    return q;
}

function res() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
}

const now = new Date();
const team = [
    { _id: REP_A, name: "Rep A", role: "Sales", monthlyTarget: 5000 },
    { _id: REP_B, name: "Rep B", role: "Sales", monthlyTarget: 5000 },
    { _id: MANAGER, name: "Manager", role: "Sales Manager", monthlyTarget: 20000 },
];
const members = [
    // Guest on Rep A's book whose contract was assigned at the desk → Rep A
    { _id: "m1", status: "guest", assignedSales: REP_A, subscriptions: [
        { pricePaid: 1000, startDate: now, createdBy: ACCOUNTANT, salesManager: null },
    ] },
    // Rep B's member, contract sold by Rep A via package request → Rep A
    { _id: "m2", status: "active", assignedSales: REP_B, subscriptions: [
        { pricePaid: 500, startDate: now, createdBy: ACCOUNTANT, salesManager: REP_A },
    ] },
];
const dropIns = [
    // Guest drop-in recorded by Rep A
    { amount: 150, createdAt: now, soldBy: REP_A },
    // Legacy desk drop-in for Rep B's guest
    { amount: 80, createdAt: now, soldBy: null, createdBy: { _id: RECEPTIONIST, role: "Receptionist" }, memberId: { assignedSales: REP_B } },
];

function mockModels() {
    vi.spyOn(User, "find").mockImplementation((filter = {}) => (
        query(filter.role === "Sales" ? team.filter((u) => u.role === "Sales") : team)
    ));
    vi.spyOn(Member, "find").mockImplementation(() => query(members));
    vi.spyOn(DropIn, "find").mockImplementation(() => query(dropIns));
}

afterEach(() => vi.restoreAllMocks());

describe("sales target endpoints", () => {
    it("team view credits contracts and drop-ins to each rep, and the whole team to the manager", async () => {
        mockModels();
        const r = res();
        await getSalesTeam({ user: { id: MANAGER, role: "Sales Manager" }, tenant: {}, locationScope: { mode: "unrestricted" } }, r);

        expect(r.statusCode).toBe(200);
        const byId = Object.fromEntries(r.body.team.map((row) => [String(row._id || row.id), row.stats]));
        expect(byId[REP_A]).toMatchObject({ contractRevenue: 1500, dropInRevenue: 150, monthlyRevenue: 1650 });
        expect(byId[REP_B]).toMatchObject({ contractRevenue: 0, dropInRevenue: 80, monthlyRevenue: 80 });
        expect(byId[MANAGER]).toMatchObject({ monthlyRevenue: 1500 + 150 + 80 });
    });

    it("rep profile includes contracts sold on other reps' books and their drop-ins", async () => {
        mockModels();
        vi.spyOn(User, "findById").mockResolvedValue({ ...team[0], toObject: () => team[0] });
        // Book query returns documents; revenue query returns lean rows.
        vi.spyOn(Member, "find").mockImplementation((filter = {}) => (
            filter.assignedSales
                ? query(members.filter((m) => m.assignedSales === REP_A).map((m) => ({ ...m, toObject: () => m })))
                : query(members)
        ));

        const r = res();
        await getSalesProfile({ params: { id: REP_A }, user: { id: MANAGER, role: "Sales Manager" } }, r);

        expect(r.statusCode).toBe(200);
        expect(r.body.stats).toMatchObject({ total: 1, guests: 1, contractRevenue: 1500, dropInRevenue: 150, monthlyRevenue: 1650 });
    });

    it("a rep's own revenue counts desk-assigned contracts on their book plus drop-ins", async () => {
        mockModels();
        const r = res();
        await getSalesRevenue({ user: { id: REP_A, role: "Sales" }, tenant: {} }, r);

        expect(r.statusCode).toBe(200);
        expect(r.body.currentMonthRevenue).toBe(1650);
        expect(r.body.currentMonthDropInRevenue).toBe(150);
    });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const DropIn = require("../models/DropIn");
const { getDropInPayments } = require("../controllers/userController");

const rep = { _id: "rep-1", name: "Rep", role: "Sales" };
const row = (extra) => ({ _id: "d1", kind: "open_gym", amount: 100, listPrice: 120, paymentMethod: "cash", createdAt: new Date(), ...extra });

let filter;
async function call({ role = "Owner", query = {}, locationFilter = {} } = {}) {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await getDropInPayments({ user: { role }, query, locationFilter }, res);
    return res;
}

describe("Targets page drop-in payments", () => {
    beforeEach(() => {
        filter = null;
        const rows = [row({ soldBy: rep }), row({ _id: "d2", kind: "session", amount: 50, guestName: "Walk-in" })];
        vi.spyOn(DropIn, "find").mockImplementation((f) => {
            filter = f;
            const q = { populate: () => q, sort: () => q, lean: async () => rows };
            return q;
        });
    });

    it("returns each payment with totals for the range", async () => {
        const { body } = await call({ query: { dateFrom: "2026-12-01", dateTo: "2026-12-15", kind: "gym" } });
        expect(filter.kind).toBe("open_gym");
        expect(filter.createdAt.$gte).toBeInstanceOf(Date);
        expect(body.dropIns).toHaveLength(2);
        expect(body.summary).toMatchObject({ count: 2, revenue: 150, gymRevenue: 100, classRevenue: 50 });
    });

    it("keeps only the chosen rep's drop-ins, in the rows and the totals", async () => {
        const { body } = await call({ query: { salesRepId: "rep-1" } });
        expect(body.dropIns.map((d) => d._id)).toEqual(["d1"]);
        expect(body.summary.revenue).toBe(100);
    });

    it("limits drop-ins to the branches in scope", async () => {
        const branch = "64b000000000000000000001";
        await call({ locationFilter: { locationId: { $in: [branch] } } });
        expect(String(filter.locationId.$in[0])).toBe(branch);
    });

    it("refuses other roles and reversed dates", async () => {
        expect((await call({ role: "Sales" })).statusCode).toBe(403);
        expect((await call({ query: { dateFrom: "2026-12-15", dateTo: "2026-12-01" } })).statusCode).toBe(400);
    });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "module";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const Member = require("../models/Member");
const DropIn = require("../models/DropIn");
const { getSalesManagerRevenue } = require("../controllers/userController");

const A = new mongoose.Types.ObjectId();
const B = new mongoose.Types.ObjectId();

function chain(value) {
    const query = { then: (ok, fail) => Promise.resolve(value).then(ok, fail) };
    for (const name of ["select", "populate", "lean"]) query[name] = () => query;
    return query;
}

async function call(query, locationScope = { mode: "unrestricted" }) {
    const members = vi.spyOn(Member, "find").mockReturnValue(chain([{
        subscriptions: [
            { startDate: new Date("2026-12-08T08:00:00Z"), pricePaid: 1000, locationId: A },
            { startDate: new Date("2026-12-08T08:00:00Z"), pricePaid: 4000, locationId: B },
        ],
        pt_subscriptions: [{ createdAt: new Date("2026-12-08T08:00:00Z"), pricePaid: 500 }],
    }]));
    const dropIns = vi.spyOn(DropIn, "find").mockReturnValue(chain([]));
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await getSalesManagerRevenue({
        query,
        user: { role: "Owner" },
        locationScope,
        locationFilter: locationScope.mode === "one" ? { locationId: A } : {},
    }, res);
    return { body: res.json.mock.calls[0][0], status: res.status.mock.calls[0]?.[0], members, dropIns };
}

afterEach(() => vi.restoreAllMocks());

describe("revenue for a date range", () => {
    const week = { from: "2026-12-07", to: "2026-12-13" };

    it("returns only the range, and asks only for members with a sale in it", async () => {
        const { body, members, dropIns } = await call(week);
        expect(Object.keys(body)).toEqual(["currency", "range"]);
        expect(body.range).toMatchObject({ ...week, revenue: 5000, ptPacksRevenue: 500 });
        const sold = { $gte: new Date("2026-12-06T22:00:00.000Z"), $lte: new Date("2026-12-13T21:59:59.999Z") };
        expect(members.mock.calls[0][0].$or).toEqual([
            { subscriptions: { $elemMatch: { startDate: sold } } },
            { pt_subscriptions: { $elemMatch: { createdAt: sold } } },
        ]);
        expect(dropIns.mock.calls[0][0].createdAt).toEqual(sold);
    });

    it("counts packages by sale branch, and PT packs where the member bought a package", async () => {
        const { body, members, dropIns } = await call(week, { mode: "one", locationId: String(A) });
        expect(body.range).toMatchObject({ revenue: 1000, ptPacksRevenue: 500 });
        expect(String(members.mock.calls[0][0]["subscriptions.locationId"])).toBe(String(A));
        expect(String(dropIns.mock.calls[0][0].locationId.$in[0])).toBe(String(A));
    });

    it.each([
        [{ from: "2026-12-07" }],
        [{ from: "2026-12-32", to: "2027-01-01" }],
        [{ from: "2026-02-31", to: "2026-03-05" }],
        [{ from: "2026-12-13", to: "2026-12-07" }],
        [{ from: "2025-01-01", to: "2026-12-07" }],
    ])("refuses %o", async (query) => {
        const { status, members } = await call(query);
        expect(status).toBe(400);
        expect(members).not.toHaveBeenCalled();
    });

    it("leaves the Revenue page response alone without a range", async () => {
        const { body } = await call({});
        expect(Object.keys(body)).toEqual([
            "currency", "today", "currentYear", "todayRevenue", "currentYearRevenue", "selectedDate",
            "selectedDateRevenue", "todayBreakdown", "currentYearBreakdown", "selectedDateBreakdown", "monthlyBreakdown",
        ]);
        expect(body.todayBreakdown).not.toHaveProperty("ptPacksRevenue");
    });
});

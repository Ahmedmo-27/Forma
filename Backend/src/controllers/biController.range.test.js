import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const TenantMetricSnapshot = require("../models/TenantMetricSnapshot");
const { METRICS } = require("../services/bi/metrics");
const { addLocalDays } = require("../services/bi/time");
const { getDashboard } = require("./biController");

const BRANCH = "aaaaaaaaaaaaaaaaaaaaaaaa";
const features = ["members", "checkin", "pt_tracking", "accounting", "funnels", "exec_analytics"];

// One row per day, 1 Nov - 15 Dec. Each day's check-ins equal its position, so a wrong window shows.
const rows = (scale) => Array.from({ length: 45 }, (_, index) => ({
    localDate: addLocalDays("2026-11-01", index),
    computedAt: "2026-12-15T12:00:00.000Z",
    metrics: {
        statusActive: 50, checkIns: (index + 1) * scale, distinctVisitors: index, newJoins: 2 * scale,
        membershipSalesPiasters: 10000 * scale, discountGapPiasters: 100, termsEnded: 10, termsRenewed: index < 36 ? 5 : 8,
    },
    lists: { frozenDue: [{ id: "f", name: "Frozen" }], expiring: [{ id: "e" }] },
}));

async function dashboard(query = {}, { role = "Owner", locationScope = { mode: "unrestricted" } } = {}) {
    const next = vi.fn();
    const res = { set: vi.fn(), json: vi.fn() };
    await getDashboard({
        query, user: { role }, locationScope,
        tenant: { featureOverrides: { add: [], remove: [] } }, plan: { features },
    }, res, next);
    if (next.mock.calls.length) return { error: next.mock.calls[0][0] };
    const body = res.json.mock.calls[0][0];
    return { body, kpi: (key) => body.kpis.find((row) => row.key === key) };
}

beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-15T12:30:00Z"), toFake: ["Date"] });
    vi.spyOn(TenantMetricSnapshot, "find").mockImplementation((filter) => {
        const data = rows(filter.locationId ? 1 : 10).reverse();
        const query = { sort: () => query, limit: () => query, lean: async () => data };
        return query;
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("dashboard for a date range", () => {
    const week = { from: "2026-12-07", to: "2026-12-13", prevFrom: "2026-11-30", prevTo: "2026-12-06" };

    it("sums both windows, with check-ins over the range and the renewal rate of the range", async () => {
        const { body, kpi } = await dashboard(week);
        expect(body.range).toEqual({ ...week, firstDay: "2026-11-01", days: 7, prevDays: 7 });
        expect(kpi("checkIns")).toMatchObject({ value: 2800, previous: 2310, delta: 490 }); // days 37-43, then 30-36
        expect(kpi("membershipSalesPiasters")).toMatchObject({ value: 700000, previous: 700000 });
        expect(kpi("discountGapPiasters")).toMatchObject({ value: 700, previous: 700 });
        expect(kpi("renewalRate")).toMatchObject({ value: 0.8, previous: 0.5 });
        expect(kpi("activeMembers").value).toBe(50);
        expect(body.lists.frozenDue).toHaveLength(1);
    });

    it("reports how many days it really has", async () => {
        const { body } = await dashboard({ from: "2026-10-30", to: "2026-11-03", prevFrom: "2026-10-25", prevTo: "2026-10-29" });
        expect(body.range).toMatchObject({ firstDay: "2026-11-01", days: 3, prevDays: 0 });
    });

    it("counts different visitors for one day only", async () => {
        expect((await dashboard({ from: "2026-12-13", to: "2026-12-13" })).kpi("distinctVisitors").value).toBe(42);
        expect((await dashboard(week)).kpi("distinctVisitors").value).toBeNull();
    });

    it("returns a card for every metric to the owner", async () => {
        const { body } = await dashboard(week);
        expect(body.kpis.map((row) => row.key).sort()).toEqual(Object.keys(METRICS).sort());
    });

    it("reads only the selected branch", async () => {
        const { kpi } = await dashboard(week, { locationScope: { mode: "one", locationId: BRANCH } });
        expect(kpi("checkIns").value).toBe(280);
        for (const [filter] of TenantMetricSnapshot.find.mock.calls.filter(([f]) => f.grain === "day")) {
            expect(String(filter.locationId)).toBe(BRANCH);
        }
    });

    it("keeps role limits", async () => {
        const { body } = await dashboard(week, { role: "Sales" });
        expect(body.kpis.map((row) => row.key)).not.toContain("membershipSalesPiasters");
        expect(body.lists).not.toHaveProperty("frozenDue");
    });

    it.each([[{ from: "2026-12-07" }], [{ prevFrom: "2026-12-01", prevTo: "2026-12-02" }], [{ ...week, prevTo: "x" }], [{ from: "2026-12-13", to: "2026-12-07" }]])("refuses %o", async (query) => {
        expect((await dashboard(query)).error.status ?? (await dashboard(query)).error.statusCode).toBe(400);
    });

    it("is unchanged without a range", async () => {
        const { body, kpi } = await dashboard();
        expect(Object.keys(body)).toEqual([
            "empty", "stale", "timezone", "asOf", "localDate", "jobStatus", "quality", "kpis", "series", "segments",
            "funnel", "lists", "pending", "forecast", "definitions", "minSample",
        ]);
        expect(Object.keys(body.lists)).toEqual(["expiring", "atRisk", "declining", "ptExpiring"]);
        expect(body.kpis.map((row) => row.key)).toEqual([
            "activeMembers", "newJoins", "membershipSalesPiasters", "checkIns", "ptSessionsSold", "ptSessionsUsed", "ptSalesPiasters",
            "refundsPiasters", "discountGapPiasters", "peopleAdded", "peopleConverted", "renewalRate", "churnEvents",
        ]);
        expect(kpi("checkIns")).toMatchObject({ value: 450, previous: 440 }); // today and yesterday
        expect(kpi("newJoins")).toMatchObject({ value: 300, previous: 600 }); // 15 days, then the 30 before the month
        expect(kpi("discountGapPiasters").previous).toBeNull();
        expect(kpi("renewalRate")).toMatchObject({ value: 252 / 450, previous: null });
    });
});

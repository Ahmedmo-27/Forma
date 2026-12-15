import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { buildRevenueBreakdown, buildRevenueRange } = require("./revenueBreakdown");
const { parseContractTypeFilter, summarizeDropInRows, dropInKindFilter } = require("./dropInContracts");

const NOW = new Date("2026-12-10T10:00:00Z");

describe("buildRevenueBreakdown", () => {
    const members = [{
        subscriptions: [
            { startDate: new Date("2026-12-10T08:00:00Z"), pricePaid: 1000 },
            { startDate: new Date("2026-03-05T08:00:00Z"), pricePaid: 500 },
        ],
    }];
    const dropIns = [
        { kind: "open_gym", amount: 100, createdAt: new Date("2026-12-10T09:00:00Z") },
        { kind: "session", amount: 150, createdAt: new Date("2026-12-10T09:30:00Z") },
        { kind: "session", amount: 150, createdAt: new Date("2026-12-02T09:30:00Z") },
    ];

    it("adds gym and class drop-ins to daily, monthly and annual totals", () => {
        const out = buildRevenueBreakdown({ members, dropIns, now: NOW });
        expect(out.todayRevenue).toBe(1250);
        expect(out.currentYearRevenue).toBe(1900);
        const dec = out.monthlyBreakdown.find((m) => m.month === "2026-12");
        expect(dec.revenue).toBe(1400);
        expect(dec.salesCount).toBe(4);
    });

    it("keeps gym drop-ins and class drop-ins apart", () => {
        const out = buildRevenueBreakdown({ members, dropIns, now: NOW });
        expect(out.todayBreakdown).toMatchObject({
            subscriptionsRevenue: 1000,
            gymDropInsRevenue: 100,
            classDropInsRevenue: 150,
        });
        expect(out.currentYearBreakdown).toMatchObject({
            gymDropInsCount: 1,
            classDropInsCount: 2,
            classDropInsRevenue: 300,
        });
    });

    it("totals a selected date across all sources", () => {
        const out = buildRevenueBreakdown({ members, dropIns, now: NOW, selectedDate: "2026-12-02" });
        expect(out.selectedDateRevenue).toBe(150);
        expect(out.selectedDateBreakdown.classDropInsRevenue).toBe(150);
    });
});

describe("buildRevenueRange", () => {
    const week = { from: "2026-12-07", to: "2026-12-13" };

    it("cuts the week at Cairo midnight", () => {
        const dropIns = [
            { kind: "open_gym", amount: 1, createdAt: new Date("2026-12-06T21:59:00Z") }, // Sunday 23:59
            { kind: "open_gym", amount: 10, createdAt: new Date("2026-12-06T22:30:00Z") }, // Monday 00:30
            { kind: "session", amount: 100, createdAt: new Date("2026-12-13T21:30:00Z") }, // Sunday 23:30
            { kind: "session", amount: 1000, createdAt: new Date("2026-12-13T22:30:00Z") }, // next Monday 00:30
        ];
        expect(buildRevenueRange({ dropIns, ...week })).toMatchObject({
            revenue: 110, salesCount: 2, gymDropInsRevenue: 10, classDropInsRevenue: 100,
        });
    });

    it("takes refunds off and keeps PT packs out of revenue", () => {
        const members = [{
            subscriptions: [
                { startDate: new Date("2026-12-08T08:00:00Z"), pricePaid: 1000, refundAmount: 300 },
                { startDate: new Date("2026-11-08T08:00:00Z"), pricePaid: 9000 },
            ],
            pt_subscriptions: [
                { createdAt: new Date("2026-12-09T08:00:00Z"), pricePaid: 500, refundAmount: 200 },
                { createdAt: new Date("2026-11-09T08:00:00Z"), pricePaid: 700 },
            ],
        }];
        expect(buildRevenueRange({ members, ...week })).toMatchObject({
            revenue: 700, subscriptionsRevenue: 700, ptPacksRevenue: 300, ptPacksCount: 1,
        });
    });

    it("equals the same month on the Revenue page", () => {
        const members = [{
            subscriptions: [
                { startDate: new Date("2026-10-31T22:30:00Z"), pricePaid: 400 }, // 1 Nov in Cairo
                { startDate: new Date("2026-11-10T08:00:00Z"), packageSnapshot: { price: 600 }, transferFee: 50 },
                { startDate: new Date("2026-11-30T22:30:00Z"), pricePaid: 8000 }, // 1 Dec in Cairo
            ],
            pt_subscriptions: [{ createdAt: new Date("2026-11-10T08:00:00Z"), pricePaid: 900 }],
        }];
        const dropIns = [{ kind: "session", amount: 75, createdAt: new Date("2026-11-30T21:30:00Z") }];
        const { month, ...bucket } = buildRevenueBreakdown({ members, dropIns, now: NOW }).monthlyBreakdown
            .find((row) => row.month === "2026-11");
        expect(month).toBe("2026-11");
        expect(bucket.revenue).toBe(1125);
        expect(buildRevenueRange({ members, dropIns, from: "2026-11-01", to: "2026-11-30" })).toMatchObject(bucket);
    });
});

describe("contract type filter", () => {
    it("separates gym and class drop-ins", () => {
        expect(parseContractTypeFilter("drop_in_gym")).toEqual({ includeSubscriptions: false, includeDropIns: true, dropInKind: "gym" });
        expect(parseContractTypeFilter("drop_in_class").dropInKind).toBe("class");
        expect(parseContractTypeFilter(undefined)).toEqual({ includeSubscriptions: true, includeDropIns: true, dropInKind: null });
        expect(dropInKindFilter("gym")).toEqual({ kind: "open_gym" });
        expect(dropInKindFilter("class")).toEqual({ kind: "session" });
        expect(dropInKindFilter(null)).toEqual({});
    });

    it("summarizes drop-in rows by kind", () => {
        const summary = summarizeDropInRows([
            { netPaid: 100, dropIn: { kind: "open_gym" } },
            { netPaid: 150, dropIn: { kind: "session" } },
        ]);
        expect(summary).toEqual({ count: 2, revenue: 250, gymCount: 1, gymRevenue: 100, classCount: 1, classRevenue: 150 });
    });
});

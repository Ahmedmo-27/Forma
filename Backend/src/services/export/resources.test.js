import { describe, expect, it } from "vitest";
import { pageRows, EXPORT_MAX_ROWS, matchedSubscription } from "./resources.js";

describe("export resources paging", () => {
    it("slices in-memory rows without dropping later parts", () => {
        const all = Array.from({ length: 12_000 }, (_, i) => ({ id: i + 1 }));

        const part1 = pageRows(all, { offset: 0, limit: EXPORT_MAX_ROWS });
        expect(part1.total).toBe(12_000);
        expect(part1.rows).toHaveLength(5000);
        expect(part1.rows[0].id).toBe(1);
        expect(part1.rows.at(-1).id).toBe(5000);

        const part2 = pageRows(all, { offset: 5000, limit: EXPORT_MAX_ROWS });
        expect(part2.rows).toHaveLength(5000);
        expect(part2.rows[0].id).toBe(5001);

        const part3 = pageRows(all, { offset: 10000, limit: EXPORT_MAX_ROWS });
        expect(part3.rows).toHaveLength(2000);
        expect(part3.rows[0].id).toBe(10001);
        expect(part3.rows.at(-1).id).toBe(12000);
    });

    it("returns empty rows past the end", () => {
        const all = [{ id: 1 }];
        const page = pageRows(all, { offset: 5000, limit: EXPORT_MAX_ROWS });
        expect(page.total).toBe(1);
        expect(page.rows).toEqual([]);
    });
});

describe("members export row", () => {
    const member = {
        subscriptions: [
            { package: { _id: "pkgA", name: "A" }, endDate: "2026-04-15T10:00:00Z", packageSnapshot: { activityType: "gym" } },
            { package: { _id: "pkgB", name: "B" }, endDate: "2026-06-15T10:00:00Z", packageSnapshot: { activityType: "gym" } },
        ],
    };

    it("uses the subscription that matched the date range and package", () => {
        const sub = matchedSubscription(member, { dateFrom: "2026-04-01", dateTo: "2026-04-30", packageId: "pkgA" });
        expect(sub.package.name).toBe("A");
    });

    it("falls back to the latest subscription without filters", () => {
        expect(matchedSubscription(member, {}).package.name).toBe("B");
    });
});

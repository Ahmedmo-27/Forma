import { describe, expect, it } from "vitest";
import { pageRows, EXPORT_MAX_ROWS } from "./resources.js";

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

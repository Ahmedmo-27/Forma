import { describe, it, expect } from "vitest";
import { memberListProjection } from "./memberController";

describe("member list projection", () => {
    const now = new Date("2026-12-12T12:00:00Z");
    const projection = memberListProjection(now);

    it("never ships the whole userlog", () => {
        expect(projection.userlog).not.toBe(1);
        expect(projection.userlog.$filter).toBeDefined();
    });

    it("keeps transfer logs and only recent check-in / PT entries", () => {
        const [assign, recent] = projection.userlog.$filter.cond.$or;
        expect(assign).toEqual({ $eq: ["$$log.type", "assign"] });
        const [types, window] = recent.$and;
        expect(types.$in[1]).toEqual(["check-in", "pt-session"]);
        expect(window.$gte[1]).toEqual(new Date("2026-12-11T00:00:00Z"));
    });

    it("still selects the fields list screens render", () => {
        for (const field of ["name", "phones", "status", "subscriptions", "assignedSales", "current_couch", "isBlocked"]) {
            expect(projection[field]).toBe(1);
        }
    });
});

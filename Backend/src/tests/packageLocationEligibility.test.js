import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import {
    packageUsableAtLocation,
    subscriptionUsableAtLocation,
    subscriptionUsableAtLocationMongoCond,
    packageListLocationFilter,
    normalizeLocationEligibility,
} from "../utils/packageLocationEligibility";

const locA = new mongoose.Types.ObjectId().toString();
const locB = new mongoose.Types.ObjectId().toString();
const locC = new mongoose.Types.ObjectId().toString();

describe("packageLocationEligibility", () => {
    it("treats missing/all scope as usable at every branch", () => {
        expect(packageUsableAtLocation({ name: "Gold" }, locA)).toBe(true);
        expect(packageUsableAtLocation({ locationScope: "all" }, locA)).toBe(true);
        expect(packageUsableAtLocation({ locationScope: "all", eligibleLocationIds: [locA] }, locB)).toBe(true);
    });

    it("limits branches scope to its eligible ids (one or many)", () => {
        const one = { locationScope: "branches", eligibleLocationIds: [locA] };
        expect(packageUsableAtLocation(one, locA)).toBe(true);
        expect(packageUsableAtLocation(one, locB)).toBe(false);
        // No desk branch (single-branch gym) never blocks a package
        expect(packageUsableAtLocation(one, null)).toBe(true);

        const many = { locationScope: "branches", eligibleLocationIds: [locA, locB] };
        expect(packageUsableAtLocation(many, locA)).toBe(true);
        expect(packageUsableAtLocation(many, locB)).toBe(true);
        expect(packageUsableAtLocation(many, locC)).toBe(false);
    });

    it("reads a subscription's branch terms from its package snapshot", () => {
        const sub = { packageSnapshot: { locationScope: "branches", eligibleLocationIds: [locA] } };
        expect(subscriptionUsableAtLocation(sub, locA)).toBe(true);
        expect(subscriptionUsableAtLocation(sub, locB)).toBe(false);
        expect(subscriptionUsableAtLocation({ packageSnapshot: { name: "Legacy" } }, locB)).toBe(true);
        expect(subscriptionUsableAtLocation({ package: new mongoose.Types.ObjectId() }, locB)).toBe(true);
    });

    it("builds a $filter condition only when a desk branch is given", () => {
        expect(subscriptionUsableAtLocationMongoCond(null)).toBeNull();
        const cond = subscriptionUsableAtLocationMongoCond(locA);
        expect(cond.$or).toHaveLength(2);
        expect(String(cond.$or[1].$in[0])).toBe(locA);
    });

    it("rejects branches scope without ids on normalize", () => {
        const bad = normalizeLocationEligibility({ locationScope: "branches", eligibleLocationIds: [] });
        expect(bad.error).toBeTruthy();
        const ok = normalizeLocationEligibility({ locationScope: "branches", eligibleLocationIds: [locA] });
        expect(ok.error).toBeUndefined();
        expect(ok.eligibleLocationIds).toEqual([locA]);
    });

    it("lists full catalog for catalog=all and unrestricted", () => {
        expect(packageListLocationFilter({ query: { catalog: "all" }, locationScope: { mode: "one", locationId: locA } })).toEqual({});
        expect(packageListLocationFilter({ query: {}, locationScope: { mode: "unrestricted", selected: "all" } })).toEqual({});
    });

    it("filters list to all-scope or eligible branch when one selected", () => {
        const frag = packageListLocationFilter({
            query: {},
            locationScope: { mode: "one", locationId: locA, selected: locA },
        });
        expect(frag.$or).toBeTruthy();
        const branchClause = frag.$or.find((c) => c.locationScope === "branches");
        expect(branchClause.eligibleLocationIds.$in.map(String)).toContain(locA);
    });
});

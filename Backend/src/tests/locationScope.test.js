import { describe, it, expect } from "vitest";
import {
    userHasAllLocations,
    resolveAllowedLocationIds,
    userCanAccessLocation,
    userVisibleInLocationScope,
    filterUsersByLocationScope,
    memberSaleLocationFilter,
    subscriptionInLocationScope,
    keepSubscriptionsInLocationScope,
    locationFilterIsActive,
} from "../utils/locationScope";

describe("locationScope helpers", () => {
    it("treats Owner as all-locations regardless of flags", () => {
        expect(userHasAllLocations({ role: "Owner" })).toBe(true);
        expect(resolveAllowedLocationIds({ role: "Owner", allowedLocationIds: [] }, {})).toBeNull();
    });

    it("respects canAccessAllLocations for GM", () => {
        const gm = { role: "General Manager", canAccessAllLocations: true, allowedLocationIds: [] };
        expect(userHasAllLocations(gm)).toBe(true);
        expect(resolveAllowedLocationIds(gm, {})).toBeNull();
    });

    it("uses personal allowedLocationIds before role defaults", () => {
        const user = {
            role: "Receptionist",
            canAccessAllLocations: false,
            allowedLocationIds: ["aaaaaaaaaaaaaaaaaaaaaaaa"],
        };
        const tenant = {
            roleLocationAccess: {
                Receptionist: ["bbbbbbbbbbbbbbbbbbbbbbbb"],
            },
        };
        expect(resolveAllowedLocationIds(user, tenant)).toEqual(["aaaaaaaaaaaaaaaaaaaaaaaa"]);
        expect(userCanAccessLocation(user, tenant, "aaaaaaaaaaaaaaaaaaaaaaaa")).toBe(true);
        expect(userCanAccessLocation(user, tenant, "bbbbbbbbbbbbbbbbbbbbbbbb")).toBe(false);
    });

    it("falls back to roleLocationAccess when personal list is empty", () => {
        const user = { role: "Sales", canAccessAllLocations: false, allowedLocationIds: [] };
        const tenant = {
            roleLocationAccess: {
                Sales: ["cccccccccccccccccccccccc"],
            },
        };
        expect(resolveAllowedLocationIds(user, tenant)).toEqual(["cccccccccccccccccccccccc"]);
    });

    it("treats empty personal + empty role defaults as all locations", () => {
        const user = { role: "Sales Manager", canAccessAllLocations: false, allowedLocationIds: [] };
        expect(resolveAllowedLocationIds(user, {})).toBeNull();
        expect(resolveAllowedLocationIds(user, { roleLocationAccess: {} })).toBeNull();
    });

    it("scopes member reports by the branch each subscription was sold at", () => {
        const one = memberSaleLocationFilter({ mode: "one", locationId: "dddddddddddddddddddddddd" });
        expect(String(one["subscriptions.locationId"])).toBe("dddddddddddddddddddddddd");

        const subset = memberSaleLocationFilter({
            mode: "subset",
            locationIds: ["eeeeeeeeeeeeeeeeeeeeeeee", "ffffffffffffffffffffffff"],
        });
        expect(subset["subscriptions.locationId"].$in).toHaveLength(2);

        expect(memberSaleLocationFilter({ mode: "none" })["subscriptions.locationId"].$in).toEqual([]);
        expect(memberSaleLocationFilter({ mode: "unrestricted" })).toEqual({});
        expect(memberSaleLocationFilter(undefined)).toEqual({});
    });

    it("keeps only subscriptions sold in scope on loaded members", () => {
        expect(locationFilterIsActive({})).toBe(false);
        const loc = "dddddddddddddddddddddddd";
        const other = "eeeeeeeeeeeeeeeeeeeeeeee";
        const scope = { mode: "one", locationId: loc };
        expect(subscriptionInLocationScope({ locationId: loc }, scope)).toBe(true);
        expect(subscriptionInLocationScope({ locationId: other }, scope)).toBe(false);
        expect(subscriptionInLocationScope({ locationId: null }, scope)).toBe(false);
        expect(subscriptionInLocationScope({ locationId: other }, { mode: "unrestricted" })).toBe(true);

        const members = [{ subscriptions: [{ locationId: loc }, { locationId: other }] }];
        keepSubscriptionsInLocationScope(members, scope);
        expect(members[0].subscriptions).toHaveLength(1);
        const untouched = [{ subscriptions: [{ locationId: loc }, { locationId: other }] }];
        keepSubscriptionsInLocationScope(untouched, { mode: "unrestricted" });
        expect(untouched[0].subscriptions).toHaveLength(2);
    });

    it("filters staff lists by branch grants", () => {
        const branchA = "aaaaaaaaaaaaaaaaaaaaaaaa";
        const branchB = "bbbbbbbbbbbbbbbbbbbbbbbb";
        const one = { mode: "one", locationId: branchA };
        const allAccess = { role: "Sales Manager", canAccessAllLocations: true, allowedLocationIds: [] };
        const onlyA = { role: "Sales", canAccessAllLocations: false, allowedLocationIds: [branchA] };
        const onlyB = { role: "Sales", canAccessAllLocations: false, allowedLocationIds: [branchB] };

        expect(userVisibleInLocationScope(allAccess, {}, one)).toBe(true);
        expect(userVisibleInLocationScope(onlyA, {}, one)).toBe(true);
        expect(userVisibleInLocationScope(onlyB, {}, one)).toBe(false);
        expect(userVisibleInLocationScope(onlyA, {}, { mode: "unrestricted" })).toBe(true);

        const filtered = filterUsersByLocationScope([allAccess, onlyA, onlyB], {}, one);
        expect(filtered).toHaveLength(2);
        expect(filtered).toContain(allAccess);
        expect(filtered).toContain(onlyA);
    });
});

describe("plan multi_branches feature", () => {
    it("is on gold and platinum seeds only", async () => {
        const { DEFAULT_PLANS } = await import("../scripts/seedPlans");
        const byKey = Object.fromEntries(DEFAULT_PLANS.map((p) => [p.key, p]));
        expect(byKey.basic.features).not.toContain("multi_branches");
        expect(byKey.gold.features).toContain("multi_branches");
        expect(byKey.platinum.features).toContain("multi_branches");
        expect(byKey.gold.limits.maxBranches).toBe(2);
        expect(byKey.platinum.limits.maxBranches).toBe(10);
    });
});

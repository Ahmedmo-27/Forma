import { describe, it, expect, vi, afterEach } from "vitest";
import Location from "../models/Location";
import {
    applyLocationAccessToUser,
    applyLocationAccessInTenant,
    checkLocationIds,
    defaultLocationFieldsForRole,
} from "../utils/userLocationAccess";

describe("userLocationAccess", () => {
    it("defaults GM to all locations and staff to inherit", () => {
        expect(defaultLocationFieldsForRole("General Manager")).toEqual({
            canAccessAllLocations: true,
            allowedLocationIds: [],
        });
        expect(defaultLocationFieldsForRole("Sales")).toEqual({
            canAccessAllLocations: false,
            allowedLocationIds: [],
        });
    });

    it("rejects location grants from non Owner/GM", async () => {
        const user = { role: "Sales", allowedLocationIds: [], canAccessAllLocations: false, markModified() {} };
        const result = await applyLocationAccessToUser(
            { role: "Sales Manager" },
            user,
            { canAccessAllLocations: true }
        );
        expect(result.status).toBe(403);
    });

    it("sets all-locations when canAccessAllLocations is true", async () => {
        const user = { role: "Sales", allowedLocationIds: ["x"], canAccessAllLocations: false, markModified() {} };
        const result = await applyLocationAccessToUser(
            { role: "Owner" },
            user,
            { canAccessAllLocations: true }
        );
        expect(result.error).toBeUndefined();
        expect(user.canAccessAllLocations).toBe(true);
        expect(user.allowedLocationIds).toEqual([]);
        expect(result.canAccessAllLocations).toBe(true);
    });

    it("requires branches when option is set", async () => {
        const user = { role: "Coach", allowedLocationIds: [], canAccessAllLocations: false, markModified() {} };
        const result = await applyLocationAccessToUser(
            { role: "Owner" },
            user,
            { canAccessAllLocations: false, allowedLocationIds: [] },
            { requireBranches: true }
        );
        expect(result.status).toBe(400);
        expect(result.error).toMatch(/at least one branch/i);
    });
});

describe("branch grants after a branch was deleted, or across gyms", () => {
    const oid = (c) => c.repeat(24);
    const [live, deleted, homeBranch, home, other] = ["a", "b", "c", "d", "e"].map(oid);
    const existing = (...ids) => vi.spyOn(Location, "find").mockReturnValue({
        select: () => ({ lean: async () => ids.map((_id) => ({ _id })) }),
    });
    afterEach(() => vi.restoreAllMocks());

    it("drops a saved branch that no longer exists, but refuses an unknown one", async () => {
        existing(live);
        expect(await checkLocationIds([live, deleted], [deleted])).toEqual({ ids: [live] });
        expect((await checkLocationIds([live, deleted], [])).status).toBe(400);
    });

    it("never turns a list of deleted branches into no restriction", async () => {
        existing();
        expect((await checkLocationIds([deleted], [deleted])).error).toMatch(/at least one/i);
    });

    it("writes the membership sign-in reads, keeping the home fields in step", async () => {
        existing(live);
        const user = {
            tenantId: home, role: "Sales", allowedLocationIds: [deleted], canAccessAllLocations: false,
            memberships: [{ tenantId: home, role: "Sales", allowedLocationIds: [deleted], status: "active" }],
        };
        await applyLocationAccessInTenant({ role: "Owner" }, user, home, { allowedLocationIds: [live] });
        expect(user.memberships[0].allowedLocationIds.map(String)).toEqual([live]);
        expect(user.allowedLocationIds.map(String)).toEqual([live]);
    });

    it("restricts an owner of one gym who is a coach at another, without touching the home gym", async () => {
        existing(live);
        const user = {
            tenantId: home, role: "Owner", allowedLocationIds: [homeBranch], canAccessAllLocations: true,
            memberships: [
                { tenantId: home, role: "Owner", allowedLocationIds: [homeBranch], canAccessAllLocations: true, status: "active" },
                { tenantId: other, role: "Coach", allowedLocationIds: [], status: "active" },
            ],
        };
        await applyLocationAccessInTenant({ role: "Owner" }, user, other, { canAccessAllLocations: false, allowedLocationIds: [live] });
        expect(user.memberships[1]).toMatchObject({ role: "Coach", canAccessAllLocations: false });
        expect(user.memberships[1].allowedLocationIds.map(String)).toEqual([live]);
        expect(user.canAccessAllLocations).toBe(true);
        expect(user.allowedLocationIds).toEqual([homeBranch]);
    });
});

import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import {
    memberLinkedLocationIds,
    memberHasLocation,
    applyMemberLocations,
    linkMemberToDeskLocation,
    memberLinkedToLocationsClause,
} from "./memberLocations";
import { packageEligibleForMemberLocations } from "./packageLocationEligibility";
import { forbidIfOutOfLocationScope, memberLocationFilter } from "./locationScope";

describe("memberLocations helpers", () => {
    const branchA = new mongoose.Types.ObjectId();
    const branchB = new mongoose.Types.ObjectId();

    it("collects primary and linked branch ids", () => {
        expect(memberLinkedLocationIds({
            locationId: branchA,
            locationIds: [branchB, branchA],
        }).sort()).toEqual([String(branchA), String(branchB)].sort());
    });

    it("detects whether a member is linked to a branch", () => {
        const member = { locationId: branchA, locationIds: [branchA] };
        expect(memberHasLocation(member, branchA)).toBe(true);
        expect(memberHasLocation(member, branchB)).toBe(false);
        expect(memberHasLocation({ locationId: branchA, locationIds: [branchA, branchB] }, branchB)).toBe(true);
    });

    it("adds a branch without dropping the primary", () => {
        const member = { locationId: branchA, locationIds: [branchA] };
        applyMemberLocations(member, { addLocationId: branchB });
        expect(String(member.locationId)).toBe(String(branchA));
        expect(member.locationIds.map(String).sort()).toEqual([String(branchA), String(branchB)].sort());
    });

    it("sets primary and keeps it inside locationIds", () => {
        const member = { locationId: null, locationIds: [] };
        applyMemberLocations(member, { primaryLocationId: branchA });
        expect(String(member.locationId)).toBe(String(branchA));
        expect(member.locationIds.map(String)).toEqual([String(branchA)]);
    });

    it("builds an $or clause for linked locations", () => {
        const clause = memberLinkedToLocationsClause([branchA]);
        expect(clause.$or).toHaveLength(2);
        expect(String(clause.$or[0].locationId)).toBe(String(branchA));
        expect(String(clause.$or[1].locationIds)).toBe(String(branchA));
    });

    it("linkMemberToDeskLocation adds a new branch once", () => {
        const member = { locationId: branchA, locationIds: [branchA] };
        const first = linkMemberToDeskLocation(member, branchB);
        expect(first.linked).toBe(true);
        expect(member.locationIds.map(String).sort()).toEqual([String(branchA), String(branchB)].sort());
        const second = linkMemberToDeskLocation(member, branchB);
        expect(second.linked).toBe(false);
        expect(linkMemberToDeskLocation(member, null).linked).toBe(false);
    });
});

describe("guest package assign desk-branch linking", () => {
    const branchA = new mongoose.Types.ObjectId();
    const branchB = new mongoose.Types.ObjectId();

    it("links guest at A to desk B so B-scoped package is eligible and scope allows B", () => {
        const guest = {
            status: "guest",
            isMember: false,
            locationId: branchA,
            locationIds: [branchA],
        };
        const pkg = {
            locationScope: "branches",
            eligibleLocationIds: [branchB],
        };
        const filterB = memberLocationFilter({ mode: "one", locationId: String(branchB) });

        expect(packageEligibleForMemberLocations(pkg, memberLinkedLocationIds(guest), branchB)).toBe(false);
        expect(forbidIfOutOfLocationScope({ locationFilter: filterB }, guest)?.code)
            .toBe("MEMBER_LOCATION_FORBIDDEN");

        const link = linkMemberToDeskLocation(guest, branchB);
        expect(link.linked).toBe(true);
        expect(guest.locationIds.map(String).sort()).toEqual([String(branchA), String(branchB)].sort());

        expect(packageEligibleForMemberLocations(
            pkg,
            memberLinkedLocationIds(guest),
            branchB
        )).toBe(true);
        expect(forbidIfOutOfLocationScope({ locationFilter: filterB }, guest)).toBeNull();
    });

    it("still forbids out-of-scope members when no desk location is linkable", () => {
        const guest = {
            locationId: branchA,
            locationIds: [branchA],
        };
        const filterB = memberLocationFilter({ mode: "one", locationId: String(branchB) });
        expect(linkMemberToDeskLocation(guest, null).linked).toBe(false);
        expect(forbidIfOutOfLocationScope({ locationFilter: filterB }, guest)?.code)
            .toBe("MEMBER_LOCATION_FORBIDDEN");
    });
});

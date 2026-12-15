import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { buildMemberOps, homeBranchOf } from "./migrateMembersOffBranches";

const home = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();

describe("migrateMembersOffBranches", () => {
    it("falls back to the first linked branch when there is no home branch", () => {
        expect(String(homeBranchOf({ locationId: home, locationIds: [other] }))).toBe(String(home));
        expect(String(homeBranchOf({ locationId: null, locationIds: [other] }))).toBe(String(other));
        expect(homeBranchOf({})).toBeNull();
    });

    it("stamps unstamped sales and check-ins with the old home branch, then drops the fields", () => {
        const [op] = buildMemberOps([{
            _id: "m1",
            locationId: home,
            subscriptions: [{ locationId: null }, { locationId: other }],
            userlog: [{ type: "check-in" }, { type: "note" }],
        }]);
        const { update, arrayFilters } = op.updateOne;
        expect(update.$unset).toEqual({ locationId: "", locationIds: "" });
        expect(update.$set["subscriptions.$[s].locationId"]).toBe(home);
        expect(update.$set["userlog.$[l].locationId"]).toBe(home);
        expect(update.$set.createdLocationId).toBe(home);
        expect(arrayFilters).toHaveLength(2);
    });

    it("only unsets when nothing needs stamping (every array filter must be used)", () => {
        const [stamped] = buildMemberOps([{
            _id: "m2",
            locationId: home,
            createdLocationId: other,
            subscriptions: [{ locationId: other }],
            userlog: [{ type: "check-in", locationId: other }],
        }]);
        expect(stamped.updateOne.update.$set).toBeUndefined();
        expect(stamped.updateOne.arrayFilters).toBeUndefined();

        const [logsOnly] = buildMemberOps([{
            _id: "m3",
            locationId: home,
            createdLocationId: other,
            subscriptions: [{ locationId: other }],
            userlog: [{ type: "pt-session" }],
        }]);
        expect(Object.keys(logsOnly.updateOne.update.$set)).toEqual(["userlog.$[l].locationId"]);
        expect(logsOnly.updateOne.arrayFilters).toHaveLength(1);
    });
});

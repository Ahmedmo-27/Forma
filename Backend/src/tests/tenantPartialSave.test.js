import { describe, it, expect, vi, afterEach } from "vitest";
import mongoose from "mongoose";
import Tenant from "../models/Tenant";

describe("saving a partly loaded gym", () => {
    afterEach(() => vi.restoreAllMocks());

    async function savedSet(stored, projection) {
        const update = vi.spyOn(Tenant.collection, "updateOne").mockResolvedValue({ matchedCount: 1 });
        const doc = Tenant.hydrate({ _id: new mongoose.Types.ObjectId(), name: "Gym", slug: "gym", ...stored }, projection);
        doc.roleAccess = { Sales: [] };
        await doc.save({ validateBeforeSave: false });
        return update.mock.calls[0][1].$set;
    }

    // The field lists of the callers that load part of a gym and then save it.
    it.each([
        ["platform role access", "ownerUserId roleAccess roleLocationAccess planId tenantTypeId featureOverrides billing slug limitOverrides name"],
        ["overdue payments job", "name slug status ownerUserId currentPeriodEnd dunning billing"],
        ["platform bulk actions", "name slug status trialEndsAt ownerUserId"],
    ])("%s: leaves fields it did not load alone", async (_caller, fields) => {
        const loaded = fields.split(" ");
        const set = await savedSet({}, Object.fromEntries(["_id", "roleAccess", ...loaded].map((key) => [key, 1])));
        expect(set.roleAccess).toEqual({ Sales: [] });
        const touched = Object.keys(set).map((key) => key.split(".")[0]);
        expect(touched.filter((key) => !["roleAccess", "updatedAt", ...loaded].includes(key))).toEqual([]);
    });

    it("still forces EGP on a fully loaded gym", async () => {
        const set = await savedSet({ settings: { locale: { currency: "USD" } } });
        expect(set["settings.locale.currency"]).toBe("EGP");
    });
});

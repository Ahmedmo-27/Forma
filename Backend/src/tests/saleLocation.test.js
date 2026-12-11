/**
 * QA 2026-12-11 H14 (owner's decision 2026-12-12: "ask at sale time"): a sale made
 * from the "All branches" view by a multi-branch user must name its branch, so no new
 * sale is invisible to branch-scoped finance staff.
 */
const mongoose = require("mongoose");
const Location = require("../models/Location");
const { resolveSaleLocation } = require("../utils/saleLocation");

const A = new mongoose.Types.ObjectId();
const B = new mongoose.Types.ObjectId();

function mockLocations(ids) {
    vi.spyOn(Location, "find").mockReturnValue({
        select: () => ({ lean: () => Promise.resolve(ids.map((_id) => ({ _id }))) }),
    });
    vi.spyOn(Location, "findById").mockImplementation((id) => ({
        select: () => ({
            lean: () => Promise.resolve(ids.some((x) => String(x) === String(id)) ? { _id: id } : null),
        }),
    }));
}

const owner = { role: "Owner", canAccessAllLocations: true };
const multi = { planFeatures: ["multi_branches"] };

afterEach(() => vi.restoreAllMocks());

describe("resolveSaleLocation", () => {
    it("asks for a branch when a multi-branch user sells from All branches", async () => {
        mockLocations([A, B]);
        const out = await resolveSaleLocation({ user: owner, ...multi }, undefined);
        expect(out).toMatchObject({ status: 400, code: "SALE_LOCATION_REQUIRED" });
    });

    it("uses the branch picked at sale time", async () => {
        mockLocations([A, B]);
        const out = await resolveSaleLocation({ user: owner, ...multi }, String(B));
        expect(String(out.locationId)).toBe(String(B));
    });

    it("uses the navbar branch when one is selected", async () => {
        mockLocations([A, B]);
        const out = await resolveSaleLocation({ user: owner, ...multi, locationScope: { locationId: String(A) } }, undefined);
        expect(String(out.locationId)).toBe(String(A));
    });

    it("stamps the only branch without asking", async () => {
        mockLocations([A]);
        const out = await resolveSaleLocation({ user: owner, ...multi }, undefined);
        expect(String(out.locationId)).toBe(String(A));
    });

    it("does not ask when the plan has no multi-branch feature", async () => {
        mockLocations([A, B]);
        const out = await resolveSaleLocation({ user: owner, planFeatures: [] }, undefined);
        expect(out).toEqual({ locationId: null });
    });

    it("refuses a branch the user cannot access", async () => {
        mockLocations([A, B]);
        const user = { role: "Sales", canAccessAllLocations: false, allowedLocationIds: [A] };
        const out = await resolveSaleLocation({ user, ...multi }, String(B));
        expect(out).toMatchObject({ status: 403, code: "LOCATION_FORBIDDEN" });
    });
});

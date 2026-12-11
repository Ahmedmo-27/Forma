import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import PackageExceptionRequest from "../models/PackageExceptionRequest.js";
import { getExceptions } from "../controllers/packageExceptionController.js";

describe("packageExceptionController location scoping", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("includes unscoped (locationId: null) requests when viewer has branch filter", async () => {
        const branchId = new mongoose.Types.ObjectId();
        let capturedFilter = null;

        vi.spyOn(PackageExceptionRequest, "countDocuments").mockImplementation((filter) => {
            capturedFilter = filter;
            return Promise.resolve(0);
        });
        const chain = {
            populate: vi.fn().mockReturnThis(),
            sort: vi.fn().mockReturnThis(),
            skip: vi.fn().mockReturnThis(),
            limit: vi.fn().mockResolvedValue([]),
        };
        vi.spyOn(PackageExceptionRequest, "find").mockReturnValue(chain);

        const req = {
            query: { status: "pending", page: "1", limit: "10" },
            locationScope: { mode: "one", selected: String(branchId), locationId: String(branchId) },
            locationFilter: { locationId: branchId },
        };
        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(),
        };

        await getExceptions(req, res);

        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({ requests: [] })
        );
        expect(capturedFilter).toEqual({
            status: "pending",
            $or: [{ locationId: branchId }, { locationId: null }],
        });
    });

    it("does not expose unscoped requests when locationScope mode is none", async () => {
        let capturedFilter = null;
        const emptyFilter = { $in: [] };

        vi.spyOn(PackageExceptionRequest, "countDocuments").mockImplementation((filter) => {
            capturedFilter = filter;
            return Promise.resolve(0);
        });
        const chain = {
            populate: vi.fn().mockReturnThis(),
            sort: vi.fn().mockReturnThis(),
            skip: vi.fn().mockReturnThis(),
            limit: vi.fn().mockResolvedValue([]),
        };
        vi.spyOn(PackageExceptionRequest, "find").mockReturnValue(chain);

        const req = {
            query: { status: "pending", page: "1", limit: "10" },
            locationScope: { mode: "none", selected: "all", locationIds: [] },
            locationFilter: { locationId: emptyFilter },
        };
        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(),
        };

        await getExceptions(req, res);

        expect(capturedFilter).toEqual({
            status: "pending",
            locationId: emptyFilter,
        });
    });
});

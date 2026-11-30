import { describe, it, expect, vi, beforeEach } from "vitest";
import Member from "../models/Member";
const { buildMemberFilter, findMemberByIdentifier } = require("./memberLookup");

describe("buildMemberFilter", () => {
    it("matches a QR system id to that system id only", () => {
        expect(buildMemberFilter("S100")).toEqual({ systemId: 100 });
        expect(buildMemberFilter("s100003")).toEqual({ systemId: 100003 });
    });

    it("matches a QR member id to that member id only", () => {
        expect(buildMemberFilter("M100")).toEqual({ memberId: 100 });
        expect(buildMemberFilter("m100003")).toEqual({ memberId: 100003 });
    });

    it("matches a printed barcode to the barcode field", () => {
        expect(buildMemberFilter("FF000105")).toEqual({ barcode: "FF000105" });
    });

    it("accepts a bare number with memberId prioritized over systemId", () => {
        expect(buildMemberFilter("100")).toEqual({
            $or: [{ memberId: 100 }, { systemId: 100 }],
        });
    });
});

describe("findMemberByIdentifier", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("prefers a memberId match over a colliding systemId guest", async () => {
        const subscriber = { _id: "sub", memberId: 100, systemId: 900 };
        const findOne = vi.spyOn(Member, "findOne").mockImplementation((filter) => {
            if (filter.memberId === 100) return Promise.resolve(subscriber);
            if (filter.systemId === 100) {
                return Promise.resolve({ _id: "guest", systemId: 100, isMember: false });
            }
            return Promise.resolve(null);
        });

        const result = await findMemberByIdentifier("100");
        expect(result).toBe(subscriber);
        expect(findOne).toHaveBeenCalledTimes(1);
        expect(findOne).toHaveBeenCalledWith({ memberId: 100 });
    });

    it("falls back to systemId when no memberId match exists", async () => {
        const guest = { _id: "guest", systemId: 100, isMember: false };
        const findOne = vi.spyOn(Member, "findOne").mockImplementation((filter) => {
            if (filter.memberId === 100) return Promise.resolve(null);
            if (filter.systemId === 100) return Promise.resolve(guest);
            return Promise.resolve(null);
        });

        const result = await findMemberByIdentifier("100");
        expect(result).toBe(guest);
        expect(findOne).toHaveBeenCalledTimes(2);
        expect(findOne).toHaveBeenNthCalledWith(1, { memberId: 100 });
        expect(findOne).toHaveBeenNthCalledWith(2, { systemId: 100 });
    });
});

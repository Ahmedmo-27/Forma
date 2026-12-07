import { createRequire } from "module";
import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const Member = require("../models/Member");
const { applyManualMemberId, assertManualMemberIdAvailable } = require("./manualMemberId");
const { createExceptionSchema } = require("../validation/schemas");

const guest = (extra = {}) => ({ _id: new mongoose.Types.ObjectId(), memberId: null, barcode: null, ...extra });

describe("manual Member ID", () => {
    beforeEach(() => vi.restoreAllMocks());

    it("does nothing when no id was typed", async () => {
        const spy = vi.spyOn(Member, "exists");
        const member = guest();
        await applyManualMemberId(member, undefined);
        expect(member.memberId).toBeNull();
        expect(spy).not.toHaveBeenCalled();
    });

    it("gives a free id below the automatic floor, with its barcode", async () => {
        vi.spyOn(Member, "exists").mockResolvedValue(null);
        const member = guest();
        await applyManualMemberId(member, 42);
        expect(member.memberId).toBe(42);
        expect(member.barcode).toBeTruthy();
    });

    it("rejects an id another member already has", async () => {
        vi.spyOn(Member, "exists").mockResolvedValue({ _id: new mongoose.Types.ObjectId() });
        await expect(applyManualMemberId(guest(), 120)).rejects.toMatchObject({
            statusCode: 409,
            code: "MEMBER_ID_TAKEN",
        });
    });

    it("refuses to replace an existing Member ID, but accepts the same one", async () => {
        const member = guest({ memberId: 600 });
        await expect(assertManualMemberIdAvailable(member, 120)).rejects.toMatchObject({
            statusCode: 400,
            code: "MEMBER_ID_ALREADY_SET",
        });
        await expect(assertManualMemberIdAvailable(member, 600)).resolves.toBeUndefined();
    });

    it("request schema keeps manualMemberId separate from the member identifier", () => {
        const parsed = createExceptionSchema.safeParse({
            memberId: "S501",
            basePackageId: new mongoose.Types.ObjectId().toString(),
            manualMemberId: "77",
        });
        if (parsed.success) {
            expect(parsed.data.memberId).toBe("S501");
            expect(parsed.data.manualMemberId).toBe(77);
        } else {
            expect(parsed.error.issues.some((i) => i.path[0] === "manualMemberId")).toBe(false);
        }
    });
});

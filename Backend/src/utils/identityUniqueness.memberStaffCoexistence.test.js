import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const User = require("../models/User");
const Member = require("../models/Member");
const {
    assertPhoneAvailable,
    findPhoneConflict,
} = require("./identityUniqueness");

function mockFindOne(Model, value) {
    return vi.spyOn(Model, "findOne").mockReturnValue({
        select: vi.fn().mockResolvedValue(value),
    });
}

describe("member/staff phone coexistence", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("findPhoneConflict(for: member) skips User and returns null when no same-tenant member", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        const userSpy = vi.spyOn(User, "findOne");
        mockFindOne(Member, null);

        await expect(findPhoneConflict("01012345678", {
            for: "member",
            tenantId,
        })).resolves.toMatchObject({
            kind: null,
            phoneKey: "201012345678",
        });

        expect(userSpy).not.toHaveBeenCalled();
        expect(Member.findOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId }));
    });

    it("findPhoneConflict(for: member) still finds same-tenant members", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        const memberId = new mongoose.Types.ObjectId();
        mockFindOne(Member, {
            _id: memberId,
            tenantId,
            systemId: 101,
            name: "Existing Member",
        });

        await expect(findPhoneConflict("01012345678", {
            for: "member",
            tenantId,
        })).resolves.toMatchObject({
            kind: "member",
            phoneKey: "201012345678",
            tenantId,
            doc: expect.objectContaining({ systemId: 101 }),
        });
    });

    it("assertPhoneAvailable(for: member) allows phones that exist only as staff", async () => {
        const staffTenant = new mongoose.Types.ObjectId();
        const memberTenant = new mongoose.Types.ObjectId();
        mockFindOne(Member, null);

        await expect(assertPhoneAvailable("01099998888", {
            for: "member",
            tenantId: memberTenant,
        })).resolves.toBe("201099998888");

        // Staff identity still blocks the same phone.
        mockFindOne(User, {
            _id: new mongoose.Types.ObjectId(),
            tenantId: staffTenant,
        });
        await expect(assertPhoneAvailable("01099998888")).rejects.toMatchObject({
            statusCode: 409,
            code: "CONFLICT_DUPLICATE",
            field: "phone",
        });
    });

    it("assertPhoneAvailable(for: member) rejects same-tenant member duplicates", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        mockFindOne(Member, {
            _id: new mongoose.Types.ObjectId(),
            tenantId,
        });

        await expect(assertPhoneAvailable("01012345678", {
            for: "member",
            tenantId,
        })).rejects.toMatchObject({
            statusCode: 409,
            field: "phone",
        });
    });

    it("staff identity (for: user) still conflicts with members anywhere", async () => {
        mockFindOne(User, null);
        mockFindOne(Member, {
            _id: new mongoose.Types.ObjectId(),
            tenantId: new mongoose.Types.ObjectId(),
        });

        await expect(assertPhoneAvailable("01055556666")).rejects.toMatchObject({
            statusCode: 409,
            field: "phone",
        });
    });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const User = require("../models/User");
const Member = require("../models/Member");
const PlatformUser = require("../models/PlatformUser");
const {
    normalizePhone,
    phoneCandidates,
    assertEmailAvailable,
    assertPhoneAvailable,
    findPhoneConflict,
} = require("./identityUniqueness");

describe("global identity uniqueness", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("treats local and country-code phone formats as the same number", () => {
        expect(normalizePhone("01012345678")).toBe("201012345678");
        expect(normalizePhone("+20 101 234 5678")).toBe("201012345678");
        expect(phoneCandidates("01012345678")).toEqual(expect.arrayContaining([
            "01012345678",
            "201012345678",
        ]));
    });

    it("rejects an email already used by a gym user or a platform user", async () => {
        vi.spyOn(User, "findOne").mockResolvedValueOnce({ _id: new mongoose.Types.ObjectId() });
        await expect(assertEmailAvailable("Owner@Gym.com")).rejects.toMatchObject({
            statusCode: 409,
            field: "email",
        });

        vi.spyOn(User, "findOne").mockResolvedValueOnce(null);
        vi.spyOn(PlatformUser, "findOne").mockResolvedValueOnce({ _id: new mongoose.Types.ObjectId() });
        await expect(assertEmailAvailable("admin@forma.app")).rejects.toMatchObject({
            statusCode: 409,
            field: "email",
        });
    });

    function mockFindOne(Model, value) {
        return vi.spyOn(Model, "findOne").mockReturnValue({
            select: vi.fn().mockResolvedValue(value),
        });
    }

    it("allows a phone already used by a member when checking staff identity", async () => {
        mockFindOne(User, null);
        const memberSpy = vi.spyOn(Member, "findOne");
        await expect(assertPhoneAvailable("01012345678")).resolves.toBe("201012345678");
        expect(memberSpy).not.toHaveBeenCalled();
    });

    it("allows the same member phone in another tenant", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        mockFindOne(User, null);
        mockFindOne(Member, null);
        await expect(assertPhoneAvailable("01012345678", {
            for: "member",
            tenantId,
        })).resolves.toBe("201012345678");
        expect(Member.findOne).toHaveBeenCalledWith(expect.objectContaining({
            tenantId,
        }));
    });

    it("rejects a member phone already used in the same tenant", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        mockFindOne(User, null);
        mockFindOne(Member, { _id: new mongoose.Types.ObjectId(), tenantId });
        await expect(assertPhoneAvailable("01012345678", {
            for: "member",
            tenantId,
        })).rejects.toMatchObject({
            statusCode: 409,
            field: "phone",
        });
    });

    it("allows a member phone that belongs to staff anywhere", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        // Member purpose skips User lookup; only same-tenant members conflict.
        const userSpy = vi.spyOn(User, "findOne");
        mockFindOne(Member, null);
        await expect(assertPhoneAvailable("01012345678", {
            for: "member",
            tenantId,
        })).resolves.toBe("201012345678");
        expect(userSpy).not.toHaveBeenCalled();
        expect(Member.findOne).toHaveBeenCalledWith(expect.objectContaining({
            tenantId,
        }));
    });

    it("accepts a phone that belongs to the user being edited", async () => {
        const userId = new mongoose.Types.ObjectId();
        mockFindOne(User, null);
        mockFindOne(Member, null);
        await expect(assertPhoneAvailable("01012345678", { excludeUserId: userId })).resolves.toBe("201012345678");
        expect(User.findOne).toHaveBeenCalledWith(expect.objectContaining({
            _id: { $ne: userId },
        }));
    });

    it("findPhoneConflict returns staff vs member vs none", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        const userId = new mongoose.Types.ObjectId();
        mockFindOne(User, { _id: userId, tenantId });
        await expect(findPhoneConflict("01012345678")).resolves.toMatchObject({
            kind: "user",
            phoneKey: "201012345678",
            tenantId,
        });

        // Staff identity ignores members entirely.
        mockFindOne(User, null);
        const memberSpy = vi.spyOn(Member, "findOne");
        await expect(findPhoneConflict("01012345678")).resolves.toMatchObject({
            kind: null,
            phoneKey: "201012345678",
        });
        expect(memberSpy).not.toHaveBeenCalled();

        const memberId = new mongoose.Types.ObjectId();
        mockFindOne(Member, {
            _id: memberId,
            tenantId,
            systemId: 42,
            name: "Ahmed",
            locationId: new mongoose.Types.ObjectId(),
        });
        await expect(findPhoneConflict("01012345678", { for: "member", tenantId })).resolves.toMatchObject({
            kind: "member",
            phoneKey: "201012345678",
            tenantId,
            doc: expect.objectContaining({ systemId: 42, name: "Ahmed" }),
        });

        mockFindOne(User, null);
        mockFindOne(Member, null);
        await expect(findPhoneConflict("01099999999")).resolves.toMatchObject({
            kind: null,
            phoneKey: "201099999999",
        });
    });
});

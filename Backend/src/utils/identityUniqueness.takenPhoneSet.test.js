import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const User = require("../models/User");
const Member = require("../models/Member");
const { takenPhoneSet, phoneAlreadyUsed } = require("./identityUniqueness");

describe("takenPhoneSet staff/member scope", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("with tenantId omits staff User phones (member import coexistence)", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        const userFind = vi.spyOn(User, "find");
        vi.spyOn(Member, "find").mockReturnValue({
            select: vi.fn().mockReturnValue({
                lean: vi.fn().mockResolvedValue([
                    { phones: "01011112222", phoneKey: "201011112222" },
                ]),
            }),
        });

        const taken = await takenPhoneSet(["01011112222", "01033334444"], { tenantId });

        expect(userFind).not.toHaveBeenCalled();
        expect(Member.find).toHaveBeenCalledWith(expect.objectContaining({ tenantId }));
        expect(phoneAlreadyUsed(taken, "01011112222")).toBe(true);
        expect(phoneAlreadyUsed(taken, "01033334444")).toBe(false);
    });

    it("without tenantId includes staff User phones", async () => {
        vi.spyOn(Member, "find").mockReturnValue({
            select: vi.fn().mockReturnValue({
                lean: vi.fn().mockResolvedValue([]),
            }),
        });
        vi.spyOn(User, "find").mockReturnValue({
            select: vi.fn().mockReturnValue({
                lean: vi.fn().mockResolvedValue([
                    { mobile_number: "01055556666", phoneKey: "201055556666" },
                ]),
            }),
        });

        const taken = await takenPhoneSet(["01055556666", "01077778888"]);

        expect(User.find).toHaveBeenCalled();
        expect(phoneAlreadyUsed(taken, "01055556666")).toBe(true);
        expect(phoneAlreadyUsed(taken, "01077778888")).toBe(false);
    });
});

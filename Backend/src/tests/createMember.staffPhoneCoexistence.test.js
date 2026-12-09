import { createRequire } from "module";
import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const User = require("../models/User");
const Member = require("../models/Member");
const { findPhoneConflict } = require("../utils/identityUniqueness");

/**
 * Mirrors createMember phone-conflict branching after the staff/member coexistence change.
 * Staff User phones must not produce CONFLICT_DUPLICATE on the member path.
 */
async function memberCreatePhoneDecision(phones, { tenantId }) {
    const conflict = await findPhoneConflict(phones, {
        for: "member",
        tenantId,
    });
    // Staff User phones are ignored on the member path (for: "member" skips User lookup).
    // Members are gym-wide (no branch), so any same-gym member phone is the same person.
    if (conflict.kind === "member") {
        return {
            status: 409,
            code: "MEMBER_EXISTS_HERE",
            field: "phone",
            member: { systemId: conflict.doc.systemId, name: conflict.doc.name },
        };
    }
    return { status: 201, phoneKey: conflict.phoneKey };
}

function mockFindOneSelect(Model, value) {
    return vi.spyOn(Model, "findOne").mockReturnValue({
        select: vi.fn().mockResolvedValue(value),
    });
}

describe("createMember phone decision (staff coexistence)", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("allows create when phone belongs only to staff elsewhere", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        const locationId = new mongoose.Types.ObjectId();
        const userSpy = vi.spyOn(User, "findOne");
        mockFindOneSelect(Member, null);

        const decision = await memberCreatePhoneDecision("01012345678", { tenantId, locationId });

        expect(userSpy).not.toHaveBeenCalled();
        expect(decision).toEqual({
            status: 201,
            phoneKey: "201012345678",
        });
        expect(decision.code).not.toBe("CONFLICT_DUPLICATE");
    });

    it("returns MEMBER_EXISTS_HERE for any same-gym member, whatever branch the desk is at", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        mockFindOneSelect(Member, {
            _id: new mongoose.Types.ObjectId(),
            systemId: 55,
            name: "Already Here",
            tenantId,
        });

        const decision = await memberCreatePhoneDecision("01012345678", { tenantId });

        expect(decision).toMatchObject({
            status: 409,
            code: "MEMBER_EXISTS_HERE",
            field: "phone",
            member: { systemId: 55, name: "Already Here" },
        });
    });
});

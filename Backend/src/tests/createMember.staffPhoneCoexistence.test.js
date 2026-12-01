import { createRequire } from "module";
import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const User = require("../models/User");
const Member = require("../models/Member");
const { findPhoneConflict } = require("../utils/identityUniqueness");
const { memberHasLocation } = require("../utils/memberLocations");

/**
 * Mirrors createMember phone-conflict branching after the staff/member coexistence change.
 * Staff User phones must not produce CONFLICT_DUPLICATE on the member path.
 */
async function memberCreatePhoneDecision(phones, { tenantId, locationId }) {
    const conflict = await findPhoneConflict(phones, {
        for: "member",
        tenantId,
    });
    if (conflict.kind === "user") {
        return {
            status: 409,
            code: "CONFLICT_DUPLICATE",
            message: "This phone number is already in use.",
            field: "phone",
        };
    }
    if (conflict.kind === "member") {
        if (memberHasLocation(conflict.doc, locationId)) {
            return {
                status: 409,
                code: "MEMBER_EXISTS_HERE",
                field: "phone",
                member: { systemId: conflict.doc.systemId, name: conflict.doc.name },
            };
        }
        return {
            status: 409,
            code: "MEMBER_EXISTS_OTHER_LOCATION",
            field: "phone",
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

    it("returns MEMBER_EXISTS_HERE for same-tenant same-branch member", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        const locationId = new mongoose.Types.ObjectId();
        mockFindOneSelect(Member, {
            _id: new mongoose.Types.ObjectId(),
            systemId: 55,
            name: "Already Here",
            locationId,
            locationIds: [locationId],
            tenantId,
        });

        const decision = await memberCreatePhoneDecision("01012345678", { tenantId, locationId });

        expect(decision).toMatchObject({
            status: 409,
            code: "MEMBER_EXISTS_HERE",
            field: "phone",
            member: { systemId: 55, name: "Already Here" },
        });
    });

    it("returns MEMBER_EXISTS_OTHER_LOCATION for same-tenant other-branch member", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        const here = new mongoose.Types.ObjectId();
        const there = new mongoose.Types.ObjectId();
        mockFindOneSelect(Member, {
            _id: new mongoose.Types.ObjectId(),
            systemId: 77,
            name: "Other Branch",
            locationId: there,
            locationIds: [there],
            tenantId,
        });

        const decision = await memberCreatePhoneDecision("01012345678", {
            tenantId,
            locationId: here,
        });

        expect(decision).toMatchObject({
            status: 409,
            code: "MEMBER_EXISTS_OTHER_LOCATION",
            field: "phone",
        });
    });
});

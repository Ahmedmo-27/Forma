import { createRequire } from "module";
import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const User = require("../models/User");
const Member = require("../models/Member");
const Tenant = require("../models/Tenant");
const { createStaffUser } = require("../controllers/userController");

function response() {
    return {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
    };
}

function mockFindOneSelect(Model, value) {
    return vi.spyOn(Model, "findOne").mockReturnValue({
        select: vi.fn().mockResolvedValue(value),
    });
}

function mockFindByIdSelect(Model, value) {
    return vi.spyOn(Model, "findById").mockReturnValue({
        select: vi.fn().mockResolvedValue(value),
    });
}

describe("createStaffUser transfer modal codes (staff only)", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("returns STAFF_EXISTS_OTHER_TENANT for cross-tenant staff phone", async () => {
        const otherTenantId = new mongoose.Types.ObjectId();
        const existingUserId = new mongoose.Types.ObjectId();
        const myTenantId = new mongoose.Types.ObjectId();

        mockFindOneSelect(User, {
            _id: existingUserId,
            name: "Other Staff",
            tenantId: otherTenantId,
            phoneKey: "201012345678",
            mobile_number: "01012345678",
            memberships: [],
        });
        mockFindByIdSelect(Tenant, {
            name: "Other Gym",
            slug: "other-gym",
        });

        const res = response();
        await createStaffUser({
            body: {
                name: "New Hire",
                email: "new@gym.com",
                password: "Password1!",
                role: "Sales",
                mobile_number: "01012345678",
            },
            user: {
                id: String(new mongoose.Types.ObjectId()),
                role: "Owner",
                tenantId: String(myTenantId),
            },
        }, res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            code: "STAFF_EXISTS_OTHER_TENANT",
            field: "phone",
            existing: expect.objectContaining({
                userId: String(existingUserId),
                tenantSlug: "other-gym",
            }),
        }));
    });

    it("returns CONFLICT_DUPLICATE for same-tenant staff phone (no transfer modal)", async () => {
        const tenantId = new mongoose.Types.ObjectId();

        mockFindOneSelect(User, {
            _id: new mongoose.Types.ObjectId(),
            name: "Existing",
            tenantId,
            phoneKey: "201012345678",
            mobile_number: "01012345678",
            memberships: [],
        });

        const res = response();
        await createStaffUser({
            body: {
                name: "Dup",
                email: "dup@gym.com",
                password: "Password1!",
                role: "Sales",
                mobile_number: "01012345678",
            },
            user: {
                id: String(new mongoose.Types.ObjectId()),
                role: "Owner",
                tenantId: String(tenantId),
            },
        }, res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            code: "CONFLICT_DUPLICATE",
            field: "phone",
        }));
    });

    it("does not treat a member-only phone as a staff phone conflict", async () => {
        mockFindOneSelect(User, null);
        const memberSpy = vi.spyOn(Member, "findOne");

        const res = response();
        // Email / create may still fail in this harness — assert only that phone was not rejected.
        await createStaffUser({
            body: {
                name: "Hire",
                email: "hire-unique@gym.com",
                password: "Password1!",
                role: "Coach",
                mobile_number: "01012345678",
            },
            user: {
                id: String(new mongoose.Types.ObjectId()),
                role: "Owner",
                tenantId: String(new mongoose.Types.ObjectId()),
            },
        }, res);

        expect(memberSpy).not.toHaveBeenCalled();
        const jsonArg = res.json.mock.calls[0]?.[0];
        expect(jsonArg?.field).not.toBe("phone");
        expect(jsonArg?.message || "").not.toMatch(/phone number is already in use/i);
    });
});

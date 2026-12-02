import { createRequire } from "module";
import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const User = require("../models/User");
const staffInviteService = require("../services/staffInviteService");
const { resendStaffInvite } = require("../controllers/userController");

function mockRes() {
    return { status: vi.fn().mockReturnThis(), json: vi.fn() };
}

describe("resendStaffInvite (gym)", () => {
    const tenantId = new mongoose.Types.ObjectId();
    const targetId = new mongoose.Types.ObjectId();

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(staffInviteService, "issueAndSendInvite").mockResolvedValue({
            invite: {
                inviteToken: "tok",
                inviteUrl: "/auth/setup-password?token=tok",
                expiresInHours: 72,
            },
            mail: { sent: true, skipped: false, reason: null },
        });
    });

    it("resends invite for Owner targeting Sales", async () => {
        vi.spyOn(User, "findById").mockReturnValue({
            select: vi.fn().mockResolvedValue({
                _id: targetId,
                name: "Rep",
                email: "rep@gym.com",
                role: "Sales",
                tenantId,
            }),
        });

        const res = mockRes();
        await resendStaffInvite({
            params: { id: String(targetId) },
            user: { id: String(new mongoose.Types.ObjectId()), role: "Owner", tenantId: String(tenantId) },
            tenant: { name: "Alpha Gym", slug: "alpha" },
        }, res);

        expect(staffInviteService.issueAndSendInvite).toHaveBeenCalledWith(expect.objectContaining({
            userId: targetId,
            email: "rep@gym.com",
            gymName: "Alpha Gym",
            kind: "staff",
        }));
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            message: "Invite email sent",
            mail: expect.objectContaining({ sent: true }),
            invite: expect.objectContaining({ inviteToken: "tok" }),
        }));
    });

    it("forbids Sales Manager from inviting a Coach", async () => {
        vi.spyOn(User, "findById").mockReturnValue({
            select: vi.fn().mockResolvedValue({
                _id: targetId,
                name: "Coach",
                email: "coach@gym.com",
                role: "Coach",
                tenantId,
            }),
        });

        const res = mockRes();
        await resendStaffInvite({
            params: { id: String(targetId) },
            user: { id: String(new mongoose.Types.ObjectId()), role: "Sales Manager", tenantId: String(tenantId) },
            tenant: { name: "Alpha Gym" },
        }, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(staffInviteService.issueAndSendInvite).not.toHaveBeenCalled();
    });

    it("returns 400 when target has no email", async () => {
        vi.spyOn(User, "findById").mockReturnValue({
            select: vi.fn().mockResolvedValue({
                _id: targetId,
                name: "Rep",
                email: "",
                role: "Sales",
                tenantId,
            }),
        });

        const res = mockRes();
        await resendStaffInvite({
            params: { id: String(targetId) },
            user: { id: String(new mongoose.Types.ObjectId()), role: "Owner", tenantId: String(tenantId) },
            tenant: { name: "Alpha Gym" },
        }, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(staffInviteService.issueAndSendInvite).not.toHaveBeenCalled();
    });
});

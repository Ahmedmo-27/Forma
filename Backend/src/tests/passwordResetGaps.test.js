import { createRequire } from "module";
import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../models/User";
import Tenant from "../models/Tenant";
import PasswordSetupToken from "../models/PasswordSetupToken";
import AuditLog from "../models/AuditLog";
import { resetUserPassword, updateMyProfile } from "../controllers/userController";
import { setupPassword, forgotPassword } from "../controllers/passwordSetupController";
import { protect } from "../middleware/authMiddleware";

const require = createRequire(import.meta.url);
const { clearAuthContextCache } = require("../middleware/authContextCache");
const passwordSetup = require("../services/passwordSetupService");

const SECRET = "test-secret-key-12345";

function jsonRes() {
    return { status: vi.fn().mockReturnThis(), json: vi.fn() };
}

describe("password reset gaps", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        clearAuthContextCache();
        process.env.JWT_SECRET = SECRET;
        vi.spyOn(PasswordSetupToken, "updateMany").mockResolvedValue({});
    });

    describe("session revocation", () => {
        const userId = new mongoose.Types.ObjectId().toString();
        const tenantId = new mongoose.Types.ObjectId().toString();

        function token(version) {
            return jwt.sign(
                { id: userId, role: "Owner", tenantId, tenantSlug: "gym", version },
                SECRET
            );
        }

        function request(version) {
            return {
                headers: { authorization: `Bearer ${token(version)}` },
                originalUrl: "/api/users/me",
                method: "GET",
            };
        }

        function mockAccount({ tokenVersion, role }) {
            vi.spyOn(User, "findById").mockReturnValue({
                select: vi.fn().mockResolvedValue({
                    _id: userId,
                    role,
                    name: "Owner",
                    email: "owner@gym.com",
                    tokenVersion,
                    tenantId,
                }),
            });
            vi.spyOn(Tenant, "findById").mockResolvedValue({ status: "active", slug: "gym", planId: null });
        }

        it("rejects a version 0 token after the password generation is 1, even from a warm cache", async () => {
            mockAccount({ tokenVersion: 1, role: "Owner" });
            const primed = jsonRes();
            await protect(request(1), primed, vi.fn());

            const res = jsonRes();
            const next = vi.fn();
            await protect(request(0), res, next);

            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({ message: expect.stringContaining("Session revoked") })
            );
        });

        it("accepts the current login token from a warm cache and from the database", async () => {
            mockAccount({ tokenVersion: 1, role: "Owner" });
            const first = jsonRes();
            const firstNext = vi.fn();
            await protect(request(1), first, firstNext);
            expect(firstNext).toHaveBeenCalled();

            const cachedRes = jsonRes();
            const cachedNext = vi.fn();
            const cachedReq = request(1);
            await protect(cachedReq, cachedRes, cachedNext);
            expect(cachedNext).toHaveBeenCalled();
            expect(cachedReq.user.role).toBe("Owner");
            expect(User.findById).toHaveBeenCalledTimes(1);

            clearAuthContextCache();
            User.findById.mockReturnValue({
                select: vi.fn().mockResolvedValue({
                    _id: userId,
                    role: "Sales",
                    name: "Rep",
                    email: "rep@gym.com",
                    tokenVersion: 0,
                    tenantId,
                }),
            });

            const dbRes = jsonRes();
            const dbNext = vi.fn();
            const dbReq = request(0);
            await protect(dbReq, dbRes, dbNext);
            expect(dbNext).toHaveBeenCalled();
            expect(dbReq.user.role).toBe("Sales");
            expect(dbReq.user.tokenVersion).toBe(0);
        });
    });

    describe("who can reset a password", () => {
        const gymId = new mongoose.Types.ObjectId();

        function target(role, extra = {}) {
            return {
                _id: new mongoose.Types.ObjectId(),
                name: "Target",
                role,
                tenantId: gymId,
                memberships: [],
                tokenVersion: 0,
                mustChangePassword: false,
                save: vi.fn().mockResolvedValue(true),
                ...extra,
            };
        }

        async function reset(actorRole, person, newPassword = "NewPassword1!", actorId = "actor") {
            vi.spyOn(User, "findById").mockResolvedValue(person);
            vi.spyOn(AuditLog, "create").mockResolvedValue({});
            const res = jsonRes();
            await resetUserPassword({
                params: { id: String(person._id) },
                user: { id: actorId, role: actorRole, tenantId: String(gymId) },
                body: { newPassword },
                headers: {},
            }, res);
            return { res, person };
        }

        it("rejects a receptionist, and a sales manager resetting a coach", async () => {
            const coach = target("Coach");
            const receptionist = await reset("Receptionist", coach);
            expect(receptionist.res.status).toHaveBeenCalledWith(403);
            expect(coach.save).not.toHaveBeenCalled();

            const blocked = await reset("Sales Manager", coach);
            expect(blocked.res.status).toHaveBeenCalledWith(403);
            expect(blocked.res.json).toHaveBeenCalledWith(
                expect.objectContaining({ message: expect.stringContaining("Sales and Receptionist") })
            );
            expect(coach.save).not.toHaveBeenCalled();
        });

        it("lets an owner reset a coach, signs them out, and makes them choose a new password", async () => {
            const coach = target("Coach");
            const { res } = await reset("Owner", coach);

            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({ message: expect.stringContaining("Password reset") })
            );
            expect(coach.tokenVersion).toBe(1);
            expect(coach.mustChangePassword).toBe(true);
            expect(coach.save).toHaveBeenCalled();
            expect(PasswordSetupToken.updateMany).toHaveBeenCalledWith(
                { userId: coach._id, usedAt: null },
                { $set: { usedAt: expect.any(Date) } }
            );
        });

        it("refuses to set the password of someone who also works at another gym", async () => {
            const otherGym = new mongoose.Types.ObjectId();
            const person = target("Sales", {
                memberships: [
                    { tenantId: gymId, role: "Sales", status: "active" },
                    { tenantId: otherGym, role: "Owner", status: "active" },
                ],
            });
            const { res } = await reset("Sales Manager", person);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: "STAFF_MULTI_GYM" }));
            expect(person.save).not.toHaveBeenCalled();
        });

        it("treats a disabled membership at another gym as another gym too", async () => {
            const person = target("Coach", {
                memberships: [
                    { tenantId: gymId, role: "Coach", status: "active" },
                    { tenantId: new mongoose.Types.ObjectId(), role: "Owner", status: "disabled" },
                ],
            });
            const { res } = await reset("Owner", person);
            expect(res.status).toHaveBeenCalledWith(403);
            expect(person.save).not.toHaveBeenCalled();
        });

        it("checks the person's role in this gym, not their top-level role", async () => {
            // Top-level role says Sales, but in this gym they are a General Manager.
            const person = target("Sales", {
                memberships: [{ tenantId: gymId, role: "General Manager", status: "active" }],
            });
            const { res } = await reset("Sales Manager", person);
            expect(res.status).toHaveBeenCalledWith(403);
            expect(person.save).not.toHaveBeenCalled();
        });

        it("returns 404 for someone who does not work at this gym", async () => {
            const person = target("Coach", { tenantId: new mongoose.Types.ObjectId() });
            const { res } = await reset("Owner", person);
            expect(res.status).toHaveBeenCalledWith(404);
            expect(person.save).not.toHaveBeenCalled();
        });

        it("refuses a reset of your own password", async () => {
            const owner = target("Owner");
            const { res } = await reset("Owner", owner, "NewPassword1!", String(owner._id));
            expect(res.status).toHaveBeenCalledWith(403);
            expect(owner.save).not.toHaveBeenCalled();
        });

        it("rejects a password shorter than 8 characters", async () => {
            const find = vi.spyOn(User, "findById");
            const res = jsonRes();
            await resetUserPassword({
                params: { id: new mongoose.Types.ObjectId().toString() },
                user: { id: "actor", role: "Owner", tenantId: String(gymId) },
                body: { newPassword: "short" },
            }, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({ message: expect.stringContaining("8") })
            );
            expect(find).not.toHaveBeenCalled();
        });
    });

    describe("set-password link", () => {
        function record(email) {
            return { _id: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(), email };
        }

        it("refuses a link mailed to an address the account no longer uses", async () => {
            const rec = record("old@gym.com");
            vi.spyOn(passwordSetup, "consumeToken").mockResolvedValue(rec);
            const release = vi.spyOn(passwordSetup, "releaseToken").mockResolvedValue();
            const user = { _id: rec.userId, email: "new@gym.com", tokenVersion: 0, save: vi.fn() };
            vi.spyOn(User, "findById").mockResolvedValue(user);

            const res = jsonRes();
            await setupPassword({ body: { token: "x".repeat(64), password: "NewPassword1!" } }, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(user.save).not.toHaveBeenCalled();
            expect(release).toHaveBeenCalled();
        });

        it("clears the must-change flag once the person sets their own password", async () => {
            const rec = record("rep@gym.com");
            vi.spyOn(passwordSetup, "consumeToken").mockResolvedValue(rec);
            const user = {
                _id: rec.userId, email: "rep@gym.com", tokenVersion: 0, mustChangePassword: true,
                save: vi.fn().mockResolvedValue(true),
            };
            vi.spyOn(User, "findById").mockResolvedValue(user);

            const res = jsonRes();
            await setupPassword({ body: { token: "x".repeat(64), password: "NewPassword1!" } }, res);

            expect(res.status).not.toHaveBeenCalled();
            expect(user.mustChangePassword).toBe(false);
            expect(user.tokenVersion).toBe(1);
        });

        it("forgot-password answers before looking the email up", async () => {
            let lookedUp = false;
            vi.spyOn(User, "find").mockImplementation(async () => {
                lookedUp = true;
                return [];
            });
            const res = jsonRes();
            forgotPassword({ body: { email: "someone@gym.com" } }, res);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: expect.any(String) }));
            expect(lookedUp).toBe(false);
        });

        it("does not put the email address in the link", () => {
            const url = passwordSetup.absoluteUrl("abc", "rep@gym.com");
            expect(url).toContain("token=abc");
            expect(url).not.toContain("rep");
        });
    });

    describe("changing your own password", () => {
        it("rejects a new password shorter than 8 characters before saving", async () => {
            const user = {
                _id: new mongoose.Types.ObjectId(),
                name: "Rep",
                password: "stored",
                tokenVersion: 0,
                save: vi.fn(),
            };
            vi.spyOn(User, "findById").mockResolvedValue(user);
            const res = jsonRes();

            await updateMyProfile({
                user: { id: user._id.toString() },
                body: { currentPassword: "CurrentPassword1", newPassword: "short" },
            }, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(user.save).not.toHaveBeenCalled();
            expect(PasswordSetupToken.updateMany).not.toHaveBeenCalled();
        });
    });
});

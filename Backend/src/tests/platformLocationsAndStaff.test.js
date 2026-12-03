import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import Tenant from "../models/Tenant";
import User from "../models/User";
import Location from "../models/Location";
import Member from "../models/Member";
import TenantUsage from "../models/TenantUsage";
import AuditLog from "../models/AuditLog";
import {
    listTenantLocations,
    createTenantLocation,
    deleteTenantLocation,
} from "../controllers/platformLocationController";
import {
    createTenantStaff,
    resendTenantStaffInvite,
    deleteTenantStaff,
    updateTenantStaff,
    getTenantRoleAccess,
    updateTenantRoleAccess,
    lockTenantStaff,
    unlockTenantStaff,
    suspendTenantStaff,
} from "../controllers/platformStaffAccessController";
const identityUniqueness = require("../utils/identityUniqueness");
const passwordUtils = require("../utils/passwordUtils");
const passwordSetup = require("../services/passwordSetupService");
const mailer = require("../services/mailer");

vi.mock("../middleware/authContextCache", () => ({
    invalidateAuthContext: vi.fn(),
}));

vi.mock("../services/mailer", () => ({
    sendInvite: vi.fn(async () => ({ skipped: false })),
    sendPasswordReset: vi.fn(async () => undefined),
}));

const sequence = require("../utils/sequence");

describe("Platform locations and staff management", () => {
    const adminUser = {
        id: new mongoose.Types.ObjectId().toString(),
        email: "superadmin@forma.app",
        name: "Platform Super Admin",
        role: "super_admin",
    };

    function queryResult(value) {
        const promise = Promise.resolve(value);
        const query = {
            select() { return query; },
            populate() { return query; },
            sort() { return query; },
            lean() { return promise; },
            then: promise.then.bind(promise),
            catch: promise.catch.bind(promise),
            finally: promise.finally.bind(promise),
        };
        return query;
    }

    function mockRes() {
        return { status: vi.fn().mockReturnThis(), json: vi.fn() };
    }

    function tenantDoc(overrides = {}) {
        return {
            _id: new mongoose.Types.ObjectId(),
            name: "Test Gym",
            slug: "test-gym",
            ownerUserId: null,
            planId: {
                features: ["members", "multi_branches"],
                limits: { maxMembers: 500, maxStaff: 5, maxBranches: 2 },
            },
            featureOverrides: {},
            limitOverrides: {},
            billing: {},
            roleAccess: {},
            ...overrides,
        };
    }

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(TenantUsage, "findOneAndUpdate").mockResolvedValue({});
        vi.spyOn(sequence, "nextSequence").mockResolvedValue(2);
        // restoreAllMocks clears vi.mock fns — re-attach mail spies every test.
        vi.spyOn(mailer, "sendInvite").mockResolvedValue({ skipped: false });
        vi.spyOn(mailer, "sendPasswordReset").mockResolvedValue(undefined);
    });

    describe("Platform locations", () => {
        it("lists locations with overQuota false when under limit", async () => {
            const tenant = tenantDoc();
            const loc = {
                _id: new mongoose.Types.ObjectId(),
                name: "Main",
                locationId: "LOC-001",
                branch_location: "",
                createdAt: new Date(),
                updatedAt: new Date(),
            };

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(Location, "find").mockImplementation(() => queryResult([loc]));

            const res = mockRes();
            await listTenantLocations({ params: { id: tenant._id.toString() }, platformUser: adminUser }, res);

            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                overQuota: false,
                quotaWarning: null,
                quota: expect.objectContaining({ current: 1, max: 2, multiBranchesEnabled: true }),
                locations: expect.arrayContaining([
                    expect.objectContaining({ name: "Main", locationId: "LOC-001" }),
                ]),
            }));
        });

        it("creates a branch past maxBranches and returns overQuota warning", async () => {
            const tenant = tenantDoc({
                planId: {
                    features: ["members", "multi_branches"],
                    limits: { maxMembers: 500, maxStaff: 5, maxBranches: 1 },
                },
            });
            const created = {
                _id: new mongoose.Types.ObjectId(),
                name: "Nasr City",
                locationId: "LOC-002",
                branch_location: "https://maps.example/1",
            };

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(Location, "create").mockResolvedValue(created);
            vi.spyOn(Location, "countDocuments").mockResolvedValue(2);
            const audit = vi.spyOn(AuditLog, "create").mockResolvedValue({});

            const res = mockRes();
            await createTenantLocation({
                params: { id: tenant._id.toString() },
                body: { name: "Nasr City", branch_location: "https://maps.example/1" },
                platformUser: adminUser,
            }, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Location created",
                overQuota: true,
                quotaWarning: expect.stringContaining("over its allowed branch quota (2/1)"),
                quota: expect.objectContaining({ current: 2, max: 1 }),
                location: expect.objectContaining({ name: "Nasr City", locationId: "LOC-002" }),
            }));
            expect(audit).toHaveBeenCalledWith(expect.objectContaining({
                action: "platform_location_created",
                meta: expect.objectContaining({ overQuota: true }),
            }));
        });

        it("creates a second branch without multi_branches and still returns overQuota", async () => {
            const tenant = tenantDoc({
                planId: {
                    features: ["members"],
                    limits: { maxMembers: 500, maxStaff: 5, maxBranches: 1 },
                },
            });
            const created = {
                _id: new mongoose.Types.ObjectId(),
                name: "Branch 2",
                locationId: "LOC-002",
                branch_location: "",
            };

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(Location, "create").mockResolvedValue(created);
            vi.spyOn(Location, "countDocuments").mockResolvedValue(2);
            vi.spyOn(AuditLog, "create").mockResolvedValue({});

            const res = mockRes();
            await createTenantLocation({
                params: { id: tenant._id.toString() },
                body: { name: "Branch 2" },
                platformUser: adminUser,
            }, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                overQuota: true,
                quotaWarning: expect.stringMatching(/over its allowed branch quota/),
                quota: expect.objectContaining({ multiBranchesEnabled: false }),
            }));
        });

        it("refuses to delete the last location", async () => {
            const tenant = tenantDoc();
            const locId = new mongoose.Types.ObjectId();
            const location = {
                _id: locId,
                name: "Main",
                locationId: "LOC-001",
            };

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(Location, "findById").mockResolvedValue(location);
            vi.spyOn(Location, "countDocuments").mockResolvedValue(1);

            const res = mockRes();
            await deleteTenantLocation({
                params: { id: tenant._id.toString(), locationId: locId.toString() },
                platformUser: adminUser,
            }, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: "LAST_LOCATION" }));
        });

        it("refuses to delete a location that still has members", async () => {
            const tenant = tenantDoc();
            const locId = new mongoose.Types.ObjectId();
            const location = {
                _id: locId,
                name: "Branch B",
                locationId: "LOC-002",
            };

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(Location, "findById").mockResolvedValue(location);
            vi.spyOn(Location, "countDocuments").mockResolvedValue(2);
            vi.spyOn(Member, "countDocuments").mockResolvedValue(3);

            const res = mockRes();
            await deleteTenantLocation({
                params: { id: tenant._id.toString(), locationId: locId.toString() },
                platformUser: adminUser,
            }, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "LOCATION_HAS_MEMBERS",
                memberCount: 3,
            }));
        });
    });

    describe("Platform staff create / delete / location grants", () => {
        function staffDoc(overrides = {}) {
            return {
                _id: new mongoose.Types.ObjectId(),
                name: "Staff",
                email: "staff@gym.com",
                username: "staffuser",
                mobile_number: "01000000000",
                role: "Sales",
                abilities: {},
                featureAccess: { grants: [], revokes: [] },
                accessOverrides: { add: [], remove: [] },
                allowedLocationIds: [],
                canAccessAllLocations: false,
                markModified: vi.fn(),
                save: vi.fn().mockResolvedValue(true),
                ...overrides,
            };
        }

        it("creates staff with password and returns overStaffQuota when over seats", async () => {
            const tenant = tenantDoc({
                planId: {
                    features: ["members"],
                    limits: { maxMembers: 500, maxStaff: 1, maxBranches: 1 },
                },
            });
            const created = staffDoc({
                name: "New Rep",
                email: "rep@gym.com",
                username: "newrep",
                role: "Sales",
                tenantId: tenant._id,
                canAccessAllLocations: true,
            });

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(identityUniqueness, "assertEmailAvailable").mockResolvedValue("rep@gym.com");
            vi.spyOn(identityUniqueness, "assertPhoneAvailable").mockResolvedValue("201000000001");
            vi.spyOn(passwordUtils, "normalizeEmail").mockReturnValue("rep@gym.com");
            vi.spyOn(passwordUtils, "hashPassword").mockResolvedValue("hashed");
            vi.spyOn(User, "create").mockResolvedValue(created);
            vi.spyOn(User, "findOne").mockImplementation(() => queryResult(null));
            User.collection = {
                countDocuments: vi.fn().mockResolvedValue(2),
            };
            const audit = vi.spyOn(AuditLog, "create").mockResolvedValue({});

            const res = mockRes();
            await createTenantStaff({
                params: { id: tenant._id.toString() },
                body: {
                    name: "New Rep",
                    email: "rep@gym.com",
                    mobile_number: "01000000001",
                    role: "Sales",
                    password: "Password1!",
                    canAccessAllLocations: true,
                },
                platformUser: adminUser,
            }, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Staff created",
                overStaffQuota: true,
                staffQuotaWarning: expect.stringContaining("over its allowed staff quota (2/1)"),
                user: expect.objectContaining({ email: "rep@gym.com", role: "Sales" }),
            }));
            expect(audit).toHaveBeenCalledWith(expect.objectContaining({
                action: "platform_staff_created",
            }));
            expect(mailer.sendInvite).not.toHaveBeenCalled();
        });

        it("creates staff without password, issues invite, and sends email", async () => {
            const tenant = tenantDoc({ name: "Alpha Gym" });
            const created = staffDoc({
                name: "Invitee",
                email: "invitee@gym.com",
                username: "invitee",
                role: "Receptionist",
                tenantId: tenant._id,
                canAccessAllLocations: true,
            });

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(identityUniqueness, "assertEmailAvailable").mockResolvedValue("invitee@gym.com");
            vi.spyOn(identityUniqueness, "assertPhoneAvailable").mockResolvedValue("201000000099");
            vi.spyOn(passwordUtils, "normalizeEmail").mockReturnValue("invitee@gym.com");
            vi.spyOn(passwordUtils, "hashPassword").mockResolvedValue("temp-hash");
            vi.spyOn(User, "create").mockResolvedValue(created);
            vi.spyOn(User, "findOne").mockImplementation(() => queryResult(null));
            User.collection = { countDocuments: vi.fn().mockResolvedValue(1) };
            vi.spyOn(AuditLog, "create").mockResolvedValue({});
            vi.spyOn(passwordSetup, "issueToken").mockResolvedValue({
                token: "raw-invite-token",
                expiresAt: new Date(Date.now() + 72 * 3600 * 1000),
                expiresInHours: 72,
            });
            vi.spyOn(passwordSetup, "relativeUrl").mockReturnValue(
                "/auth/setup-password?token=raw-invite-token&email=invitee%40gym.com"
            );
            vi.spyOn(passwordSetup, "absoluteUrl").mockReturnValue(
                "http://localhost:5173/auth/setup-password?token=raw-invite-token&email=invitee%40gym.com"
            );
            const res = mockRes();
            await createTenantStaff({
                params: { id: tenant._id.toString() },
                body: {
                    name: "Invitee",
                    email: "invitee@gym.com",
                    mobile_number: "01000000099",
                    role: "Receptionist",
                    canAccessAllLocations: true,
                },
                platformUser: adminUser,
            }, res);

            expect(passwordSetup.issueToken).toHaveBeenCalledWith(expect.objectContaining({
                userId: created._id,
                tenantId: tenant._id,
                email: "invitee@gym.com",
                purpose: "invite",
            }));
            expect(mailer.sendInvite).toHaveBeenCalledWith(expect.objectContaining({
                to: "invitee@gym.com",
                name: "Invitee",
                gymName: "Alpha Gym",
                kind: "staff",
            }));
            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Staff created; invite email sent",
                invite: expect.objectContaining({
                    inviteToken: "raw-invite-token",
                    inviteUrl: expect.stringContaining("/auth/setup-password"),
                }),
                mail: expect.objectContaining({ sent: true, skipped: false }),
            }));
        });

        it("returns mail.skipped when Brevo is not configured on invite create", async () => {
            const tenant = tenantDoc({ name: "Beta Gym" });
            const created = staffDoc({
                email: "skip@gym.com",
                role: "Sales",
                tenantId: tenant._id,
                canAccessAllLocations: true,
            });

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(identityUniqueness, "assertEmailAvailable").mockResolvedValue("skip@gym.com");
            vi.spyOn(identityUniqueness, "assertPhoneAvailable").mockResolvedValue("201000000088");
            vi.spyOn(passwordUtils, "normalizeEmail").mockReturnValue("skip@gym.com");
            vi.spyOn(passwordUtils, "hashPassword").mockResolvedValue("temp-hash");
            vi.spyOn(User, "create").mockResolvedValue(created);
            vi.spyOn(User, "findOne").mockImplementation(() => queryResult(null));
            User.collection = { countDocuments: vi.fn().mockResolvedValue(1) };
            vi.spyOn(AuditLog, "create").mockResolvedValue({});
            vi.spyOn(passwordSetup, "issueToken").mockResolvedValue({
                token: "skip-token",
                expiresInHours: 72,
            });
            vi.spyOn(passwordSetup, "relativeUrl").mockReturnValue("/auth/setup-password?token=skip-token");
            vi.spyOn(passwordSetup, "absoluteUrl").mockReturnValue("http://localhost/auth/setup-password?token=skip-token");
            mailer.sendInvite.mockResolvedValue({ skipped: true, reason: "brevo_unconfigured" });

            const res = mockRes();
            await createTenantStaff({
                params: { id: tenant._id.toString() },
                body: {
                    name: "Skip Mail",
                    email: "skip@gym.com",
                    mobile_number: "01000000088",
                    role: "Sales",
                    password: "",
                    canAccessAllLocations: true,
                },
                platformUser: adminUser,
            }, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Staff created; invite issued",
                mail: expect.objectContaining({
                    sent: false,
                    skipped: true,
                    reason: "brevo_unconfigured",
                }),
                invite: expect.objectContaining({ inviteToken: "skip-token" }),
            }));
        });

        it("resends staff invite and reports mail status", async () => {
            const tenant = tenantDoc({ name: "Gamma Gym" });
            const coach = staffDoc({
                name: "Coach",
                email: "coach@gym.com",
                role: "Coach",
                tenantId: tenant._id,
            });

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(User, "findOne").mockImplementation(() => queryResult(coach));
            vi.spyOn(AuditLog, "create").mockResolvedValue({});
            vi.spyOn(passwordSetup, "issueToken").mockResolvedValue({
                token: "resend-token",
                expiresInHours: 72,
            });
            vi.spyOn(passwordSetup, "relativeUrl").mockReturnValue("/auth/setup-password?token=resend-token");
            vi.spyOn(passwordSetup, "absoluteUrl").mockReturnValue("http://localhost/auth/setup-password?token=resend-token");

            const res = mockRes();
            await resendTenantStaffInvite({
                params: { id: tenant._id.toString(), userId: coach._id.toString() },
                platformUser: adminUser,
            }, res);

            expect(mailer.sendInvite).toHaveBeenCalledWith(expect.objectContaining({
                to: "coach@gym.com",
                kind: "staff",
            }));
            expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({
                action: "platform_staff_invite_resent",
            }));
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Invite email sent",
                mail: expect.objectContaining({ sent: true }),
                invite: expect.objectContaining({ inviteToken: "resend-token" }),
            }));
        });

        it("updates staff branch grants", async () => {
            const tenant = tenantDoc();
            const locId = new mongoose.Types.ObjectId();
            const coach = staffDoc({
                name: "Coach",
                role: "Coach",
                tenantId: tenant._id,
                canAccessAllLocations: false,
                allowedLocationIds: [],
            });

            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(User, "findOne").mockImplementation(() => queryResult(coach));
            vi.spyOn(Location, "find").mockImplementation(() => queryResult([{ _id: locId }]));
            const audit = vi.spyOn(AuditLog, "create").mockResolvedValue({});

            const res = mockRes();
            await updateTenantStaff({
                params: { id: tenant._id.toString(), userId: coach._id.toString() },
                body: {
                    canAccessAllLocations: false,
                    allowedLocationIds: [locId.toString()],
                },
                platformUser: adminUser,
            }, res);

            expect(coach.allowedLocationIds.map(String)).toEqual([String(locId)]);
            expect(coach.canAccessAllLocations).toBe(false);
            expect(coach.save).toHaveBeenCalled();
            expect(audit).toHaveBeenCalledWith(expect.objectContaining({
                action: "platform_staff_updated",
                meta: expect.objectContaining({
                    changes: expect.objectContaining({
                        locationAccess: expect.objectContaining({
                            canAccessAllLocations: false,
                        }),
                    }),
                }),
            }));
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Staff updated",
                user: expect.objectContaining({
                    allowedLocationIds: [String(locId)],
                    canAccessAllLocations: false,
                }),
            }));
        });

        it("deletes staff and refuses to delete the primary owner", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            const owner = staffDoc({
                name: "Owner",
                email: "owner@gym.com",
                role: "Owner",
                tenantId,
            });
            const coach = staffDoc({
                name: "Coach",
                email: "coach@gym.com",
                role: "Coach",
                tenantId,
            });

            vi.spyOn(Tenant, "findById").mockImplementation(() => (
                queryResult({
                    _id: tenantId,
                    ownerUserId: owner._id,
                    slug: "test-gym",
                    planId: { features: [], limits: { maxStaff: 10 } },
                    featureOverrides: {},
                    limitOverrides: {},
                    billing: {},
                })
            ));
            vi.spyOn(User, "findOne").mockImplementation((query) => {
                const idPart = query?._id
                    || (Array.isArray(query?.$and) ? query.$and.find((part) => part?._id)?._id : null);
                if (String(idPart) === String(owner._id)) return queryResult(owner);
                if (String(idPart) === String(coach._id)) return queryResult(coach);
                return queryResult(null);
            });
            vi.spyOn(User, "deleteOne").mockResolvedValue({ deletedCount: 1 });
            vi.spyOn(passwordSetup, "revokeUnusedTokens").mockResolvedValue(undefined);
            User.collection = { countDocuments: vi.fn().mockResolvedValue(1) };
            vi.spyOn(AuditLog, "create").mockResolvedValue({});

            const ownerRes = mockRes();
            await deleteTenantStaff({
                params: { id: tenantId.toString(), userId: owner._id.toString() },
                platformUser: adminUser,
            }, ownerRes);
            expect(ownerRes.status).toHaveBeenCalledWith(400);
            expect(ownerRes.json).toHaveBeenCalledWith(expect.objectContaining({
                message: expect.stringContaining("primary owner"),
            }));
            expect(User.deleteOne).not.toHaveBeenCalled();

            const coachRes = mockRes();
            await deleteTenantStaff({
                params: { id: tenantId.toString(), userId: coach._id.toString() },
                platformUser: adminUser,
            }, coachRes);
            expect(User.deleteOne).toHaveBeenCalledWith({ _id: coach._id, tenantId });
            expect(coachRes.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Staff deleted",
            }));
        });

        it("gets and updates live role defaults", async () => {
            const tenant = tenantDoc({
                roleAccess: { Sales: ["members"] },
                roleLocationAccess: {},
                markModified: vi.fn(),
                save: vi.fn().mockResolvedValue(true),
            });
            vi.spyOn(Tenant, "findById").mockImplementation(() => queryResult(tenant));
            vi.spyOn(AuditLog, "create").mockResolvedValue({});

            const getRes = mockRes();
            await getTenantRoleAccess({
                params: { id: tenant._id.toString() },
                platformUser: adminUser,
            }, getRes);
            expect(getRes.json).toHaveBeenCalledWith(expect.objectContaining({
                roleAccess: expect.objectContaining({ Sales: ["members"] }),
                checklistRoles: expect.arrayContaining(["Sales", "Coach"]),
                accessCatalog: expect.any(Array),
            }));

            const putRes = mockRes();
            await updateTenantRoleAccess({
                params: { id: tenant._id.toString(), role: "Sales" },
                body: { areas: ["members", "sales"], locationIds: [] },
                platformUser: adminUser,
            }, putRes);
            expect(putRes.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Role access updated",
                role: "Sales",
                areas: ["members", "sales"],
            }));
            expect(tenant.save).toHaveBeenCalled();
            expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({
                action: "platform_role_access_updated",
            }));
        });

        it("locks and unlocks staff; refuses primary owner", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            const owner = staffDoc({
                name: "Owner",
                email: "owner@gym.com",
                role: "Owner",
                tenantId,
            });
            const coach = staffDoc({
                name: "Coach",
                email: "coach@gym.com",
                role: "Coach",
                tenantId,
                isBlocked: false,
                restrictionType: null,
                tokenVersion: 0,
            });

            vi.spyOn(Tenant, "findById").mockImplementation(() => (
                queryResult({
                    _id: tenantId,
                    ownerUserId: owner._id,
                    slug: "test-gym",
                    planId: { features: [], limits: { maxStaff: 10 } },
                    featureOverrides: {},
                    limitOverrides: {},
                    billing: {},
                    roleAccess: {},
                })
            ));
            vi.spyOn(User, "findOne").mockImplementation((query) => {
                const idPart = query?._id
                    || (Array.isArray(query?.$and) ? query.$and.find((part) => part?._id)?._id : null);
                if (String(idPart) === String(owner._id)) return queryResult(owner);
                if (String(idPart) === String(coach._id)) return queryResult(coach);
                return queryResult(null);
            });
            vi.spyOn(passwordUtils, "bumpTokenVersion").mockImplementation((user) => {
                user.tokenVersion = (user.tokenVersion || 0) + 1;
            });
            vi.spyOn(AuditLog, "create").mockResolvedValue({});

            const ownerRes = mockRes();
            await lockTenantStaff({
                params: { id: tenantId.toString(), userId: owner._id.toString() },
                body: {},
                platformUser: adminUser,
            }, ownerRes);
            expect(ownerRes.status).toHaveBeenCalledWith(400);

            const lockRes = mockRes();
            await lockTenantStaff({
                params: { id: tenantId.toString(), userId: coach._id.toString() },
                body: { reason: "policy" },
                platformUser: adminUser,
            }, lockRes);
            expect(coach.isBlocked).toBe(true);
            expect(coach.restrictionType).toBe("lock");
            expect(lockRes.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Staff account locked",
                user: expect.objectContaining({ isBlocked: true }),
            }));

            const unlockRes = mockRes();
            await unlockTenantStaff({
                params: { id: tenantId.toString(), userId: coach._id.toString() },
                platformUser: adminUser,
            }, unlockRes);
            expect(coach.isBlocked).toBe(false);
            expect(unlockRes.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Staff account unlocked",
            }));
        });

        it("suspends staff with an end date", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            const coach = staffDoc({
                name: "Coach",
                email: "coach@gym.com",
                role: "Coach",
                tenantId,
                isBlocked: false,
                tokenVersion: 0,
            });
            vi.spyOn(Tenant, "findById").mockImplementation(() => (
                queryResult({
                    _id: tenantId,
                    ownerUserId: new mongoose.Types.ObjectId(),
                    slug: "test-gym",
                    planId: { features: [], limits: { maxStaff: 10 } },
                    featureOverrides: {},
                    limitOverrides: {},
                    billing: {},
                    roleAccess: {},
                })
            ));
            vi.spyOn(User, "findOne").mockImplementation(() => queryResult(coach));
            vi.spyOn(passwordUtils, "bumpTokenVersion").mockImplementation((user) => {
                user.tokenVersion = (user.tokenVersion || 0) + 1;
            });
            vi.spyOn(AuditLog, "create").mockResolvedValue({});

            const res = mockRes();
            await suspendTenantStaff({
                params: { id: tenantId.toString(), userId: coach._id.toString() },
                body: { suspendedUntil: "2099-12-31", reason: "leave" },
                platformUser: adminUser,
            }, res);
            expect(coach.restrictionType).toBe("suspend");
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Staff account suspended",
            }));
        });
    });
});

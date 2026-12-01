import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import Plan from "../models/Plan";
import PlanPrice from "../models/PlanPrice";
import TenantType from "../models/TenantType";
import Tenant from "../models/Tenant";
import User from "../models/User";
import PlatformUser from "../models/PlatformUser";
import AuditLog from "../models/AuditLog";
import ManualPayment from "../models/ManualPayment";
import PasswordSetupToken from "../models/PasswordSetupToken";
import mailer from "../services/mailer";
import * as paymentAdapter from "../services/billing/paymentAdapter";
import * as tenantContext from "../context/tenantContext";
import { listPublicPlans, publicSignup } from "../controllers/publicController";

const publicSiteService = require("../services/publicSiteService");

describe("Public plans + signup", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        // Keep real ALS (runAsPlatform / runWithTenant) so tenantPlugin models work.
        // Spy the same CJS export object the controller requires.
        vi.spyOn(publicSiteService, "getPublicSiteSetting").mockResolvedValue({
            published: true,
            message: "",
        });
    });

    function mockRes() {
        return {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(),
        };
    }

    it("lists public tenant types with period prices", async () => {
        const typeId = new mongoose.Types.ObjectId();
        const leanTypes = vi.fn().mockResolvedValue([
            {
                _id: typeId,
                key: "gym",
                name: "Gym",
                description: "Full gym",
                features: ["members"],
                limits: { maxMembers: 500 },
                fairUseCaps: {},
                sortOrder: 1,
                featured: true,
                prices: [
                    { periodMonths: 3, amount: 4000, isActive: true },
                    { periodMonths: 12, amount: 12000, isActive: true },
                ],
            },
        ]);

        vi.spyOn(TenantType, "find").mockReturnValue({
            select: vi.fn().mockReturnValue({
                sort: vi.fn().mockReturnValue({ lean: leanTypes }),
            }),
        });

        const res = mockRes();
        await listPublicPlans({}, res);

        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                currency: "EGP",
                plans: [expect.objectContaining({ key: "gym", name: "Gym" })],
                prices: expect.arrayContaining([
                    expect.objectContaining({
                        planKey: "gym",
                        typeKey: "gym",
                        periodMonths: 3,
                        cycle: "monthly",
                        intervalCount: 3,
                        amount: 4000,
                    }),
                    expect.objectContaining({
                        planKey: "gym",
                        periodMonths: 12,
                        cycle: "yearly",
                        intervalCount: 1,
                        amount: 12000,
                    }),
                ]),
            })
        );
    });

    it("rejects reserved slugs on public signup", async () => {
        const res = mockRes();
        await publicSignup(
            {
                body: {
                    name: "API Gym",
                    slug: "www",
                    ownerName: "Owner",
                    ownerEmail: "owner@example.com",
                    typeKey: "gym",
                    periodMonths: 3,
                },
            },
            res
        );

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({ message: expect.stringContaining("reserved") })
        );
    });

    it("rejects signup with missing required owner email / plan", async () => {
        const res = mockRes();
        await publicSignup(
            {
                body: {
                    name: "Incomplete Gym",
                    slug: "incomplete-gym",
                    ownerName: "Owner",
                    // ownerEmail missing
                    typeKey: "gym",
                    periodMonths: 3,
                },
            },
            res
        );
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json.mock.calls[0][0].token).toBeUndefined();
    });

    it("creates tenant, manual payment, and audit with tenantId", async () => {
        const typeId = new mongoose.Types.ObjectId();
        const tenantId = new mongoose.Types.ObjectId();
        const ownerId = new mongoose.Types.ObjectId();
        const tenantType = {
            _id: typeId,
            key: "gym",
            name: "Gym",
            isActive: true,
            visibility: "public",
            prices: [{ periodMonths: 3, amount: 1500, isActive: true }],
            defaultRoleAccess: {},
            toObject() { return this; },
        };

        vi.spyOn(TenantType, "findOne").mockResolvedValue(tenantType);
        vi.spyOn(Tenant, "findOne").mockResolvedValue(null);
        vi.spyOn(User, "findOne").mockResolvedValue(null);
        vi.spyOn(PlatformUser, "findOne").mockResolvedValue(null);
        vi.spyOn(Tenant, "create").mockResolvedValue({
            _id: tenantId,
            name: "Nile Fitness",
            slug: "nile-fitness",
            status: "trial",
            markModified: vi.fn(),
            save: vi.fn().mockResolvedValue(true),
        });
        vi.spyOn(User, "create").mockResolvedValue({
            _id: ownerId,
            name: "Owner",
            email: "owner@nile.com",
        });
        vi.spyOn(PasswordSetupToken, "updateMany").mockResolvedValue({});
        vi.spyOn(PasswordSetupToken, "create").mockResolvedValue({});
        vi.spyOn(mailer, "sendInvite").mockResolvedValue({ skipped: true });
        const initiatePayment = vi.fn().mockResolvedValue({
            paymentRef: "MANUAL-1",
            paymentMethod: "manual_transfer",
            status: "pending",
            amount: 1500,
            currency: "EGP",
            instructions: {
                bankName: "Test Bank",
                accountName: "Forma",
                iban: "EG00",
                referenceCode: "MANUAL-1",
                notice: "Include ref",
            },
        });
        vi.spyOn(paymentAdapter, "getPaymentAdapter").mockReturnValue({ initiatePayment });
        vi.spyOn(ManualPayment, "create").mockResolvedValue({});
        vi.spyOn(AuditLog, "create").mockResolvedValue({});

        const res = mockRes();
        await publicSignup(
            {
                body: {
                    name: "Nile Fitness",
                    slug: "nile-fitness",
                    ownerName: "Owner",
                    ownerEmail: "owner@nile.com",
                    typeKey: "gym",
                    periodMonths: 3,
                    trialDays: 14,
                },
            },
            res
        );

        expect(res.status).toHaveBeenCalledWith(201);
        expect(ManualPayment.create).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId,
                planKey: "gym",
                cycle: "monthly",
                intervalCount: 3,
                periodMonths: 3,
                amount: 1500,
                status: "pending",
                paymentRef: expect.stringMatching(/^MANUAL-/),
            })
        );
        expect(AuditLog.create).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId,
                meta: expect.objectContaining({ source: "public_signup" }),
            })
        );
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                tenant: expect.objectContaining({ slug: "nile-fitness", typeKey: "gym", periodMonths: 3 }),
                payment: expect.objectContaining({
                    paymentRef: expect.stringMatching(/^MANUAL-/),
                    instructions: expect.objectContaining({
                        referenceCode: expect.any(String),
                    }),
                }),
            })
        );
    }, 15000);

    it("resolves a multi-month price and persists periodMonths on signup", async () => {
        const typeId = new mongoose.Types.ObjectId();
        const tenantId = new mongoose.Types.ObjectId();
        const ownerId = new mongoose.Types.ObjectId();
        const tenantType = {
            _id: typeId,
            key: "academy",
            name: "Academy",
            isActive: true,
            visibility: "public",
            prices: [{ periodMonths: 6, amount: 4000, isActive: true }],
            defaultRoleAccess: {},
            toObject() { return this; },
        };

        vi.spyOn(TenantType, "findOne").mockResolvedValue(tenantType);
        vi.spyOn(Tenant, "findOne").mockResolvedValue(null);
        vi.spyOn(User, "findOne").mockResolvedValue(null);
        vi.spyOn(PlatformUser, "findOne").mockResolvedValue(null);
        vi.spyOn(Tenant, "create").mockResolvedValue({
            _id: tenantId,
            name: "Quarter Gym",
            slug: "quarter-gym",
            status: "trial",
            markModified: vi.fn(),
            save: vi.fn().mockResolvedValue(true),
        });
        vi.spyOn(User, "create").mockResolvedValue({
            _id: ownerId,
            name: "Owner",
            email: "owner@quarter.com",
        });
        vi.spyOn(PasswordSetupToken, "updateMany").mockResolvedValue({});
        vi.spyOn(PasswordSetupToken, "create").mockResolvedValue({});
        vi.spyOn(mailer, "sendInvite").mockResolvedValue({ skipped: true });
        vi.spyOn(paymentAdapter, "getPaymentAdapter").mockReturnValue({
            initiatePayment: vi.fn().mockResolvedValue({
                paymentRef: "MANUAL-Q3",
                paymentMethod: "manual_transfer",
                status: "pending",
                amount: 4000,
                currency: "EGP",
                instructions: { referenceCode: "MANUAL-Q3" },
            }),
        });
        vi.spyOn(ManualPayment, "create").mockResolvedValue({});
        vi.spyOn(AuditLog, "create").mockResolvedValue({});

        const res = mockRes();
        await publicSignup(
            {
                body: {
                    name: "Quarter Gym",
                    slug: "quarter-gym",
                    ownerName: "Owner",
                    ownerEmail: "owner@quarter.com",
                    typeKey: "academy",
                    periodMonths: 6,
                },
            },
            res
        );

        expect(Tenant.create).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantTypeId: typeId,
                billing: expect.objectContaining({
                    cycle: "monthly",
                    intervalCount: 6,
                    periodMonths: 6,
                }),
            })
        );
        expect(ManualPayment.create).toHaveBeenCalledWith(
            expect.objectContaining({
                planKey: "academy",
                cycle: "monthly",
                intervalCount: 6,
                periodMonths: 6,
                amount: 4000,
            })
        );
        expect(res.status).toHaveBeenCalledWith(201);
        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                payment: expect.objectContaining({
                    periodMonths: 6,
                    cycle: "monthly",
                    intervalCount: 6,
                    amount: 4000,
                }),
            })
        );
    }, 15000);
});

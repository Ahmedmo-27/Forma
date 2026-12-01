import { createRequire } from "module";
import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const {
    isEffectivelyShared,
    assertSharedFeatureOrThrow,
    assertTransferAllowedForSubscription,
    tenantHasSharedPackages,
    applyGroupPoolToMember,
} = require("../utils/sharedPackageUtils");
const { buildPackageSnapshot } = require("../utils/packageSnapshot");
const { FEATURE_KEYS } = require("../config/featureRegistry");

describe("shared packages feature registry", () => {
    it("registers shared_packages feature key", () => {
        expect(FEATURE_KEYS).toContain("shared_packages");
    });
});

describe("shared package helpers", () => {
    it("treats catalog isShared or shareAsShared as effectively shared", () => {
        expect(isEffectivelyShared({ catalogPackage: { isShared: true } })).toBe(true);
        expect(isEffectivelyShared({ catalogPackage: { isShared: false }, shareAsShared: true })).toBe(true);
        expect(isEffectivelyShared({ catalogPackage: { isShared: false }, shareAsShared: false })).toBe(false);
        expect(isEffectivelyShared({ snapshot: { isShared: true } })).toBe(true);
    });

    it("gates shared feature from tenant effective features", () => {
        expect(tenantHasSharedPackages(
            { featureOverrides: { add: ["shared_packages"], remove: [] } },
            { features: ["members", "packages"] }
        )).toBe(true);
        expect(tenantHasSharedPackages(
            { featureOverrides: { add: [], remove: [] } },
            { features: ["members", "packages"] }
        )).toBe(false);
    });

    it("throws when shared is requested without the feature", () => {
        expect(() => assertSharedFeatureOrThrow(
            { featureOverrides: { add: [], remove: [] } },
            { features: ["packages"] },
            true
        )).toThrow(/not enabled/i);

        expect(() => assertSharedFeatureOrThrow(
            { featureOverrides: { add: ["shared_packages"], remove: [] } },
            { features: ["packages"] },
            true
        )).not.toThrow();
    });

    it("blocks transfer of shared subscriptions", () => {
        expect(() => assertTransferAllowedForSubscription({
            sharedGroupId: new mongoose.Types.ObjectId(),
        })).toThrow(/cannot be transferred/i);

        expect(() => assertTransferAllowedForSubscription({ sharedGroupId: null })).not.toThrow();
    });

    it("applies pooled counters onto the matching holder subscription", () => {
        const memberId = new mongoose.Types.ObjectId();
        const groupId = new mongoose.Types.ObjectId();
        const member = {
            _id: memberId,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptions: [{
                subscriptionId: 501,
                sharedGroupId: groupId,
                sessionsUsed: 0,
                classCreditsUsed: 0,
                subscriptionStatus: "active",
            }],
            markModified: vi.fn(),
        };
        const group = {
            sessionsUsed: 3,
            classCreditsUsed: 1,
            freezeDaysUsed: 2,
            invitationsUsed: 1,
            subscriptionStatus: "active",
            holders: [{ member: memberId, shareRole: "primary", subscriptionId: 501 }],
        };
        applyGroupPoolToMember(member, group);
        expect(member.freezeDaysUsed).toBe(2);
        expect(member.invitationsUsed).toBe(1);
        expect(member.subscriptions[0].sessionsUsed).toBe(3);
        expect(member.subscriptions[0].classCreditsUsed).toBe(1);
    });
});

describe("package snapshot isShared", () => {
    it("freezes isShared onto the snapshot", () => {
        const snap = buildPackageSnapshot({
            name: "Duo",
            activityType: "gym",
            duration: "1 month",
            accessType: "sessions",
            sessionLimit: 20,
            price: 1000,
            isShared: true,
            freezeLimitDays: 5,
            invitationLimit: 2,
        });
        expect(snap.isShared).toBe(true);
        expect(snap.sessionLimit).toBe(20);
    });
});

describe("assignPackageSchema share partner", () => {
    const { assignPackageSchema, createPackageSchema } = require("../validation/schemas");

    it("accepts share partner on assign payload", () => {
        const result = assignPackageSchema.safeParse({
            packageId: String(new mongoose.Types.ObjectId()),
            name: "Duo",
            duration: "1 month",
            pricePaid: 500,
            paymentPlan: { mode: "full", method: "cash" },
            shareAsShared: true,
            sharePartner: { mode: "existing", systemId: "S120" },
        });
        expect(result.success).toBe(true);
    });

    it("rejects existing share partner without system ID", () => {
        const result = assignPackageSchema.safeParse({
            packageId: String(new mongoose.Types.ObjectId()),
            name: "Duo",
            duration: "1 month",
            pricePaid: 500,
            paymentPlan: { mode: "full", method: "cash" },
            sharePartner: { mode: "existing" },
        });
        expect(result.success).toBe(false);
    });

    it("accepts isShared on create package schema", () => {
        const result = createPackageSchema.safeParse({
            name: "Family",
            activityType: "gym",
            duration: "3 months",
            price: 2000,
            isShared: true,
        });
        expect(result.success).toBe(true);
        expect(result.data.isShared).toBe(true);
    });
});

describe("academy seed includes shared_packages", () => {
    it("lists shared_packages in academy defaults", () => {
        // Import the seed module's feature list by evaluating the filtered array pattern
        const path = require("path");
        const fs = require("fs");
        const seedPath = path.resolve(__dirname, "../scripts/seedTenantTypes.js");
        const source = fs.readFileSync(seedPath, "utf8");
        expect(source).toMatch(/ACADEMY_FEATURES[\s\S]*"shared_packages"/);
        expect(source).toMatch(/"shared_packages"/);
    });
});

describe("transferPackage blocks shared", () => {
    const { transferPackage } = require("../controllers/memberController");
    const Member = require("../models/Member");
    const AuditLog = require("../models/AuditLog");

    function response() {
        return {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(),
        };
    }

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(AuditLog, "create").mockResolvedValue({});
    });

    it("rejects transferring a shared subscription", async () => {
        const donorId = new mongoose.Types.ObjectId();
        const groupId = new mongoose.Types.ObjectId();
        const start = new Date();
        start.setUTCMonth(start.getUTCMonth() - 1);
        const end = new Date();
        end.setUTCMonth(end.getUTCMonth() + 6);
        const donor = {
            _id: donorId,
            name: "Donor",
            systemId: 100,
            status: "active",
            isMember: true,
            isBlocked: false,
            subscriptions: [{
                startDate: start,
                endDate: end,
                pricePaid: 3000,
                packageSnapshot: { name: "Duo", accessType: "unlimited", isShared: true },
                sharedGroupId: groupId,
                shareRole: "primary",
                subscriptionStatus: "active",
            }],
            save: vi.fn(),
        };

        vi.spyOn(Member, "findById").mockResolvedValue(donor);

        const res = response();
        await transferPackage({
            params: { memberId: String(donorId) },
            body: { transferFee: 0, recipientSystemId: "S200" },
            user: { id: new mongoose.Types.ObjectId(), role: "Owner", tenantId: "tenant" },
            tenant: { settings: { locale: { currency: "EGP" } } },
        }, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            code: "SHARED_PACKAGE_TRANSFER_BLOCKED",
        }));
        expect(donor.save).not.toHaveBeenCalled();
    });
});

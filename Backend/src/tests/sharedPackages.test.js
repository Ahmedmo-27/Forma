import { createRequire } from "module";
import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const {
    isEffectivelyShared,
    resolveSharedMemberCount,
    normalizeSharePartnersPayload,
    resolveSharePartners,
    splitSharedUnlimitedEndDate,
    resolveSharedSaleEndDate,
    assertSharedFeatureOrThrow,
    assertTransferAllowedForSubscription,
    tenantHasSharedPackages,
    applyGroupPoolToMember,
    burnSharedSessionCredit,
    closeSharedGroupWithPartner,
} = require("../utils/sharedPackageUtils");
const { buildPackageSnapshot } = require("../utils/packageSnapshot");
const { FEATURE_KEYS } = require("../config/featureRegistry");
const SharedPackageGroup = require("../models/SharedPackageGroup");
const Member = require("../models/Member");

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
                sessionCreditsUsed: 0,
                subscriptionStatus: "active",
            }],
            markModified: vi.fn(),
        };
        const group = {
            sessionsUsed: 3,
            sessionCreditsUsed: 1,
            freezeDaysUsed: 2,
            invitationsUsed: 1,
            subscriptionStatus: "active",
            holders: [{ member: memberId, shareRole: "primary", subscriptionId: 501 }],
        };
        applyGroupPoolToMember(member, group);
        expect(member.freezeDaysUsed).toBe(2);
        expect(member.invitationsUsed).toBe(1);
        expect(member.subscriptions[0].sessionsUsed).toBe(3);
        expect(member.subscriptions[0].sessionCreditsUsed).toBe(1);
    });
});

describe("package snapshot isShared", () => {
    it("freezes isShared and sharedMemberCount onto the snapshot", () => {
        const snap = buildPackageSnapshot({
            name: "Duo",
            activityType: "gym",
            duration: "1 month",
            accessType: "sessions",
            sessionLimit: 20,
            price: 1000,
            isShared: true,
            sharedMemberCount: 4,
            freezeLimitDays: 5,
            invitationLimit: 2,
        });
        expect(snap.isShared).toBe(true);
        expect(snap.sharedMemberCount).toBe(4);
        expect(snap.sessionLimit).toBe(20);
    });
});

describe("shared unlimited duration split", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;

    it("splits a 30-day window across 3 members to ~10 days", () => {
        const start = new Date("2026-01-01T00:00:00.000Z");
        const fullEnd = new Date(start.getTime() + 30 * DAY_MS);
        const split = splitSharedUnlimitedEndDate(start, fullEnd, 3);
        expect(split.getTime()).toBe(start.getTime() + 10 * DAY_MS);
    });

    it("floors to at least one day", () => {
        const start = new Date("2026-01-01T00:00:00.000Z");
        const fullEnd = new Date(start.getTime() + 2 * DAY_MS);
        const split = splitSharedUnlimitedEndDate(start, fullEnd, 10);
        expect(split.getTime()).toBe(start.getTime() + DAY_MS);
    });

    it("applies split only for unlimited shared sales", () => {
        const start = new Date("2026-01-01T00:00:00.000Z");
        const fullEnd = new Date(start.getTime() + 30 * DAY_MS);

        const unlimitedShared = resolveSharedSaleEndDate({
            startDate: start,
            fullEndDate: fullEnd,
            wantsShared: true,
            accessType: "unlimited",
            sharedMemberCount: 3,
        });
        expect(unlimitedShared.getTime()).toBe(start.getTime() + 10 * DAY_MS);

        const sessionsShared = resolveSharedSaleEndDate({
            startDate: start,
            fullEndDate: fullEnd,
            wantsShared: true,
            accessType: "sessions",
            sharedMemberCount: 3,
        });
        expect(sessionsShared.getTime()).toBe(fullEnd.getTime());

        const notShared = resolveSharedSaleEndDate({
            startDate: start,
            fullEndDate: fullEnd,
            wantsShared: false,
            accessType: "unlimited",
            sharedMemberCount: 3,
        });
        expect(notShared.getTime()).toBe(fullEnd.getTime());
    });
});

describe("shared member count helpers", () => {
    it("uses catalog sharedMemberCount when package is shared", () => {
        expect(resolveSharedMemberCount({
            catalogPackage: { isShared: true, sharedMemberCount: 5 },
        })).toBe(5);
    });

    it("defaults forced shareAsShared on non-shared catalog to 2", () => {
        expect(resolveSharedMemberCount({
            catalogPackage: { isShared: false, sharedMemberCount: 8 },
        })).toBe(2);
    });

    it("prefers snapshot sharedMemberCount when present", () => {
        expect(resolveSharedMemberCount({
            catalogPackage: { isShared: true, sharedMemberCount: 3 },
            snapshot: { isShared: true, sharedMemberCount: 4 },
        })).toBe(4);
    });

    it("normalizes legacy sharePartner into sharePartners array", () => {
        expect(normalizeSharePartnersPayload({
            sharePartner: { mode: "existing", systemId: "S1" },
        })).toEqual([{ mode: "existing", systemId: "S1" }]);
        expect(normalizeSharePartnersPayload({
            sharePartners: [
                { mode: "existing", systemId: "S1" },
                { mode: "new", name: "A", phone: "1" },
            ],
        })).toHaveLength(2);
    });

    it("rejects wrong partner count and duplicate system IDs", async () => {
        const primary = { _id: new mongoose.Types.ObjectId() };
        await expect(resolveSharePartners(
            [{ mode: "existing", systemId: "S1" }],
            { primaryMember: primary, sharedMemberCount: 3, helpers: {} }
        )).rejects.toThrow(/exactly 2 share partners/i);

        const partnerA = { _id: new mongoose.Types.ObjectId(), isBlocked: false };
        await expect(resolveSharePartners(
            [
                { mode: "existing", systemId: "S10" },
                { mode: "existing", systemId: "S10" },
            ],
            {
                primaryMember: primary,
                sharedMemberCount: 3,
                helpers: {
                    findMemberByIdentifier: vi.fn().mockResolvedValue(partnerA),
                },
            }
        )).rejects.toThrow(/different person/i);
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

    it("accepts sharePartners array on assign payload", () => {
        const result = assignPackageSchema.safeParse({
            packageId: String(new mongoose.Types.ObjectId()),
            name: "Family",
            duration: "1 month",
            pricePaid: 500,
            paymentPlan: { mode: "full", method: "cash" },
            shareAsShared: true,
            sharePartners: [
                { mode: "existing", systemId: "S120" },
                { mode: "new", name: "Partner Two", phone: "01000000002" },
            ],
        });
        expect(result.success).toBe(true);
        expect(result.data.sharePartners).toHaveLength(2);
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

    it("accepts isShared and sharedMemberCount on create package schema", () => {
        const result = createPackageSchema.safeParse({
            name: "Family",
            activityType: "gym",
            duration: "3 months",
            price: 2000,
            isShared: true,
            sharedMemberCount: 4,
        });
        expect(result.success).toBe(true);
        expect(result.data.isShared).toBe(true);
        expect(result.data.sharedMemberCount).toBe(4);
    });

    it("rejects sharedMemberCount below 2", () => {
        const result = createPackageSchema.safeParse({
            name: "Family",
            activityType: "gym",
            duration: "3 months",
            price: 2000,
            isShared: true,
            sharedMemberCount: 1,
        });
        expect(result.success).toBe(false);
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

describe("burnSharedSessionCredit", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("does not handle non-shared subscriptions", async () => {
        const result = await burnSharedSessionCredit(
            { _id: new mongoose.Types.ObjectId() },
            {
                packageSnapshot: {
                    includesOpenGym: false,
                    opensCategoryIds: [String(new mongoose.Types.ObjectId())],
                    sessionCredits: 8,
                },
                sessionCreditsUsed: 0,
            }
        );
        expect(result).toEqual({ handled: false });
    });

    it("pools session credits on the shared group and syncs both holders", async () => {
        const memberId = new mongoose.Types.ObjectId();
        const partnerId = new mongoose.Types.ObjectId();
        const groupId = new mongoose.Types.ObjectId();
        const categoryId = new mongoose.Types.ObjectId();
        const snapshot = {
            name: "Shared Studio",
            includesOpenGym: false,
            opensCategoryIds: [String(categoryId)],
            sessionCredits: 8,
        };
        const member = {
            _id: memberId,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptions: [{
                subscriptionId: 10,
                sharedGroupId: groupId,
                sessionCreditsUsed: 0,
                packageSnapshot: snapshot,
                subscriptionStatus: "active",
            }],
            markModified: vi.fn(),
        };
        const partner = {
            _id: partnerId,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptions: [{
                subscriptionId: 11,
                sharedGroupId: groupId,
                sessionCreditsUsed: 0,
                packageSnapshot: snapshot,
                subscriptionStatus: "active",
            }],
            markModified: vi.fn(),
            save: vi.fn().mockResolvedValue(true),
        };
        const updatedGroup = {
            _id: groupId,
            sessionCreditsUsed: 1,
            sessionsUsed: 0,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptionStatus: "active",
            sharedMemberCount: 2,
            holders: [
                { member: memberId, shareRole: "primary", subscriptionId: 10 },
                { member: partnerId, shareRole: "secondary", subscriptionId: 11 },
            ],
            save: vi.fn().mockResolvedValue(true),
        };

        vi.spyOn(SharedPackageGroup, "findOneAndUpdate").mockResolvedValue(updatedGroup);
        vi.spyOn(Member, "findById").mockResolvedValue(partner);

        const result = await burnSharedSessionCredit(member, member.subscriptions[0]);

        expect(result.handled).toBe(true);
        expect(result.ok).toBe(true);
        expect(result.completed).toBe(false);
        expect(SharedPackageGroup.findOneAndUpdate).toHaveBeenCalledWith(
            expect.objectContaining({
                _id: groupId,
                sessionCreditsUsed: { $lt: 8 },
            }),
            { $inc: { sessionCreditsUsed: 1 } },
            { new: true }
        );
        expect(member.subscriptions[0].sessionCreditsUsed).toBe(1);
        expect(partner.subscriptions[0].sessionCreditsUsed).toBe(1);
        expect(partner.save).toHaveBeenCalled();
    });

    it("syncs pooled session credits across three holders", async () => {
        const memberId = new mongoose.Types.ObjectId();
        const partnerAId = new mongoose.Types.ObjectId();
        const partnerBId = new mongoose.Types.ObjectId();
        const groupId = new mongoose.Types.ObjectId();
        const snapshot = {
            name: "Family Studio",
            includesOpenGym: false,
            opensCategoryIds: [String(new mongoose.Types.ObjectId())],
            sessionCredits: 10,
            sharedMemberCount: 3,
        };
        const member = {
            _id: memberId,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptions: [{
                subscriptionId: 20,
                sharedGroupId: groupId,
                sessionCreditsUsed: 0,
                packageSnapshot: snapshot,
                subscriptionStatus: "active",
            }],
            markModified: vi.fn(),
        };
        const partnerA = {
            _id: partnerAId,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptions: [{
                subscriptionId: 21,
                sharedGroupId: groupId,
                sessionCreditsUsed: 0,
                packageSnapshot: snapshot,
                subscriptionStatus: "active",
            }],
            markModified: vi.fn(),
            save: vi.fn().mockResolvedValue(true),
        };
        const partnerB = {
            _id: partnerBId,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptions: [{
                subscriptionId: 22,
                sharedGroupId: groupId,
                sessionCreditsUsed: 0,
                packageSnapshot: snapshot,
                subscriptionStatus: "active",
            }],
            markModified: vi.fn(),
            save: vi.fn().mockResolvedValue(true),
        };
        const updatedGroup = {
            _id: groupId,
            sessionCreditsUsed: 1,
            sessionsUsed: 0,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptionStatus: "active",
            sharedMemberCount: 3,
            holders: [
                { member: memberId, shareRole: "primary", subscriptionId: 20 },
                { member: partnerAId, shareRole: "secondary", subscriptionId: 21 },
                { member: partnerBId, shareRole: "secondary", subscriptionId: 22 },
            ],
            save: vi.fn().mockResolvedValue(true),
        };

        vi.spyOn(SharedPackageGroup, "findOneAndUpdate").mockResolvedValue(updatedGroup);
        vi.spyOn(Member, "findById")
            .mockResolvedValueOnce(partnerA)
            .mockResolvedValueOnce(partnerB);

        const result = await burnSharedSessionCredit(member, member.subscriptions[0]);

        expect(result.ok).toBe(true);
        expect(member.subscriptions[0].sessionCreditsUsed).toBe(1);
        expect(partnerA.subscriptions[0].sessionCreditsUsed).toBe(1);
        expect(partnerB.subscriptions[0].sessionCreditsUsed).toBe(1);
        expect(partnerA.save).toHaveBeenCalled();
        expect(partnerB.save).toHaveBeenCalled();
    });

    it("rejects when the shared session-credit pool is exhausted", async () => {
        const groupId = new mongoose.Types.ObjectId();
        const member = {
            _id: new mongoose.Types.ObjectId(),
            subscriptions: [{
                subscriptionId: 10,
                sharedGroupId: groupId,
                sessionCreditsUsed: 8,
                packageSnapshot: {
                    includesOpenGym: false,
                    opensCategoryIds: [String(new mongoose.Types.ObjectId())],
                    sessionCredits: 8,
                },
            }],
        };

        vi.spyOn(SharedPackageGroup, "findOneAndUpdate").mockResolvedValue(null);

        const result = await burnSharedSessionCredit(member, member.subscriptions[0]);

        expect(result).toEqual({
            handled: true,
            ok: false,
            message: "Cannot check in — this shared package has no session credits left",
        });
    });

    it("completes the shared group when session credits are exhausted and open gym is off", async () => {
        const memberId = new mongoose.Types.ObjectId();
        const partnerId = new mongoose.Types.ObjectId();
        const groupId = new mongoose.Types.ObjectId();
        const snapshot = {
            name: "Shared Studio",
            includesOpenGym: false,
            opensCategoryIds: [String(new mongoose.Types.ObjectId())],
            sessionCredits: 2,
        };
        const member = {
            _id: memberId,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptions: [{
                subscriptionId: 10,
                sharedGroupId: groupId,
                sessionCreditsUsed: 1,
                packageSnapshot: snapshot,
                subscriptionStatus: "active",
            }],
            markModified: vi.fn(),
        };
        const updatedGroup = {
            _id: groupId,
            sessionCreditsUsed: 2,
            sessionsUsed: 0,
            freezeDaysUsed: 0,
            invitationsUsed: 0,
            subscriptionStatus: "active",
            holders: [
                { member: memberId, shareRole: "primary", subscriptionId: 10 },
                { member: partnerId, shareRole: "secondary", subscriptionId: 11 },
            ],
            save: vi.fn().mockResolvedValue(true),
        };

        vi.spyOn(SharedPackageGroup, "findOneAndUpdate").mockResolvedValue(updatedGroup);
        vi.spyOn(Member, "findById").mockResolvedValue(null);

        const result = await burnSharedSessionCredit(member, member.subscriptions[0]);

        expect(result.ok).toBe(true);
        expect(result.completed).toBe(true);
        expect(updatedGroup.subscriptionStatus).toBe("completed");
        expect(updatedGroup.save).toHaveBeenCalled();
        expect(member.subscriptions[0].subscriptionStatus).toBe("completed");
    });
});

describe("closeSharedGroupWithPartner settles all holders", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("reverts every secondary (+ keeps skip) to guest when the shared sub was their only package", async () => {
        const primaryId = new mongoose.Types.ObjectId();
        const secondaryAId = new mongoose.Types.ObjectId();
        const secondaryBId = new mongoose.Types.ObjectId();
        const groupId = new mongoose.Types.ObjectId();
        const now = new Date();
        const actorId = new mongoose.Types.ObjectId();

        const makeHolder = (id, subscriptionId, role) => ({
            _id: id,
            status: "active",
            isMember: true,
            PT_sessions: 2,
            subscriptions: [{
                subscriptionId,
                sharedGroupId: groupId,
                shareRole: role,
                subscriptionStatus: "active",
                startDate: new Date(now.getTime() - 86400000),
                endDate: new Date(now.getTime() + 86400000 * 30),
                packageSnapshot: { name: "Duo+", free_pt_sessions: 2, isShared: true, sharedMemberCount: 3 },
            }],
            userlog: [],
            freeze: [],
            markModified: vi.fn(),
            save: vi.fn().mockResolvedValue(true),
        });

        const secondaryA = makeHolder(secondaryAId, 201, "secondary");
        const secondaryB = makeHolder(secondaryBId, 202, "secondary");
        const group = {
            _id: groupId,
            subscriptionStatus: "active",
            holders: [
                { member: primaryId, shareRole: "primary", subscriptionId: 200 },
                { member: secondaryAId, shareRole: "secondary", subscriptionId: 201 },
                { member: secondaryBId, shareRole: "secondary", subscriptionId: 202 },
            ],
            save: vi.fn().mockResolvedValue(true),
        };

        vi.spyOn(SharedPackageGroup, "findById").mockResolvedValue(group);
        vi.spyOn(Member, "findById").mockImplementation(async (id) => {
            if (String(id) === String(secondaryAId)) return secondaryA;
            if (String(id) === String(secondaryBId)) return secondaryB;
            return null;
        });

        const result = await closeSharedGroupWithPartner(
            { sharedGroupId: groupId, subscriptionId: 200 },
            {
                actorId,
                now,
                cancelReason: "refunded",
                skipMemberId: primaryId,
                markRefunded: true,
                clawbackFreePt: true,
            }
        );

        expect(result.handled).toBe(true);
        expect(group.subscriptionStatus).toBe("cancelled");
        expect(group.save).toHaveBeenCalled();

        for (const partner of [secondaryA, secondaryB]) {
            expect(partner.status).toBe("guest");
            expect(partner.isMember).toBe(false);
            expect(partner.subscriptions[0].cancelled).toBe(true);
            expect(partner.subscriptions[0].refunded).toBe(true);
            expect(partner.subscriptions[0].subscriptionStatus).toBe("cancelled");
            expect(partner.PT_sessions).toBe(0);
            expect(partner.save).toHaveBeenCalled();
        }
    });

    it("sets expired (not guest) when a secondary still has prior subscriptions", async () => {
        const primaryId = new mongoose.Types.ObjectId();
        const secondaryId = new mongoose.Types.ObjectId();
        const groupId = new mongoose.Types.ObjectId();
        const now = new Date();
        const pastEnd = new Date(now.getTime() - 86400000);

        const secondary = {
            _id: secondaryId,
            status: "active",
            isMember: true,
            PT_sessions: 0,
            subscriptions: [
                {
                    subscriptionId: 1,
                    subscriptionStatus: "expired",
                    startDate: new Date(pastEnd.getTime() - 86400000 * 30),
                    endDate: pastEnd,
                    packageSnapshot: { name: "Old" },
                },
                {
                    subscriptionId: 302,
                    sharedGroupId: groupId,
                    shareRole: "secondary",
                    subscriptionStatus: "active",
                    startDate: new Date(now.getTime() - 86400000),
                    endDate: new Date(now.getTime() + 86400000 * 30),
                    packageSnapshot: { name: "Shared", free_pt_sessions: 0, isShared: true },
                },
            ],
            userlog: [],
            freeze: [],
            markModified: vi.fn(),
            save: vi.fn().mockResolvedValue(true),
        };
        const group = {
            _id: groupId,
            subscriptionStatus: "active",
            holders: [
                { member: primaryId, shareRole: "primary", subscriptionId: 301 },
                { member: secondaryId, shareRole: "secondary", subscriptionId: 302 },
            ],
            save: vi.fn().mockResolvedValue(true),
        };

        vi.spyOn(SharedPackageGroup, "findById").mockResolvedValue(group);
        vi.spyOn(Member, "findById").mockResolvedValue(secondary);

        await closeSharedGroupWithPartner(
            { sharedGroupId: groupId },
            { actorId: new mongoose.Types.ObjectId(), now, skipMemberId: primaryId }
        );

        expect(secondary.status).toBe("expired");
        expect(secondary.isMember).toBe(true);
        expect(secondary.subscriptions[1].cancelled).toBe(true);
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

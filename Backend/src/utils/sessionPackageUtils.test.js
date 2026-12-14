import { describe, expect, test, vi } from "vitest";
import {
    normalizeSessionInclusions,
    includesOpenGym,
    burnSessionCredit,
    sessionCreditsLeft,
    packageOpensSession,
    hasSessionPool,
    opensAllSessions,
    sessionCreditLimit,
    expandSessionPackageOptions,
    UNLIMITED_SESSION_CREDITS,
    hasSessionCreditQuota,
    sessionCreditsLeftFor,
    allocationUsed,
    refundAllocationUse,
    sessionSplitView,
} from "./sessionPackageUtils";

describe("sessionPackageUtils", () => {
    test("normalize requires open gym or sessions or categories", () => {
        expect(normalizeSessionInclusions({ includesOpenGym: false, opensSessionIds: [] }).error).toBeTruthy();
        expect(normalizeSessionInclusions({ includesOpenGym: true, opensSessionIds: [] })).toEqual({
            includesOpenGym: true,
            opensAllSessions: false,
            opensSessionIds: [],
            opensCategoryIds: [],
            sessionCredits: 0,
            sessionAllocations: [],
        });
        expect(normalizeSessionInclusions({
            includesOpenGym: false,
            opensSessionIds: ["abc"],
            sessionCredits: 8,
        })).toEqual({
            includesOpenGym: false,
            opensAllSessions: false,
            opensSessionIds: ["abc"],
            opensCategoryIds: [],
            sessionCredits: 8,
            sessionAllocations: [],
        });
        expect(normalizeSessionInclusions({
            includesOpenGym: false,
            opensCategoryIds: ["cat1"],
            sessionCredits: 10,
        })).toEqual({
            includesOpenGym: false,
            opensAllSessions: false,
            opensSessionIds: [],
            opensCategoryIds: ["cat1"],
            sessionCredits: 10,
            sessionAllocations: [],
        });
    });

    test("all-access packages open gym and every session with unlimited credits", () => {
        const normalized = normalizeSessionInclusions({ opensAllSessions: true });
        expect(normalized).toEqual({
            includesOpenGym: true,
            opensAllSessions: true,
            opensSessionIds: [],
            opensCategoryIds: [],
            sessionCredits: UNLIMITED_SESSION_CREDITS,
            sessionAllocations: [],
        });
        const sub = { packageSnapshot: normalized };
        expect(opensAllSessions(sub)).toBe(true);
        expect(includesOpenGym(sub)).toBe(true);
        expect(hasSessionPool(sub)).toBe(true);
        expect(packageOpensSession(sub, "any-session-id", "studio")).toBe(true);
        expect(sessionCreditLimit(sub)).toBe(UNLIMITED_SESSION_CREDITS);
        expect(burnSessionCredit(sub).ok).toBe(true);
        expect(sub.sessionCreditsUsed || 0).toBe(0);
    });

    test("legacy packages include open gym", () => {
        expect(includesOpenGym({})).toBe(true);
        expect(includesOpenGym({ includesOpenGym: false })).toBe(false);
    });

    test("category packages open matching sessions only", () => {
        const sub = {
            packageSnapshot: {
                opensSessionIds: [],
                opensCategoryIds: ["studio"],
                sessionCredits: 5,
            },
        };
        expect(hasSessionPool(sub)).toBe(true);
        expect(packageOpensSession(sub, "c1", "studio")).toBe(true);
        expect(packageOpensSession(sub, "c2", "cycling")).toBe(false);
        expect(packageOpensSession(sub, "c3", null)).toBe(false);
    });

    test("burning session credits keeps hybrid packages active", () => {
        const sub = {
            packageSnapshot: {
                includesOpenGym: true,
                opensSessionIds: ["c1"],
                sessionCredits: 2,
            },
            sessionCreditsUsed: 1,
            subscriptionStatus: "active",
        };
        const result = burnSessionCredit(sub);
        expect(result.ok).toBe(true);
        expect(result.completed).toBe(false);
        expect(sub.sessionCreditsUsed).toBe(2);
        expect(sub.subscriptionStatus).toBe("active");
        expect(sessionCreditsLeft(sub)).toBe(0);
    });

    test("session-only packages complete when credits are used up", () => {
        const sub = {
            packageSnapshot: {
                includesOpenGym: false,
                opensSessionIds: ["c1"],
                sessionCredits: 1,
            },
            sessionCreditsUsed: 0,
            subscriptionStatus: "active",
        };
        const result = burnSessionCredit(sub);
        expect(result.ok).toBe(true);
        expect(result.completed).toBe(true);
        expect(sub.subscriptionStatus).toBe("completed");
    });

    test("expandSessionPackageOptions resolves categories and all-access into session ids", async () => {
        const SessionModel = {
            find: vi.fn((filter) => ({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue([
                        { _id: "c-studio-1", name: "Studio 1", categoryId: "studio" },
                        { _id: "c1", name: "C1" },
                        { _id: "c2", name: "C2" },
                    ]),
                }),
            })),
        };

        const expanded = await expandSessionPackageOptions([
            {
                packageName: "Studio",
                opensCategoryIds: ["studio"],
                opensSessionIds: [],
            },
            {
                packageName: "Ultimate",
                opensAllSessions: true,
                opensSessionIds: [],
                opensCategoryIds: [],
            },
        ], SessionModel);

        expect(expanded[0].opensSessionIds).toEqual(["c-studio-1"]);
        expect(expanded[1].opensSessionIds).toEqual(["c-studio-1", "c1", "c2"]);
        expect(expanded[1].opensAllSessions).toBe(true);
        expect(expanded[0].sessionChoices.map((c) => c.name)).toEqual(["Studio 1"]);
    });
});

describe("per-session credit allocations", () => {
    const UPPER = "64b000000000000000000001";
    const LOWER = "64b000000000000000000002";
    const FUNC = "64b0000000000000000000ff";
    const OTHER = "64b000000000000000000003";
    const sub = () => ({
        packageSnapshot: {
            includesOpenGym: true,
            opensSessionIds: [UPPER],
            opensCategoryIds: [FUNC],
            sessionCredits: 7,
            sessionAllocations: [
                { refType: "session", refId: UPPER, credits: 2 },
                { refType: "category", refId: FUNC, credits: 5 },
            ],
        },
        sessionCreditsUsed: 0,
        sessionAllocationUsed: [],
    });

    test("blocks a session whose line is used up while the pool still has credits", () => {
        const s = sub();
        expect(burnSessionCredit(s, UPPER, FUNC).ok).toBe(true);
        expect(burnSessionCredit(s, UPPER, FUNC).ok).toBe(true);
        expect(burnSessionCredit(s, UPPER, FUNC).ok).toBe(false);
        expect(hasSessionCreditQuota(s, UPPER, FUNC)).toBe(false);
        expect(hasSessionCreditQuota(s, LOWER, FUNC)).toBe(true);
        expect(sessionCreditsLeftFor(s, LOWER, FUNC)).toBe(5);
        expect(s.sessionCreditsUsed).toBe(2);
    });

    test("a session's own line beats its category line", () => {
        const s = sub();
        burnSessionCredit(s, UPPER, FUNC);
        expect(allocationUsed(s, UPPER)).toBe(1);
        expect(allocationUsed(s, FUNC)).toBe(0);
        burnSessionCredit(s, LOWER, FUNC);
        expect(allocationUsed(s, FUNC)).toBe(1);
    });

    test("refund gives the line back", () => {
        const s = sub();
        burnSessionCredit(s, UPPER, FUNC);
        burnSessionCredit(s, UPPER, FUNC);
        refundAllocationUse(s, UPPER, FUNC);
        expect(hasSessionCreditQuota(s, UPPER, FUNC)).toBe(true);
    });

    test("packages without allocations keep one shared pool", () => {
        const s = { packageSnapshot: { opensCategoryIds: [FUNC], sessionCredits: 2 }, sessionCreditsUsed: 0 };
        expect(burnSessionCredit(s, OTHER, FUNC).ok).toBe(true);
        expect(burnSessionCredit(s).ok).toBe(true);
        expect(hasSessionCreditQuota(s, OTHER, FUNC)).toBe(false);
    });

    test("normalize: total is the sum of lines; all-or-none", () => {
        const ok = normalizeSessionInclusions({
            opensSessionIds: [UPPER], opensCategoryIds: [FUNC], sessionCredits: 1,
            sessionAllocations: [
                { refType: "session", refId: UPPER, credits: 2 },
                { refType: "category", refId: FUNC, credits: 5 },
            ],
        });
        expect(ok.sessionCredits).toBe(7);
        const partial = normalizeSessionInclusions({
            opensSessionIds: [UPPER], opensCategoryIds: [FUNC], sessionCredits: 7,
            sessionAllocations: [{ refType: "session", refId: UPPER, credits: 2 }],
        });
        expect(partial.error).toBeTruthy();
        const shared = normalizeSessionInclusions({
            isShared: true, opensSessionIds: [UPPER], sessionCredits: 2,
            sessionAllocations: [{ refType: "session", refId: UPPER, credits: 2 }],
        });
        expect(shared.error).toBeTruthy();
    });
});

test("sessionSplitView: names, and used/left only for subscriptions", () => {
    const UP = "64b000000000000000000001";
    const lines = [{ refType: "session", refId: UP, credits: 2 }];
    const names = new Map([[UP, "Upper body"]]);
    expect(sessionSplitView({ opensSessionIds: [UP], sessionAllocations: lines }, names))
        .toEqual([{ name: "Upper body", credits: 2 }]);
    const sub = { packageSnapshot: { opensSessionIds: [UP], sessionAllocations: lines }, sessionAllocationUsed: [{ refId: UP, used: 1 }] };
    expect(sessionSplitView(sub, names)).toEqual([{ name: "Upper body", credits: 2, used: 1, left: 1 }]);
});

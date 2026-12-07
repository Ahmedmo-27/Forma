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
                    lean: vi.fn().mockResolvedValue(
                        filter.categoryId
                            ? [{ _id: "c-studio-1", categoryId: "studio" }]
                            : [{ _id: "c1" }, { _id: "c2" }]
                    ),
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
        expect(expanded[1].opensSessionIds).toEqual(["c1", "c2"]);
        expect(expanded[1].opensAllSessions).toBe(true);
    });
});

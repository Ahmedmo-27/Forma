import { describe, expect, test, vi } from "vitest";
import {
    normalizeClassInclusions,
    includesOpenGym,
    burnClassCredit,
    classCreditsLeft,
    packageOpensClass,
    hasClassPool,
    opensAllClasses,
    classCreditLimit,
    expandClassPackageOptions,
    UNLIMITED_CLASS_CREDITS,
} from "./classPackageUtils";

describe("classPackageUtils", () => {
    test("normalize requires open gym or classes or categories", () => {
        expect(normalizeClassInclusions({ includesOpenGym: false, opensClassIds: [] }).error).toBeTruthy();
        expect(normalizeClassInclusions({ includesOpenGym: true, opensClassIds: [] })).toEqual({
            includesOpenGym: true,
            opensAllClasses: false,
            opensClassIds: [],
            opensCategoryIds: [],
            classCredits: 0,
        });
        expect(normalizeClassInclusions({
            includesOpenGym: false,
            opensClassIds: ["abc"],
            classCredits: 8,
        })).toEqual({
            includesOpenGym: false,
            opensAllClasses: false,
            opensClassIds: ["abc"],
            opensCategoryIds: [],
            classCredits: 8,
        });
        expect(normalizeClassInclusions({
            includesOpenGym: false,
            opensCategoryIds: ["cat1"],
            classCredits: 10,
        })).toEqual({
            includesOpenGym: false,
            opensAllClasses: false,
            opensClassIds: [],
            opensCategoryIds: ["cat1"],
            classCredits: 10,
        });
    });

    test("all-access packages open gym and every class with unlimited credits", () => {
        const normalized = normalizeClassInclusions({ opensAllClasses: true });
        expect(normalized).toEqual({
            includesOpenGym: true,
            opensAllClasses: true,
            opensClassIds: [],
            opensCategoryIds: [],
            classCredits: UNLIMITED_CLASS_CREDITS,
        });
        const sub = { packageSnapshot: normalized };
        expect(opensAllClasses(sub)).toBe(true);
        expect(includesOpenGym(sub)).toBe(true);
        expect(hasClassPool(sub)).toBe(true);
        expect(packageOpensClass(sub, "any-class-id", "studio")).toBe(true);
        expect(classCreditLimit(sub)).toBe(UNLIMITED_CLASS_CREDITS);
        expect(burnClassCredit(sub).ok).toBe(true);
        expect(sub.classCreditsUsed || 0).toBe(0);
    });

    test("legacy packages include open gym", () => {
        expect(includesOpenGym({})).toBe(true);
        expect(includesOpenGym({ includesOpenGym: false })).toBe(false);
    });

    test("category packages open matching classes only", () => {
        const sub = {
            packageSnapshot: {
                opensClassIds: [],
                opensCategoryIds: ["studio"],
                classCredits: 5,
            },
        };
        expect(hasClassPool(sub)).toBe(true);
        expect(packageOpensClass(sub, "c1", "studio")).toBe(true);
        expect(packageOpensClass(sub, "c2", "cycling")).toBe(false);
        expect(packageOpensClass(sub, "c3", null)).toBe(false);
    });

    test("burning class credits keeps hybrid packages active", () => {
        const sub = {
            packageSnapshot: {
                includesOpenGym: true,
                opensClassIds: ["c1"],
                classCredits: 2,
            },
            classCreditsUsed: 1,
            subscriptionStatus: "active",
        };
        const result = burnClassCredit(sub);
        expect(result.ok).toBe(true);
        expect(result.completed).toBe(false);
        expect(sub.classCreditsUsed).toBe(2);
        expect(sub.subscriptionStatus).toBe("active");
        expect(classCreditsLeft(sub)).toBe(0);
    });

    test("class-only packages complete when credits are used up", () => {
        const sub = {
            packageSnapshot: {
                includesOpenGym: false,
                opensClassIds: ["c1"],
                classCredits: 1,
            },
            classCreditsUsed: 0,
            subscriptionStatus: "active",
        };
        const result = burnClassCredit(sub);
        expect(result.ok).toBe(true);
        expect(result.completed).toBe(true);
        expect(sub.subscriptionStatus).toBe("completed");
    });

    test("expandClassPackageOptions resolves categories and all-access into class ids", async () => {
        const ClassModel = {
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

        const expanded = await expandClassPackageOptions([
            {
                packageName: "Studio",
                opensCategoryIds: ["studio"],
                opensClassIds: [],
            },
            {
                packageName: "Ultimate",
                opensAllClasses: true,
                opensClassIds: [],
                opensCategoryIds: [],
            },
        ], ClassModel);

        expect(expanded[0].opensClassIds).toEqual(["c-studio-1"]);
        expect(expanded[1].opensClassIds).toEqual(["c1", "c2"]);
        expect(expanded[1].opensAllClasses).toBe(true);
    });
});

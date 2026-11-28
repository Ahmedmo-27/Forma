import { describe, expect, it } from "vitest";
import {
    GYM_MODES,
    DEFAULT_GYM_MODE,
    normalizeGymMode,
    isGymClassesMode,
} from "./gymMode";

describe("gymMode", () => {
    it("exposes gym and gym_classes only", () => {
        expect(GYM_MODES).toEqual(["gym", "gym_classes"]);
        expect(DEFAULT_GYM_MODE).toBe("gym");
    });

    it("normalizes known modes and falls back to gym", () => {
        expect(normalizeGymMode("gym")).toBe("gym");
        expect(normalizeGymMode("GYM_CLASSES")).toBe("gym_classes");
        expect(normalizeGymMode(" gym_classes ")).toBe("gym_classes");
        expect(normalizeGymMode("")).toBe("gym");
        expect(normalizeGymMode(null)).toBe("gym");
        expect(normalizeGymMode("studio")).toBe("gym");
    });

    it("treats missing settings as gym-only", () => {
        expect(isGymClassesMode(null)).toBe(false);
        expect(isGymClassesMode({})).toBe(false);
        expect(isGymClassesMode({ settings: {} })).toBe(false);
        expect(isGymClassesMode({ settings: { gymMode: "gym" } })).toBe(false);
    });

    it("detects Gym + Classes from tenant or settings objects", () => {
        expect(isGymClassesMode({ settings: { gymMode: "gym_classes" } })).toBe(true);
        expect(isGymClassesMode({ gymMode: "gym_classes" })).toBe(true);
    });
});

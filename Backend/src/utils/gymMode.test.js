import { describe, expect, it } from "vitest";
import {
    GYM_MODES,
    DEFAULT_GYM_MODE,
    normalizeGymMode,
    isGymSessionsMode,
} from "./gymMode";

describe("gymMode", () => {
    it("exposes gym and gym_sessions only", () => {
        expect(GYM_MODES).toEqual(["gym", "gym_sessions"]);
        expect(DEFAULT_GYM_MODE).toBe("gym");
    });

    it("normalizes known modes and falls back to gym", () => {
        expect(normalizeGymMode("gym")).toBe("gym");
        expect(normalizeGymMode("GYM_SESSIONS")).toBe("gym_sessions");
        expect(normalizeGymMode(" gym_sessions ")).toBe("gym_sessions");
        expect(normalizeGymMode("")).toBe("gym");
        expect(normalizeGymMode(null)).toBe("gym");
        expect(normalizeGymMode("studio")).toBe("gym");
    });

    it("treats missing settings as gym-only", () => {
        expect(isGymSessionsMode(null)).toBe(false);
        expect(isGymSessionsMode({})).toBe(false);
        expect(isGymSessionsMode({ settings: {} })).toBe(false);
        expect(isGymSessionsMode({ settings: { gymMode: "gym" } })).toBe(false);
    });

    it("detects Gym + Sessions from tenant or settings objects", () => {
        expect(isGymSessionsMode({ settings: { gymMode: "gym_sessions" } })).toBe(true);
        expect(isGymSessionsMode({ gymMode: "gym_sessions" })).toBe(true);
    });
});

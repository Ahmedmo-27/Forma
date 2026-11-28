import { describe, expect, it } from "vitest";
import {
    parseHhMm,
    matchingDateKeys,
    dateKeyInZone,
} from "./scheduleTime";

describe("scheduleTime", () => {
    it("parses valid HH:mm and rejects invalid times", () => {
        expect(parseHhMm("18:00")).toEqual({ hours: 18, minutes: 0, totalMinutes: 1080 });
        expect(parseHhMm("09:30")).toEqual({ hours: 9, minutes: 30, totalMinutes: 570 });
        expect(parseHhMm("25:00")).toBeNull();
        expect(parseHhMm("bad")).toBeNull();
    });

    it("lists matching weekdays in a range for recurring series", () => {
        // 2026-11-01 is Sunday; 2026-11-03 is Tuesday
        const tuesdays = matchingDateKeys("2026-11-01", "2026-11-14", 2, "Africa/Cairo");
        expect(tuesdays).toEqual(["2026-11-03", "2026-11-10"]);
    });

    it("formats a Date into a local date key", () => {
        const key = dateKeyInZone(new Date("2026-11-03T12:00:00.000Z"), "Africa/Cairo");
        expect(key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
});

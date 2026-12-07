import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import {
    packageNameFromSubscriptions,
    nearestSlot,
    isPackageSessionLog,
} from "./sessionSlotAttendance";

describe("sessionSlotAttendance helpers", () => {
    it("detects package session logs and skips drop-ins", () => {
        expect(isPackageSessionLog({
            type: "check-in",
            sessionId: "c1",
            text: "Member checked in · session · Hyrox",
        })).toBe(true);
        expect(isPackageSessionLog({
            type: "check-in",
            sessionId: "c1",
            text: "Session drop-in · Hyrox · 200",
        })).toBe(false);
    });

    it("picks the nearest slot by startAt", () => {
        const a = { _id: "a", startAt: new Date("2026-12-03T10:00:00.000Z") };
        const b = { _id: "b", startAt: new Date("2026-12-03T16:00:00.000Z") };
        expect(nearestSlot([a, b], new Date("2026-12-03T12:46:46.000Z"))._id).toBe("a");
        expect(nearestSlot([a, b], new Date("2026-12-03T15:30:00.000Z"))._id).toBe("b");
    });

    it("resolves package name from the subscription active at check-in time", () => {
        const sessionId = new mongoose.Types.ObjectId();
        const name = packageNameFromSubscriptions([
            {
                startDate: new Date("2026-11-01"),
                endDate: new Date("2027-01-01"),
                packageSnapshot: {
                    name: "Hyrox Pack",
                    opensSessionIds: [sessionId],
                    sessionCredits: 8,
                    activityType: "session",
                },
            },
        ], new Date("2026-12-03T12:46:46.000Z"), sessionId);
        expect(name).toBe("Hyrox Pack");
    });
});

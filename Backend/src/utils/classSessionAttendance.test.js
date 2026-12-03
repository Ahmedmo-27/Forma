import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import {
    packageNameFromSubscriptions,
    nearestSession,
    isPackageClassLog,
} from "./classSessionAttendance";

describe("classSessionAttendance helpers", () => {
    it("detects package class logs and skips drop-ins", () => {
        expect(isPackageClassLog({
            type: "check-in",
            classId: "c1",
            text: "Member checked in · class · Hyrox",
        })).toBe(true);
        expect(isPackageClassLog({
            type: "check-in",
            classId: "c1",
            text: "Class drop-in · Hyrox · 200",
        })).toBe(false);
    });

    it("picks the nearest session by startAt", () => {
        const a = { _id: "a", startAt: new Date("2026-12-03T10:00:00.000Z") };
        const b = { _id: "b", startAt: new Date("2026-12-03T16:00:00.000Z") };
        expect(nearestSession([a, b], new Date("2026-12-03T12:46:46.000Z"))._id).toBe("a");
        expect(nearestSession([a, b], new Date("2026-12-03T15:30:00.000Z"))._id).toBe("b");
    });

    it("resolves package name from the subscription active at check-in time", () => {
        const classId = new mongoose.Types.ObjectId();
        const name = packageNameFromSubscriptions([
            {
                startDate: new Date("2026-11-01"),
                endDate: new Date("2027-01-01"),
                packageSnapshot: {
                    name: "Hyrox Pack",
                    opensClassIds: [classId],
                    classCredits: 8,
                    activityType: "class",
                },
            },
        ], new Date("2026-12-03T12:46:46.000Z"), classId);
        expect(name).toBe("Hyrox Pack");
    });
});

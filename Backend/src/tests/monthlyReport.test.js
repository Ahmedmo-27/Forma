import { describe, expect, it } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const report = require("../services/coaching/monthlyReport");
const { renewalReason } = require("../services/coaching/coachNotes");

const TZ = "Africa/Cairo";
const NOW = new Date("2026-12-18T10:00:00Z");
const pt = (startDate, endDate) => ({ startDate: new Date(startDate), endDate: new Date(endDate), sessions: 8 });

describe("months", () => {
    it("is a calendar month, cut at today, never in the future", () => {
        expect(report.monthRange("2026-11", "2026-12-18")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
        expect(report.monthRange("2026-12", "2026-12-18")).toEqual({ from: "2026-12-01", to: "2026-12-18" });
        expect(report.monthRange("2027-01", "2026-12-18")).toBeNull();
        expect(report.monthRange("2026-13", "2026-12-18")).toBeNull();
    });

    it("lists only months that overlap a PT period, newest first", () => {
        const member = { pt_subscriptions: [pt("2026-10-20", "2026-11-19")] };
        expect(report.ptMonths(member, "2026-12-18", TZ)).toEqual(["2026-11", "2026-10"]);
    });
});

describe("summary", () => {
    it("counts the month's PT sessions, visit days, workouts, new records and check-ins", () => {
        const member = {
            _id: "m1",
            name: "Sara",
            userlog: [
                { type: "pt-session", createdAt: new Date("2026-11-03T09:00:00Z"), sessionCount: 2 },
                { type: "pt-session", createdAt: new Date("2026-10-30T09:00:00Z") },
                { type: "check-in", createdAt: new Date("2026-11-03T08:00:00Z") },
                { type: "check-in", createdAt: new Date("2026-11-03T18:00:00Z") },
                { type: "check-in", createdAt: new Date("2026-11-05T08:00:00Z") },
            ],
        };
        const bench = (date, weightKg) => ({ date, exercises: [{ exerciseId: "b", name: { en: "Bench" }, trackingType: "reps_weight", sets: [{ reps: 5, weightKg }] }] });
        const out = report.summarize({
            member,
            from: "2026-11-01",
            to: "2026-11-30",
            timeZone: TZ,
            workouts: [bench("2026-10-10", 60), bench("2026-11-12", 65), bench("2026-12-01", 70)],
            planLogs: [{ date: "2026-11-12", entries: [{ done: true }] }, { date: "2026-11-13", entries: [] }],
            selfLogs: [{ date: "2026-11-20" }],
            adherence: { workout: { adherencePct: 80 }, nutrition: { adherencePct: null } },
            measurements: [
                { measuredAt: new Date("2026-10-28T08:00:00Z"), weightKg: 84 },
                { measuredAt: new Date("2026-11-25T08:00:00Z"), weightKg: 82.5, bodyFatPct: 20 },
            ],
            checkIns: [{ energy: 4, sleep: 2, stress: 3 }, { energy: 3, sleep: 3, stress: 3 }],
            notes: [{ date: "2026-11-12", text: "Good", coachName: "Omar" }],
            coachName: "Omar",
        });
        expect(out.ptSessions).toBe(2);
        expect(out.visits).toBe(2);
        expect(out.workouts).toBe(2);
        // November's 65 kg beat October; December's 70 kg is after the month.
        expect(out.records).toHaveLength(1);
        expect(out.records[0].set.weightKg).toBe(65);
        expect(out.planPct).toBe(80);
        expect(out.body.start.weightKg).toBe(84);
        expect(out.body.end).toMatchObject({ weightKg: 82.5, bodyFatPct: 20 });
        expect(out.checkIns).toEqual({ count: 2, energy: 3.5, sleep: 2.5, stress: 3 });
    });

    it("shows no body change without a reading in the month", () => {
        expect(report.bodyChange([{ measuredAt: new Date("2026-10-01"), weightKg: 80 }], "2026-11-01", "2026-11-30", TZ)).toBeNull();
    });
});

describe("renew prompt", () => {
    const member = (over) => ({ pt_subscriptions: [pt("2026-12-01", "2026-12-31")], PT_sessions: 8, used_PT_sessions: 2, ...over });

    it("shows at 2 sessions left, or a week before the end with sessions unused", () => {
        expect(renewalReason(member(), NOW, TZ)).toBeNull();
        expect(renewalReason(member({ used_PT_sessions: 6 }), NOW, TZ)).toMatchObject({ reason: "few_sessions", sessionsLeft: 2 });
        const ending = member({ pt_subscriptions: [pt("2026-11-24", "2026-12-24")] });
        expect(renewalReason(ending, NOW, TZ)).toMatchObject({ reason: "ending_soon", sessionsLeft: 6, daysLeft: 6 });
    });

    it("never shows without active PT", () => {
        expect(renewalReason(member({ pt_subscriptions: [pt("2026-10-01", "2026-11-01")] }), NOW, TZ)).toBeNull();
    });
});

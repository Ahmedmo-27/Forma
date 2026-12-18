import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const Tenant = require("../models/Tenant");
const WorkoutLog = require("../models/WorkoutLog");
const SelfWorkoutLog = require("../models/SelfWorkoutLog");
const WeeklyCheckIn = require("../models/WeeklyCheckIn");
const FormClip = require("../models/FormClip");
const rt = require("../services/coaching/responseTime");

const at = (h) => new Date(Date.UTC(2026, 11, 1, h));
const item = (by, sentH, answeredH) => ({ createdAt: at(sentH), coachFeedback: { by, at: at(answeredH) } });

afterEach(() => vi.restoreAllMocks());

describe("coach response time", () => {
    it("averages hours per coach and, with a target, the share answered in time", () => {
        const out = rt.summarizeResponses([item("a", 0, 2), item("a", 0, 30), item("b", 5, 6), { createdAt: at(0), coachFeedback: null }], 24);
        expect(out.get("a")).toEqual({ replies: 2, avgReplyHours: 16, onTargetPct: 50 });
        expect(out.get("b")).toEqual({ replies: 1, avgReplyHours: 1, onTargetPct: 100 });
        expect(out.size).toBe(2);
    });

    it("has no on-time share when the gym has no target", () => {
        expect(rt.summarizeResponses([item("a", 0, 2)], null).get("a").onTargetPct).toBeNull();
        expect(rt.targetOf({ settings: { coaching: { responseTargetHours: null } } })).toBeNull();
        expect(rt.targetOf({ settings: { coaching: { responseTargetHours: 12 } } })).toBe(12);
    });

    it("only the owner or general manager sets it; null turns it off; bad hours are refused", async () => {
        const update = vi.spyOn(Tenant, "updateOne").mockReturnValue({ exec: async () => ({}) });
        await expect(rt.setTarget({ role: "Coach", tenantId: "t" }, 12)).rejects.toMatchObject({ status: 403 });
        await expect(rt.setTarget({ role: "Owner", tenantId: "t" }, 0)).rejects.toMatchObject({ status: 400 });
        await expect(rt.setTarget({ role: "Owner", tenantId: "t" }, 2.5)).rejects.toMatchObject({ status: 400 });
        expect(await rt.setTarget({ role: "General Manager", tenantId: "t" }, 24)).toEqual({ responseTargetHours: 24 });
        expect(await rt.setTarget({ role: "Owner", tenantId: "t" }, null)).toEqual({ responseTargetHours: null });
        expect(update).toHaveBeenLastCalledWith({ _id: "t" }, { $set: { "settings.coaching.responseTargetHours": null } });
    });
});

describe("waiting past target", () => {
    const q = (rows) => ({ select: () => ({ lean: () => ({ exec: async () => rows }) }) });

    it("counts unanswered items of each coach's clients older than the target; nothing without a target", async () => {
        const now = new Date("2026-12-18T12:00:00Z");
        vi.spyOn(WorkoutLog, "find").mockReturnValue(q([{ memberId: "m1", entries: [{ done: true }] }, { memberId: "m1", entries: [] }]));
        vi.spyOn(SelfWorkoutLog, "find").mockReturnValue(q([{ memberId: "m2" }]));
        const checkIns = vi.spyOn(WeeklyCheckIn, "find").mockReturnValue(q([{ memberId: "m1" }]));
        vi.spyOn(FormClip, "find").mockReturnValue(q([]));
        const out = await rt.loadWaiting([{ id: "m1", coachId: "c1" }, { id: "m2", coachId: "c2" }], 24, now);
        // An opened plan day with nothing ticked is not waiting for a note.
        expect(out.get("c1")).toBe(2);
        expect(out.get("c2")).toBe(1);
        expect(checkIns.mock.calls[0][0].createdAt.$lt).toEqual(new Date("2026-12-17T12:00:00Z"));
        expect((await rt.loadWaiting([{ id: "m1", coachId: "c1" }], null, now)).size).toBe(0);
    });
});

import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const requireCjs = createRequire(import.meta.url);
const adherence = requireCjs("../services/coaching/adherence");
const Member = requireCjs("../models/Member");
const Tenant = requireCjs("../models/Tenant");
const WorkoutPlan = requireCjs("../models/WorkoutPlan");
const NutritionPlan = requireCjs("../models/NutritionPlan");
const WorkoutLog = requireCjs("../models/WorkoutLog");
const NutritionLog = requireCjs("../models/NutritionLog");
const BodyMeasurement = requireCjs("../models/BodyMeasurement");
const CoachingPlanVersion = requireCjs("../models/CoachingPlanVersion");
const Notification = requireCjs("../models/Notification");
const notificationService = requireCjs("../utils/notificationService");
const alerts = requireCjs("../services/coaching/adherenceAlerts");

const { computeAdherence, computeFlags, workoutLogRatio, mealsDone, planWindow, weightAgainstGoal } = adherence;

// 2026-12-10 is a Thursday. The 14 days from 2026-11-27 (Fri) hold six Mon/Wed/Fri days:
// 11-27, 11-30, 12-02, 12-04, 12-07, 12-09.
const TODAY = "2026-12-10";
const FROM = "2026-11-27";
const TZ = "UTC";
const SCHEDULED = ["2026-11-27", "2026-11-30", "2026-12-02", "2026-12-04", "2026-12-07", "2026-12-09"];

const MEMBER = "64b000000000000000000a01";
const WPLAN = "64b000000000000000000b01";
const NPLAN = "64b000000000000000000b02";

const sets = () => [{ type: "warmup" }, { type: "working" }, { type: "working" }, { type: "working" }, { type: "dropset" }, { type: "failure" }];
function workoutPlan(extra = {}, content = {}) {
    return {
        _id: WPLAN, memberId: MEMBER, title: "PPL", status: "published", version: 1, visibleToMember: true,
        startDate: new Date("2026-11-01T00:00:00Z"), endDate: null, createdAt: new Date("2026-11-01T00:00:00Z"),
        published: { goal: "fat_loss", days: [{ key: "a", name: "A", weekdays: [1, 3, 5], exercises: [{ sets: sets() }] }], ...content },
        ...extra,
    };
}
function nutritionPlan(extra = {}) {
    return {
        _id: NPLAN, memberId: MEMBER, title: "Cut", status: "published", version: 1, visibleToMember: true,
        startDate: new Date("2026-11-01T00:00:00Z"), endDate: null,
        published: { goal: "fat_loss", dayTypes: [{ key: "all", name: "Every day", meals: [{ items: [{}, {}] }, { items: [{}] }, { items: [{}] }, { items: [{}] }] }] },
        ...extra,
    };
}
/** A log with `done` working sets ticked (set 0 is the warm-up, always ticked too). */
function wlog(date, done, extra = {}) {
    const entries = [{ exerciseIdx: 0, setIdx: 0, done: true }];
    for (let i = 1; i <= 5; i += 1) entries.push({ exerciseIdx: 0, setIdx: i, done: i <= done });
    return { memberId: MEMBER, planId: WPLAN, planVersion: 1, dayKey: "a", date, entries, ...extra };
}
function nlog(date, doneMeals, extra = {}) {
    return { memberId: MEMBER, planId: NPLAN, planVersion: 1, dayTypeKey: "all", date, meals: doneMeals.map((i) => ({ mealIdx: i, done: true })), ...extra };
}
const run = (input) => computeAdherence({ from: FROM, to: TODAY, today: TODAY, timeZone: TZ, ...input });

describe("workout adherence", () => {
    it("is empty without a plan", () => {
        const r = run({});
        expect(r.workout).toMatchObject({ hasPlan: false, scheduledDays: 0, adherencePct: null, setsPct: null });
        expect(r.nutrition.adherencePct).toBeNull();
        expect(r.overallPct).toBeNull();
        expect(computeFlags(r, r, TODAY)).toEqual([]);
    });

    it("counts scheduled days only; rest days and pending today are left out", () => {
        const r = run({ workoutPlans: [workoutPlan()], workoutLogs: [] });
        expect(r.workout.scheduledDays).toBe(6);
        expect(r.days.filter((d) => d.workout.scheduled).map((d) => d.date)).toEqual(SCHEDULED);
        expect(r.workout.adherencePct).toBe(0);
    });

    it("completes a day at 80% of working sets and counts partial days proportionally in sets %", () => {
        const logs = [wlog("2026-11-27", 5), wlog("2026-11-30", 4), wlog("2026-12-02", 3)];
        const r = run({ workoutPlans: [workoutPlan()], workoutLogs: logs });
        expect(r.workout.completedDays).toBe(2); // 100% and 80%; 60% is partial
        expect(r.workout.adherencePct).toBeCloseTo(2 / 6, 3);
        expect(r.workout.setsPct).toBeCloseTo((1 + 0.8 + 0.6) / 6, 3);
    });

    it("ignores warm-up sets", () => {
        expect(workoutLogRatio(wlog("2026-11-27", 0), workoutPlan())).toBe(0);
    });

    it("counts a session on a rest day as extra, not as adherence", () => {
        const r = run({ workoutPlans: [workoutPlan()], workoutLogs: [wlog("2026-12-01", 5)] });
        expect(r.workout.completedDays).toBe(0);
        expect(r.workout.extraSessions).toBe(1);
        expect(r.lastActivity).toBe("2026-12-01");
    });

    it("counts today once something is logged", () => {
        const plan = workoutPlan({}, { days: [{ key: "a", name: "A", weekdays: [4], exercises: [{ sets: sets() }] }] });
        expect(run({ workoutPlans: [plan] }).workout.scheduledDays).toBe(1); // 12-03; today (12-10) is pending
        expect(run({ workoutPlans: [plan] }).days.find((d) => d.date === TODAY).workout.scheduled).toBe(false);
        const r = run({ workoutPlans: [plan], workoutLogs: [wlog(TODAY, 5)] });
        expect(r.workout).toMatchObject({ scheduledDays: 2, completedDays: 1 });
    });

    it("only counts days inside the plan's dates", () => {
        const plan = workoutPlan({ startDate: new Date("2026-12-03T00:00:00Z") });
        expect(run({ workoutPlans: [plan] }).workout.scheduledDays).toBe(3); // 12-04, 12-07, 12-09
        const ended = workoutPlan({ endDate: new Date("2026-12-01T00:00:00Z") });
        expect(run({ workoutPlans: [ended] }).workout.scheduledDays).toBe(2);
    });

    it("stops counting when the plan is hidden or archived, and ignores never-published plans", () => {
        const hidden = workoutPlan({ visibleToMember: false, hiddenAt: new Date("2026-11-30T10:00:00Z") });
        expect(run({ workoutPlans: [hidden] }).workout.scheduledDays).toBe(2);
        const archived = workoutPlan({ status: "archived", archivedAt: new Date("2026-12-02T10:00:00Z") });
        expect(run({ workoutPlans: [archived] }).workout.scheduledDays).toBe(3);
        expect(planWindow(workoutPlan({ version: 0, status: "draft" }), TZ)).toBeNull();
    });

    it("handles a plan version change mid-range: old logs are measured against the latest version's day", () => {
        // v2 has 4 working sets on day "a"; a v1 log ticked sets 1..4 → 100% under v2.
        const v2 = workoutPlan({ version: 2 }, { days: [{ key: "a", name: "A", weekdays: [1, 3, 5], exercises: [{ sets: sets().slice(0, 5) }] }] });
        const r = run({ workoutPlans: [v2], workoutLogs: [wlog("2026-11-27", 4, { planVersion: 1 }), wlog("2026-12-09", 4, { planVersion: 2 })] });
        expect(r.workout.completedDays).toBe(2);
    });

    it("falls back to the log's own sets when the day no longer exists", () => {
        const log = wlog("2026-11-27", 2, { dayKey: "gone" });
        expect(workoutLogRatio(log, workoutPlan())).toBeCloseTo(3 / 6, 3); // warm-up + 2 of 6 listed
        expect(workoutLogRatio({ dayKey: "gone", entries: [], completedAt: new Date() }, workoutPlan())).toBe(1);
        expect(workoutLogRatio({ dayKey: "gone", entries: [] }, workoutPlan())).toBeNull();
    });

    it("switches to the newer plan when two overlap", () => {
        const old = workoutPlan({ _id: "64b000000000000000000b09", startDate: new Date("2026-11-01T00:00:00Z") });
        const newer = workoutPlan({ startDate: new Date("2026-12-05T00:00:00Z") }, { days: [{ key: "x", name: "X", weekdays: [2], exercises: [{ sets: sets() }] }] });
        const r = run({ workoutPlans: [old, newer] });
        // old: 11-27, 11-30, 12-02, 12-04; newer (Tuesdays): 12-08
        expect(r.days.filter((d) => d.workout.scheduled).map((d) => d.date)).toEqual(["2026-11-27", "2026-11-30", "2026-12-02", "2026-12-04", "2026-12-08"]);
    });

    it("expects days.length sessions a week for a flexible plan (no weekdays)", () => {
        const flex = workoutPlan({}, { days: [{ key: "a", name: "A", weekdays: [], exercises: [{ sets: sets() }] }, { key: "b", name: "B", weekdays: [], exercises: [{ sets: sets() }] }] });
        const r = run({ workoutPlans: [flex], workoutLogs: [wlog("2026-12-01", 5), wlog("2026-12-03", 2)] });
        expect(r.workout.scheduledDays).toBe(4); // 2 a week × 14 days
        expect(r.workout.completedDays).toBe(1);
    });
});

describe("nutrition adherence", () => {
    it("is ticked meals over planned meals, counting items of an unticked meal", () => {
        const logs = [
            nlog("2026-12-08", [0, 1, 2, 3]),
            { ...nlog("2026-12-09", [1]), meals: [{ mealIdx: 0, done: false, itemsDone: [0] }, { mealIdx: 1, done: true }] },
        ];
        const plan = nutritionPlan({ startDate: new Date("2026-12-08T00:00:00Z") });
        const r = run({ nutritionPlans: [plan], nutritionLogs: logs });
        // 12-08: 4/4, 12-09: 1.5/4, today pending
        expect(r.nutrition).toMatchObject({ activeDays: 2, plannedMeals: 8, mealsDone: 5.5 });
        expect(r.nutrition.adherencePct).toBeCloseTo(5.5 / 8, 3);
        expect(mealsDone({ meals: [{ mealIdx: 9, done: true }] }, [{}])).toBe(0);
    });
});

describe("streaks", () => {
    it("counts consecutive scheduled days hit; rest days don't break them and a pending today doesn't either", () => {
        const logs = ["2026-11-27", "2026-11-30", "2026-12-04", "2026-12-07", "2026-12-09"].map((d) => wlog(d, 5));
        const r = run({ workoutPlans: [workoutPlan()], workoutLogs: logs });
        // 12-02 missed → best run is 3 (12-04, 12-07, 12-09), current 3
        expect(r.streaks.workout).toEqual({ current: 3, best: 3 });
    });

    it("drops the current streak after a missed scheduled day", () => {
        const logs = ["2026-11-27", "2026-11-30", "2026-12-02", "2026-12-04"].map((d) => wlog(d, 5));
        const r = run({ workoutPlans: [workoutPlan()], workoutLogs: logs });
        expect(r.streaks.workout).toEqual({ current: 0, best: 4 });
    });

    it("has a nutrition streak of days with at least 80% of meals", () => {
        const plan = nutritionPlan({ startDate: new Date("2026-12-06T00:00:00Z") });
        const logs = [nlog("2026-12-06", [0, 1, 2, 3]), nlog("2026-12-07", [0, 1, 2]), nlog("2026-12-08", [0, 1, 2, 3]), nlog("2026-12-09", [0, 1, 2, 3])];
        expect(run({ nutritionPlans: [plan], nutritionLogs: logs }).streaks.nutrition).toEqual({ current: 2, best: 2 });
    });
});

describe("weight and flags", () => {
    const m = (date, weightKg, extra = {}) => ({ memberId: MEMBER, measuredAt: new Date(`${date}T08:00:00Z`), weightKg, ...extra });

    it("takes the first and last weight in range and ignores deleted entries", () => {
        const r = run({ measurements: [m("2026-11-20", 99), m("2026-11-28", 90), m("2026-12-05", 88, { deletedAt: new Date() }), m("2026-12-08", 91.2)] });
        expect(r.weight).toMatchObject({ first: 90, last: 91.2, deltaKg: 1.2, count: 2 });
        expect(r.days.find((d) => d.date === "2026-12-08").weightKg).toBe(91.2);
    });

    it("knows which way the weight should move for the goal", () => {
        expect(weightAgainstGoal("fat_loss", 1)).toBe(true);
        expect(weightAgainstGoal("fat_loss", 0.3)).toBe(false);
        expect(weightAgainstGoal("fat_loss", -2)).toBe(false);
        expect(weightAgainstGoal("hypertrophy", -1)).toBe(true);
        expect(weightAgainstGoal("hypertrophy", 1)).toBe(false);
        expect(weightAgainstGoal("general", 5)).toBe(false);
    });

    it("flags no logs in 4+ days, low adherence and weight against goal", () => {
        const r = run({ workoutPlans: [workoutPlan()], workoutLogs: [wlog("2026-12-04", 5)], measurements: [m("2026-11-28", 90), m("2026-12-08", 92)] });
        expect(r.daysSinceActivity).toBe(6);
        expect(computeFlags(r, r, TODAY)).toEqual(["no_logs_4d", "low_adherence_14d", "weight_against_goal"]);
    });

    it("doesn't flag inactivity for a plan that started less than 4 days ago", () => {
        const r = run({ workoutPlans: [workoutPlan({ startDate: new Date("2026-12-08T00:00:00Z") })] });
        expect(computeFlags(r, r, TODAY)).not.toContain("no_logs_4d");
    });

    it("doesn't flag a client who follows the plan", () => {
        const r = run({ workoutPlans: [workoutPlan()], workoutLogs: SCHEDULED.map((d) => wlog(d, 5)) });
        expect(r.workout.adherencePct).toBe(1);
        expect(computeFlags(r, r, TODAY)).toEqual([]);
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Queries and scoping
// ---------------------------------------------------------------------------------------------------------------

const COACH_A = "64b000000000000000000c01";
const COACH_B = "64b000000000000000000c02";
const TENANT = "64b000000000000000000d01";
const NOW = new Date("2026-12-10T12:00:00Z");

const chain = (rows) => {
    const q = { select: () => q, populate: () => q, sort: () => q, lean: async () => rows };
    return q;
};
const ptNow = [{ _id: "64b000000000000000000e01", sessions: 8, startDate: new Date("2026-12-01"), endDate: new Date("2026-12-31"), durationMonths: 1 }];
const members = [
    { _id: "64b000000000000000000a01", name: "Mona", current_couch: { _id: COACH_A, name: "Ali" }, pt_subscriptions: ptNow },
    { _id: "64b000000000000000000a02", name: "Karim", current_couch: { _id: COACH_B, name: "Badr" }, pt_subscriptions: ptNow },
    { _id: "64b000000000000000000a03", name: "No PT", current_couch: { _id: COACH_A, name: "Ali" }, pt_subscriptions: [] },
];

function setupQueries({ memberRows = members } = {}) {
    const memberFind = vi.spyOn(Member, "find").mockImplementation((filter) => {
        const rows = filter.current_couch?.$ne !== undefined ? memberRows : memberRows.filter((m) => String(m.current_couch._id) === String(filter.current_couch));
        return chain(rows);
    });
    vi.spyOn(Tenant, "findById").mockReturnValue(chain({ settings: { locale: { timezone: "UTC" }, coaching: {} } }));
    vi.spyOn(WorkoutPlan, "find").mockReturnValue(chain([workoutPlan({ memberId: "64b000000000000000000a01" })]));
    vi.spyOn(NutritionPlan, "find").mockReturnValue(chain([]));
    vi.spyOn(WorkoutLog, "find").mockReturnValue(chain([]));
    vi.spyOn(NutritionLog, "find").mockReturnValue(chain([]));
    vi.spyOn(BodyMeasurement, "find").mockReturnValue(chain([]));
    return { memberFind };
}

afterEach(() => vi.restoreAllMocks());

describe("summary scoping", () => {
    it("shows a coach only their own clients with a plan or active PT, and no coach filter", async () => {
        const { memberFind } = setupQueries();
        const res = await adherence.summary({ id: COACH_A, role: "Coach", tenantId: TENANT }, { days: 14, now: NOW });
        expect(memberFind).toHaveBeenCalledWith({ current_couch: COACH_A });
        expect(res.rows.map((r) => r.name)).toEqual(["Mona"]);
        expect(res.coaches).toEqual([]);
        expect(res).toMatchObject({ days: 14, from: FROM, to: TODAY });
        expect(res.rows[0]).toMatchObject({ memberId: "64b000000000000000000a01", activePt: true, coach: { id: COACH_A, name: "Ali" } });
        expect(res.rows[0].flags).toContain("no_logs_4d");
        expect(res.rows[0].days).toBeUndefined();
    });

    it("ignores coachId for a coach", async () => {
        setupQueries();
        const res = await adherence.summary({ id: COACH_A, role: "Coach", tenantId: TENANT }, { coachId: COACH_B, now: NOW });
        expect(res.rows.map((r) => r.name)).toEqual(["Mona"]);
    });

    it("shows the head coach, owner and GM every client, with a coach filter", async () => {
        for (const role of ["Head Coach", "Owner", "General Manager"]) {
            setupQueries();
            const all = await adherence.summary({ id: COACH_B, role, tenantId: TENANT }, { now: NOW });
            expect(all.rows.map((r) => r.name).sort()).toEqual(["Karim", "Mona"]);
            expect(all.coaches).toEqual([{ id: COACH_A, name: "Ali" }, { id: COACH_B, name: "Badr" }]);
            const one = await adherence.summary({ id: COACH_B, role, tenantId: TENANT }, { coachId: COACH_B, now: NOW });
            expect(one.rows.map((r) => r.name)).toEqual(["Karim"]);
            vi.restoreAllMocks();
        }
    });

    it("refuses other roles", async () => {
        setupQueries();
        await expect(adherence.summary({ id: COACH_A, role: "Receptionist", tenantId: TENANT }, { now: NOW })).rejects.toMatchObject({ status: 403 });
    });

    it("falls back to 14 days for an unknown period", () => {
        expect(adherence.parseDays("45")).toBe(14);
        expect(adherence.parseDays("90")).toBe(90);
    });
});

describe("member detail", () => {
    function setupMember(member) {
        vi.spyOn(Member, "findById").mockReturnValue(chain(member));
        vi.spyOn(Tenant, "findById").mockReturnValue(chain({ settings: { locale: { timezone: "UTC" }, coaching: {} } }));
        vi.spyOn(WorkoutPlan, "find").mockReturnValue(chain([workoutPlan()]));
        vi.spyOn(NutritionPlan, "find").mockReturnValue(chain([]));
        vi.spyOn(WorkoutLog, "find").mockReturnValue(chain([wlog("2026-12-09", 5)]));
        vi.spyOn(NutritionLog, "find").mockReturnValue(chain([]));
        vi.spyOn(BodyMeasurement, "find").mockReturnValue(chain([]));
    }
    const member = { _id: MEMBER, name: "Mona", current_couch: COACH_A, pt_subscriptions: ptNow };

    it("returns a daily series for the assigned coach", async () => {
        setupMember(member);
        const res = await adherence.memberDetail({ id: COACH_A, role: "Coach", tenantId: TENANT }, MEMBER, { days: 7, now: NOW });
        expect(res.series).toHaveLength(7);
        expect(res.series.at(-2)).toMatchObject({ date: "2026-12-09", workoutPct: 1, workoutScheduled: true, workoutCompleted: true });
        expect(res.series.at(-1)).toMatchObject({ date: TODAY, workoutPct: null, mealsPct: null });
        expect(res.metrics.streaks.workout.current).toBe(1);
    });

    it("returns the sets the member logged, named from the plan version they trained on", async () => {
        setupMember(member);
        const day = (en) => ({ days: [{ key: "a", name: "Push", exercises: [{ exerciseId: "64b000000000000000000f01", nameSnapshot: { en }, sets: [{ reps: 8, targetWeightKg: 60 }, { reps: 8 }] }] }] });
        const entries = [{ exerciseIdx: 0, setIdx: 0, done: true, actualReps: 10, actualWeightKg: 62.5 }];
        const log = (date, planVersion) => ({ memberId: MEMBER, planId: WPLAN, planVersion, dayKey: "a", date, entries });
        WorkoutPlan.find.mockReturnValue(chain([workoutPlan({ version: 3 }, day("Squat"))]));
        WorkoutLog.find.mockReturnValue(chain([log("2026-12-01", 2), log("2026-12-07", 1), log("2026-12-08", 2), log("2026-12-09", 3)]));
        const find = vi.spyOn(CoachingPlanVersion, "find").mockReturnValue(chain([{ planId: WPLAN, version: 2, content: day("Bench") }]));

        const { workouts } = await adherence.memberDetail({ id: COACH_A, role: "Coach", tenantId: TENANT }, MEMBER, { days: 7, now: NOW });
        expect(find.mock.calls[0][0].$or).toEqual([{ planId: WPLAN, version: 1 }, { planId: WPLAN, version: 2 }]);
        // 12-01 is outside the 7 days; version 1 has no stored copy, so its exercise stays unnamed.
        expect(workouts.map((w) => [w.date, w.exercises[0].nameSnapshot?.en ?? null, w.setsDone, w.setsTotal])).toEqual([
            ["2026-12-09", "Squat", 1, 2],
            ["2026-12-08", "Bench", 1, 2],
            ["2026-12-07", null, 1, null],
        ]);
        expect(workouts.map((w) => w.exercises[0].exerciseId)).toEqual(["64b000000000000000000f01", "64b000000000000000000f01", null]);
        expect(workouts[0].exercises[0].sets).toMatchObject([
            { number: 1, done: true, actualReps: 10, actualWeightKg: 62.5, target: { reps: 8, targetWeightKg: 60 } },
            { number: 2, done: false, actualReps: null, actualWeightKg: null },
        ]);
    });

    it("leaves out logs with nothing in them and keeps values typed without a tick", () => {
        const base = { planId: WPLAN, planVersion: 1, dayKey: "a" };
        const typed = { ...base, date: "2026-12-08", entries: [{ exerciseIdx: 0, setIdx: 1, done: false, actualReps: 6 }] };
        const res = adherence.workoutSessions([{ ...base, date: "2026-12-09", entries: [] }, typed], [workoutPlan()]);
        expect(res).toHaveLength(1);
        expect(res[0].exercises[0].sets[1]).toMatchObject({ done: false, actualReps: 6 });
    });

    it("refuses another coach's client", async () => {
        setupMember(member);
        await expect(adherence.memberDetail({ id: COACH_B, role: "Coach", tenantId: TENANT }, MEMBER, { now: NOW })).rejects.toMatchObject({ status: 403 });
    });
});

describe("inactivity alerts", () => {
    function setupAlerts({ recent = [] } = {}) {
        vi.spyOn(Member, "find").mockReturnValue(chain([{ _id: MEMBER, name: "Mona", current_couch: COACH_A }]));
        vi.spyOn(WorkoutPlan, "find").mockReturnValue(chain([workoutPlan()]));
        vi.spyOn(NutritionPlan, "find").mockReturnValue(chain([]));
        vi.spyOn(WorkoutLog, "find").mockReturnValue(chain([]));
        vi.spyOn(NutritionLog, "find").mockReturnValue(chain([]));
        vi.spyOn(BodyMeasurement, "find").mockReturnValue(chain([]));
        vi.spyOn(Notification, "find").mockReturnValue(chain(recent));
        return vi.spyOn(notificationService, "notifyCoachingInactiveClient").mockResolvedValue({});
    }
    const tenant = { _id: TENANT, settings: { locale: { timezone: "UTC" } } };

    it("tells the coach about a client with no logs for 4+ days, with a per-day dedupe key", async () => {
        const notify = setupAlerts();
        const res = await alerts.alertCurrentTenant(tenant, NOW);
        expect(res).toEqual({ created: 1, skipped: 0 });
        expect(notify).toHaveBeenCalledWith(expect.objectContaining({ recipientId: COACH_A, days: 4, dedupeKey: `coaching_inactive:${MEMBER}:${TODAY}` }));
    });

    it("skips a client already alerted in the last 4 days", async () => {
        const notify = setupAlerts({ recent: [{ member: MEMBER }] });
        expect(await alerts.alertCurrentTenant(tenant, NOW)).toEqual({ created: 0, skipped: 1 });
        expect(notify).not.toHaveBeenCalled();
    });
});

describe("tenantHasCoaching", () => {
    it("reads the gym type's features, not only the legacy plan's", () => {
        const plan = { features: ["members"] };
        expect(alerts.tenantHasCoaching({ tenantTypeId: { features: ["coaching_workouts"] }, planId: plan })).toBe(true);
        expect(alerts.tenantHasCoaching({ tenantTypeId: { features: ["members"] }, planId: { features: ["coaching_workouts"] } })).toBe(false);
        expect(alerts.tenantHasCoaching({ planId: plan, featureOverrides: { add: ["coaching_nutrition"] } })).toBe(true);
    });
});

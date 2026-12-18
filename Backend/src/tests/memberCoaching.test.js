import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRequire } from "module";

// Load through require so spies reach the same module copies the service uses.
const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const WorkoutPlan = require("../models/WorkoutPlan");
const NutritionPlan = require("../models/NutritionPlan");
const WorkoutLog = require("../models/WorkoutLog");
const NutritionLog = require("../models/NutritionLog");
const BodyMeasurement = require("../models/BodyMeasurement");
const Member = require("../models/Member");
const CoachingPlanVersion = require("../models/CoachingPlanVersion");
const ReferenceExercise = require("../models/ReferenceExercise");
const CustomExercise = require("../models/CustomExercise");
const ReferenceEquipment = require("../models/ReferenceEquipment");
const coachingNotify = require("../services/coaching/coachingNotify");
const svc = require("../services/coaching/memberCoaching");
const storageService = require("../services/storageService");
const ctrl = require("../controllers/memberCoachingController");
const routes = require("../routes/memberCoachingRoutes");
const { resolveMemberAppConfig } = require("../services/memberApp/config");
const { workoutLogSchema, nutritionLogSchema, measurementSchema } = require("../validation/memberCoachingSchemas");

const oid = () => new mongoose.Types.ObjectId();
// Thursday 10 Dec 2026, midday in Cairo (weekday 4).
const NOW = new Date("2026-12-10T10:00:00Z");
const tenant = { settings: { locale: { timezone: "Africa/Cairo" } } };

function query(value) {
    const q = {
        select: vi.fn(() => q),
        sort: vi.fn(() => q),
        limit: vi.fn(() => q),
        lean: vi.fn(() => q),
        exec: vi.fn(() => Promise.resolve(value)),
        then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    };
    return q;
}

function mockRes() {
    const res = {};
    res.status = vi.fn(() => res);
    res.json = vi.fn(() => res);
    return res;
}

afterEach(() => vi.restoreAllMocks());

const memberId = oid();
const customId = oid();
const gymId = oid();
const customFly = () => ({
    _id: customId,
    tenantId: gymId,
    name: { en: "My cable fly" },
    primaryMuscle: "chest",
    images: [{ key: "x.webp", source: "upload" }],
});

beforeEach(() => {
    vi.spyOn(CustomExercise, "find").mockReturnValue(query([customFly()]));
    vi.spyOn(storageService, "getSignedUrl").mockImplementation(async (tenantId, key) => `https://r2.test/${tenantId}/${key}?sig`);
});

function workoutPlan(over = {}) {
    return {
        _id: oid(),
        memberId,
        title: "Push / Pull",
        status: "published",
        version: 2,
        visibleToMember: true,
        hiddenReason: null,
        publishedAt: new Date("2026-12-01"),
        published: {
            goal: "hypertrophy",
            days: [
                {
                    key: "a",
                    name: "Day A – Push",
                    weekdays: [0, 4],
                    exercises: [
                        {
                            nameSnapshot: { en: "Bench press", ar: "بنش برس" },
                            thumbnailUrl: "/media/exercises/fedb/bench/0.webp",
                            sets: [{ type: "warmup", reps: 15 }, { type: "working", reps: 8 }, { type: "working", reps: 8 }],
                        },
                        {
                            nameSnapshot: { en: "My cable fly", ar: null },
                            exerciseKind: "custom",
                            exerciseId: customId,
                            // The picture was uploaded after the coach saved the plan.
                            thumbnailUrl: null,
                            sets: [{ type: "working", reps: 12 }],
                        },
                    ],
                },
                { key: "b", name: "Day B – Pull", weekdays: [1], exercises: [{ nameSnapshot: { en: "Row" }, sets: [{ reps: 10 }] }] },
            ],
        },
        draft: { days: [{ key: "secret", name: "DRAFT ONLY" }] },
        ...over,
    };
}

function nutritionPlan(over = {}) {
    const item = (kcal, proteinG) => ({ nameSnapshot: { en: "Food" }, quantity: 100, grams: 100, kcal, proteinG, carbsG: 10, fatG: 5, fiberG: 1 });
    return {
        _id: oid(),
        memberId,
        title: "Cut",
        status: "published",
        version: 1,
        visibleToMember: true,
        publishedAt: new Date("2026-12-01"),
        published: {
            targets: { kcal: 2000, proteinG: 150, carbsG: 200, fatG: 60 },
            tolerancePct: 5,
            dayMode: "training_rest",
            dayTypes: [
                { key: "training", name: "Training", weekdays: [], targets: { kcal: 2300 }, meals: [{ name: "Breakfast", items: [item(400, 30), item(200, 10)] }, { name: "Lunch", items: [item(700, 50)] }] },
                { key: "rest", name: "Rest", weekdays: [], meals: [{ name: "Breakfast", items: [item(300, 20)] }] },
            ],
        },
        ...over,
    };
}

describe("module gating", () => {
    it("guards every route with member auth, mobile, full member and the coaching module", () => {
        const layers = routes.stack.filter((l) => l.route);
        expect(layers.length).toBe(23);
        for (const layer of layers) {
            const handles = layer.route.stack.map((s) => s.handle);
            for (const g of routes.guard) expect(handles).toContain(g);
        }
    });

    it("refuses with 403 when app_coaching is not granted or the owner switch is off", () => {
        const moduleGuard = routes.guard[3];
        const settings = { memberApp: { modules: { coaching: true } } };
        const cases = [
            resolveMemberAppConfig({ settings }, { features: ["mobile_app"] }),
            resolveMemberAppConfig({ settings: { memberApp: { modules: { coaching: false } } } }, { features: ["mobile_app", "app_coaching"] }),
        ];
        for (const memberAppConfig of cases) {
            const res = mockRes();
            const next = vi.fn();
            moduleGuard({ memberAppConfig }, res, next);
            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json.mock.calls[0][0]).toMatchObject({ code: "APP_MODULE_DISABLED", module: "coaching" });
        }
        const next = vi.fn();
        moduleGuard({ memberAppConfig: resolveMemberAppConfig({ settings }, { features: ["mobile_app", "app_coaching"] }) }, mockRes(), next);
        expect(next).toHaveBeenCalled();
    });

    it("refuses guests and the web portal", () => {
        const [, mobile, full] = routes.guard;
        const r1 = mockRes();
        mobile({ memberAuth: { mobile: false, viewer: "member" } }, r1, vi.fn());
        expect(r1.json.mock.calls[0][0].code).toBe("APP_ONLY");
        const r2 = mockRes();
        full({ memberAuth: { mobile: true, viewer: "guest" } }, r2, vi.fn());
        expect(r2.json.mock.calls[0][0].code).toBe("MEMBERS_ONLY");
    });
});

describe("visibility", () => {
    it("never returns drafts, hidden or out-of-date plans, and says why", async () => {
        const hidden = workoutPlan({ visibleToMember: false, hiddenReason: "pt_expired" });
        const draftOnly = workoutPlan({ status: "draft" });
        const find = vi.spyOn(WorkoutPlan, "find").mockReturnValue(query([hidden]));
        vi.spyOn(NutritionPlan, "find").mockReturnValue(query([]));

        const out = await svc.getToday({ memberId, tenant, now: NOW });
        expect(out.workout).toEqual({ available: false, reason: "pt_expired" });
        expect(out.nutrition).toEqual({ available: false, reason: "none" });
        expect(find.mock.calls[0][0]).toMatchObject({ memberId, status: "published" });
        expect(String(find.mock.results[0].value.select.mock.calls[0][0])).not.toContain("draft");

        expect(svc.emptyReason([workoutPlan({ visibleToMember: false, hiddenReason: "coach" })])).toBe("hidden");
        expect(svc.emptyReason([workoutPlan({ endDate: new Date("2026-11-01") })])).toBe("hidden");
        expect(svc.emptyReason([])).toBe("none");
        expect((await svc.activePlan({ find: () => query([draftOnly]) }, memberId, NOW)).plan).toBeNull();
    });

    it("returns only published content, with a signed link to the current custom-exercise picture", async () => {
        const plan = workoutPlan();
        vi.spyOn(WorkoutPlan, "find").mockReturnValue(query([plan]));
        vi.spyOn(NutritionPlan, "find").mockReturnValue(query([]));
        vi.spyOn(WorkoutLog, "findOne").mockReturnValue(query(null));
        const out = await svc.getToday({ memberId, tenant, now: NOW });
        expect(JSON.stringify(out)).not.toContain("DRAFT ONLY");
        expect(out.workout.day.exercises[0].thumbnailUrl).toBe("/media/exercises/fedb/bench/0.webp");
        expect(out.workout.day.exercises[1].thumbnailUrl).toBe(`https://r2.test/${gymId}/x.webp?sig`);

        // A storage problem costs the picture, not the plan.
        storageService.getSignedUrl.mockRejectedValue(new Error("no bucket"));
        const unsigned = await svc.getToday({ memberId, tenant, now: NOW });
        expect(unsigned.workout.day.exercises[1].thumbnailUrl).toBeNull();
    });
});

describe("exercise detail", () => {
    const benchId = oid();
    function planWithIds() {
        const plan = workoutPlan();
        Object.assign(plan.published.days[0].exercises[0], { exerciseKind: "reference", exerciseId: benchId, equipmentLabel: "Bench 2" });
        Object.assign(plan.published.days[0].exercises[1], { exerciseKind: "custom", exerciseId: customId });
        return plan;
    }

    it("returns steps, public photos and the machine picture for an exercise in the plan", async () => {
        vi.spyOn(WorkoutPlan, "find").mockReturnValue(query([planWithIds()]));
        vi.spyOn(ReferenceExercise, "findById").mockReturnValue(query({
            _id: benchId,
            name: { en: "Barbell bench press" },
            primaryMuscle: "chest",
            equipmentType: "barbell",
            equipmentKey: "flat_bench",
            instructions: { en: ["Lie on the bench.", "Lower the bar."], ar: [] },
            cues: { en: ["Elbows at 45°"], ar: [] },
            images: [{ key: "exercises/fedb/bench/0.webp", source: "platform", position: "start" }],
        }));
        vi.spyOn(ReferenceEquipment, "findOne").mockReturnValue(query({ slug: "flat_bench", name: { en: "Flat bench" }, image: { key: "exercises/equipment/flat_bench/0.webp" } }));

        const { exercise } = await svc.getExerciseDetail({ memberId, kind: "reference", id: String(benchId), now: NOW });
        expect(exercise.name.en).toBe("Bench press");
        expect(exercise.instructions.en).toHaveLength(2);
        expect(exercise.cues.en).toEqual(["Elbows at 45°"]);
        expect(exercise.images).toEqual([{ url: "/media/exercises/fedb/bench/0.webp", position: "start" }]);
        expect(exercise.machine).toEqual({ name: { en: "Flat bench", ar: null }, imageUrl: "/media/exercises/equipment/flat_bench/0.webp" });
        expect(exercise.gymMachineLabel).toBe("Bench 2");
    });

    it("signs gym uploads and refuses exercises outside the member's plan", async () => {
        vi.spyOn(WorkoutPlan, "find").mockReturnValue(query([planWithIds()]));
        vi.spyOn(CustomExercise, "findById").mockReturnValue(query(customFly()));
        const { exercise } = await svc.getExerciseDetail({ memberId, kind: "custom", id: String(customId), now: NOW });
        expect(exercise.images).toEqual([{ url: `https://r2.test/${gymId}/x.webp?sig`, position: "demo" }]);
        expect(exercise.machine).toBeNull();

        await expect(svc.getExerciseDetail({ memberId, kind: "reference", id: String(oid()), now: NOW })).rejects.toMatchObject({ status: 404 });
        await expect(svc.getExerciseDetail({ memberId, kind: "custom", id: String(benchId), now: NOW })).rejects.toMatchObject({ status: 404 });
    });

    it("exposes the exercise id in the plan so the app can open the detail", async () => {
        vi.spyOn(WorkoutPlan, "find").mockReturnValue(query([planWithIds()]));
        vi.spyOn(NutritionPlan, "find").mockReturnValue(query([]));
        const out = await svc.getPlans({ memberId, now: NOW });
        expect(out.workout.days[0].exercises[0]).toMatchObject({ exerciseKind: "reference", exerciseId: String(benchId) });
    });
});

describe("weekday resolution", () => {
    it("picks the scheduled workout day, or a rest day with the list to pick from", async () => {
        const plan = workoutPlan();
        vi.spyOn(WorkoutPlan, "find").mockReturnValue(query([plan]));
        vi.spyOn(NutritionPlan, "find").mockReturnValue(query([nutritionPlan()]));
        vi.spyOn(WorkoutLog, "findOne").mockReturnValue(query(null));
        vi.spyOn(NutritionLog, "findOne").mockReturnValue(query(null));

        const thu = await svc.getToday({ memberId, tenant, now: NOW });
        expect(thu.date).toBe("2026-12-10");
        expect(thu.weekday).toBe(4);
        expect(thu.workout.restDay).toBe(false);
        expect(thu.workout.day.key).toBe("a");
        expect(thu.workout.progress).toMatchObject({ setsDone: 0, setsTotal: 4 });
        // training_rest: a scheduled workout makes it a training day, with its own kcal target over the plan's.
        expect(thu.nutrition.dayType.key).toBe("training");
        expect(thu.nutrition.dayType.targets).toMatchObject({ kcal: 2300, proteinG: 150 });
        expect(thu.nutrition.dayType.totals.kcal).toBe(1300);

        const sat = await svc.getToday({ memberId, tenant, date: "2026-12-12", now: NOW });
        expect(sat.workout.restDay).toBe(true);
        expect(sat.workout.day).toBeNull();
        expect(sat.workout.days.map((d) => d.key)).toEqual(["a", "b"]);
        expect(sat.nutrition.dayType.key).toBe("rest");

        const picked = await svc.getToday({ memberId, tenant, date: "2026-12-12", dayKey: "b", now: NOW });
        expect(picked.workout.day.key).toBe("b");
        expect(picked.nutrition.dayType.key).toBe("training");
    });

    it("resolves same and per_weekday modes, and training_rest without a workout plan", () => {
        const plan = (dayMode, dayTypes) => ({ published: { dayMode, dayTypes } });
        expect(svc.nutritionDayTypeFor(plan("same", [{ key: "all" }]), 3).key).toBe("all");
        const week = plan("per_weekday", [{ key: "sat", weekdays: [6] }, { key: "sun", weekdays: [0] }]);
        expect(svc.nutritionDayTypeFor(week, 0).key).toBe("sun");
        expect(svc.nutritionDayTypeFor(week, 2)).toBeNull();
        const tr = plan("training_rest", [{ key: "t1", name: "Training", weekdays: [1, 3] }, { key: "r1", name: "Rest", weekdays: [] }]);
        expect(svc.nutritionDayTypeFor(tr, 3).key).toBe("t1");
        expect(svc.nutritionDayTypeFor(tr, 4).key).toBe("r1");
        expect(svc.nutritionDayTypeFor(tr, 3, { trainingDay: false }).key).toBe("r1");
    });
});

describe("workout log", () => {
    const body = (plan, over = {}) => ({
        planId: String(plan._id),
        planVersion: 2,
        dayKey: "a",
        date: "2026-12-10",
        entries: [],
        ...over,
    });

    it("upserts idempotently and completes when every working set is ticked", async () => {
        const plan = workoutPlan();
        vi.spyOn(WorkoutPlan, "findOne").mockReturnValue(query(plan));
        vi.spyOn(WorkoutLog, "findOne").mockReturnValue(query(null));
        const upsert = vi.spyOn(WorkoutLog, "findOneAndUpdate").mockImplementation((filter, update) =>
            query({ ...filter, ...update.$set })
        );
        const entries = [
            { exerciseIdx: 0, setIdx: 1, done: true, actualReps: 8, actualWeightKg: 60 },
            { exerciseIdx: 0, setIdx: 2, done: true },
            { exerciseIdx: 1, setIdx: 0, done: false },
            { exerciseIdx: 1, setIdx: 0, done: true }, // the later tick wins
        ];
        const out = await svc.saveWorkoutLog({ memberId, tenant, body: body(plan, { entries }), now: NOW });
        const [filter, update, opts] = upsert.mock.calls[0];
        expect(filter).toEqual({ memberId, planId: plan._id, date: "2026-12-10" });
        expect(opts).toMatchObject({ upsert: true });
        expect(update.$set.entries).toHaveLength(3);
        expect(update.$set.completedAt).toEqual(NOW);
        expect(out.progress).toMatchObject({ setsDone: 3, setsTotal: 4 });

        // Replaying the same ticks keeps the first completion time.
        const first = new Date("2026-12-10T08:00:00Z");
        WorkoutLog.findOne.mockReturnValue(query({ completedAt: first }));
        await svc.saveWorkoutLog({ memberId, tenant, body: body(plan, { entries }), now: NOW });
        expect(upsert.mock.calls[1][1].$set.completedAt).toEqual(first);

        await svc.saveWorkoutLog({ memberId, tenant, body: body(plan, { entries: entries.slice(0, 1) }), now: NOW });
        expect(upsert.mock.calls[2][1].$set.completedAt).toBeNull();
    });

    it("rejects bad dates, unknown days, out-of-range indexes and hidden plans", async () => {
        const plan = workoutPlan();
        const findOne = vi.spyOn(WorkoutPlan, "findOne").mockReturnValue(query(plan));
        const upsert = vi.spyOn(WorkoutLog, "findOneAndUpdate");
        const code = (b) => svc.saveWorkoutLog({ memberId, tenant, body: b, now: NOW }).then(() => null, (e) => e.code);

        expect(await code(body(plan, { date: "2026-12-12" }))).toBe("LOG_DATE_IN_FUTURE");
        expect(await code(body(plan, { date: "2026-12-11" }))).not.toBe("LOG_DATE_IN_FUTURE");
        expect(await code(body(plan, { date: "2026-12-02" }))).toBe("LOG_DATE_TOO_OLD");
        expect(await code(body(plan, { dayKey: "zzz" }))).toBe("UNKNOWN_DAY");
        expect(await code(body(plan, { entries: [{ exerciseIdx: 0, setIdx: 3, done: true }] }))).toBe("INDEX_OUT_OF_RANGE");
        expect(await code(body(plan, { entries: [{ exerciseIdx: 5, setIdx: 0, done: true }] }))).toBe("INDEX_OUT_OF_RANGE");
        findOne.mockReturnValue(query({ ...plan, visibleToMember: false }));
        expect(await code(body(plan))).toBe("PLAN_NOT_AVAILABLE");
        findOne.mockReturnValue(query(null));
        expect(await code(body(plan))).toBe("PLAN_NOT_AVAILABLE");
        expect(upsert).not.toHaveBeenCalled();
        // Only the member's own plan is ever looked up.
        expect(findOne.mock.calls[0][0]).toMatchObject({ memberId });
    });

    it("moves ticks from an older version onto the current one instead of refusing them", async () => {
        const plan = workoutPlan();
        plan.published.days[0].exercises.forEach((e, i) => { e.exerciseId = `ex${i}`; });
        const bench = plan.published.days[0].exercises[0];
        // Version 1 had the fly first and the bench second; version 2 swapped them.
        const v1 = { days: [{ key: "a", exercises: [plan.published.days[0].exercises[1], bench] }] };
        vi.spyOn(WorkoutPlan, "findOne").mockReturnValue(query(plan));
        vi.spyOn(CoachingPlanVersion, "findOne").mockReturnValue(query({ content: v1 }));
        vi.spyOn(WorkoutLog, "findOne").mockReturnValue(query(null));
        const upsert = vi.spyOn(WorkoutLog, "findOneAndUpdate").mockImplementation((filter, update) => query({ ...filter, ...update.$set }));
        const res = await svc.saveWorkoutLog({
            memberId,
            tenant,
            body: body(plan, { planVersion: 1, entries: [{ exerciseIdx: 1, setIdx: 2, done: true }, { exerciseIdx: 0, setIdx: 4, done: true }] }),
            now: NOW,
        });
        // Bench (old index 1) is index 0 now; the set that no longer exists is dropped and counted.
        expect(upsert.mock.calls[0][1].$set.entries).toEqual([expect.objectContaining({ exerciseIdx: 0, setIdx: 2 })]);
        expect(upsert.mock.calls[0][1].$set.planVersion).toBe(2);
        expect(res.adjusted).toEqual({ fromVersion: 1, dropped: 1, dayRemoved: false });
    });

    it("without a stored copy of the old version, keeps the ticks that still fit", async () => {
        const plan = workoutPlan();
        vi.spyOn(WorkoutPlan, "findOne").mockReturnValue(query(plan));
        vi.spyOn(CoachingPlanVersion, "findOne").mockReturnValue(query(null));
        vi.spyOn(WorkoutLog, "findOne").mockReturnValue(query(null));
        const upsert = vi.spyOn(WorkoutLog, "findOneAndUpdate").mockImplementation((filter, update) => query({ ...filter, ...update.$set }));
        const res = await svc.saveWorkoutLog({
            memberId,
            tenant,
            body: body(plan, { planVersion: 1, entries: [{ exerciseIdx: 0, setIdx: 1, done: true }, { exerciseIdx: 9, setIdx: 0, done: true }] }),
            now: NOW,
        });
        expect(upsert.mock.calls[0][1].$set.entries).toHaveLength(1);
        expect(res.adjusted).toMatchObject({ dropped: 1 });
    });

    it("validates the request body", () => {
        expect(workoutLogSchema.safeParse({ planId: "x", planVersion: 1, dayKey: "a", date: "2026-12-10", entries: [] }).success).toBe(false);
        expect(workoutLogSchema.safeParse({ planId: String(oid()), planVersion: 1, dayKey: "a", date: "2026-13-40", entries: [] }).success).toBe(false);
        expect(workoutLogSchema.safeParse({ planId: String(oid()), planVersion: 1, dayKey: "a", date: "2026-12-10", entries: [{ exerciseIdx: -1, setIdx: 0 }] }).success).toBe(false);
    });

    it("answers 400 from the controller on a bad body", async () => {
        const res = mockRes();
        await ctrl.putWorkoutLog({ body: { planId: "nope" }, memberAuth: { memberId: String(memberId) }, tenant }, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json.mock.calls[0][0].code).toBe("VALIDATION_ERROR");
    });
});

describe("nutrition log", () => {
    it("upserts meal and item ticks and totals what was eaten", async () => {
        const plan = nutritionPlan();
        vi.spyOn(NutritionPlan, "findOne").mockReturnValue(query(plan));
        const upsert = vi.spyOn(NutritionLog, "findOneAndUpdate").mockImplementation((filter, update) =>
            query({ ...filter, ...update.$set })
        );
        const out = await svc.saveNutritionLog({
            memberId,
            tenant,
            now: NOW,
            body: { planId: String(plan._id), planVersion: 1, dayTypeKey: "training", date: "2026-12-10", meals: [{ mealIdx: 0, done: false, itemsDone: [1, 1] }, { mealIdx: 1, done: true, itemsDone: [] }] },
        });
        expect(upsert.mock.calls[0][0]).toEqual({ memberId, planId: plan._id, date: "2026-12-10" });
        expect(upsert.mock.calls[0][1].$set.meals[0].itemsDone).toEqual([1]);
        expect(out.progress).toMatchObject({ mealsDone: 1, mealsTotal: 2 });
        expect(out.progress.totals.kcal).toBe(900);
        expect(out.progress.targets.kcal).toBe(2300);
    });

    it("rejects meals and items out of range", async () => {
        const plan = nutritionPlan();
        vi.spyOn(NutritionPlan, "findOne").mockReturnValue(query(plan));
        const run = (meals, dayTypeKey = "rest") =>
            svc.saveNutritionLog({ memberId, tenant, now: NOW, body: { planId: String(plan._id), planVersion: 1, dayTypeKey, date: "2026-12-10", meals } }).then(() => null, (e) => e.code);
        expect(await run([{ mealIdx: 1, done: true, itemsDone: [] }])).toBe("INDEX_OUT_OF_RANGE");
        expect(await run([{ mealIdx: 0, done: false, itemsDone: [3] }])).toBe("INDEX_OUT_OF_RANGE");
        expect(await run([], "nope")).toBe("UNKNOWN_DAY_TYPE");
        expect(nutritionLogSchema.safeParse({ planId: String(oid()), planVersion: 0, dayTypeKey: "a", date: "2026-12-10", meals: [] }).success).toBe(false);
    });
});

describe("history", () => {
    it("counts per-day adherence and the streak, scoped to the member", async () => {
        const plan = workoutPlan();
        const nPlan = nutritionPlan();
        const wFind = vi.spyOn(WorkoutLog, "find").mockReturnValue(query([
            { planId: plan._id, dayKey: "a", date: "2026-12-10", entries: [{ exerciseIdx: 0, setIdx: 0, done: true }], completedAt: null },
            { planId: plan._id, dayKey: "b", date: "2026-12-08", entries: [{ exerciseIdx: 0, setIdx: 0, done: true }], completedAt: NOW },
        ]));
        vi.spyOn(NutritionLog, "find").mockReturnValue(query([
            { planId: nPlan._id, dayTypeKey: "rest", date: "2026-12-09", meals: [{ mealIdx: 0, done: true }] },
        ]));
        vi.spyOn(WorkoutPlan, "find").mockReturnValue(query([plan]));
        vi.spyOn(NutritionPlan, "find").mockReturnValue(query([nPlan]));

        const out = await svc.getHistory({ memberId, tenant, now: NOW });
        expect(out.from).toBe("2026-11-11");
        expect(out.to).toBe("2026-12-10");
        expect(wFind.mock.calls[0][0]).toMatchObject({ memberId });
        expect(out.days.map((d) => d.date)).toEqual(["2026-12-08", "2026-12-09", "2026-12-10"]);
        expect(out.days[2].workout).toMatchObject({ setsDone: 1, setsTotal: 4, completed: false });
        expect(out.days[1].nutrition).toMatchObject({ mealsDone: 1, mealsTotal: 1 });
        expect(out.streak).toBe(3);
        await expect(svc.getHistory({ memberId, tenant, from: "2026-01-01", to: "2026-12-10", now: NOW })).rejects.toMatchObject({ code: "RANGE_TOO_LONG" });
    });
});

describe("measurements", () => {
    it("self-logs an entry as the member and notifies the coach", async () => {
        const create = vi.spyOn(BodyMeasurement, "create").mockImplementation(async (doc) => ({ _id: oid(), createdAt: NOW, ...doc }));
        const member = { _id: memberId, name: "Sara", current_couch: oid() };
        vi.spyOn(Member, "findById").mockReturnValue(query(member));
        const notify = vi.spyOn(coachingNotify, "measurementRecorded").mockResolvedValue();

        const out = await svc.recordMeasurement({ memberId, body: { weightKg: 80.5, bodyFatPct: 22 }, now: NOW });
        expect(create.mock.calls[0][0]).toMatchObject({ memberId, weightKg: 80.5, bodyFatPct: 22, recordedBy: { kind: "member" } });
        expect(out).toMatchObject({ weightKg: 80.5, recordedBy: "member", canDelete: true });
        await new Promise((r) => setTimeout(r, 0));
        expect(notify).toHaveBeenCalledOnce();
        expect(notify.mock.calls[0][0]).toMatchObject({ member });
    });

    it("never fails the request when the notification fails", async () => {
        vi.spyOn(BodyMeasurement, "create").mockImplementation(async (doc) => ({ _id: oid(), ...doc }));
        vi.spyOn(Member, "findById").mockReturnValue(query({ _id: memberId }));
        vi.spyOn(coachingNotify, "measurementRecorded").mockRejectedValue(new Error("boom"));
        await expect(svc.recordMeasurement({ memberId, body: { weightKg: 70 }, now: NOW })).resolves.toMatchObject({ weightKg: 70 });
    });

    it("requires weight and refuses future dates", async () => {
        expect(measurementSchema.safeParse({ bodyFatPct: 20 }).success).toBe(false);
        expect(measurementSchema.safeParse({ weightKg: 10 }).success).toBe(false);
        await expect(svc.recordMeasurement({ memberId, body: { weightKg: 70, measuredAt: new Date("2026-12-20") }, now: NOW })).rejects.toMatchObject({ code: "MEASURED_IN_FUTURE" });
    });

    it("lists own entries newest first with deltas", async () => {
        const find = vi.spyOn(BodyMeasurement, "find").mockReturnValue(query([
            { _id: oid(), measuredAt: new Date("2026-12-09"), createdAt: new Date("2026-12-09T20:00:00Z"), recordedBy: { kind: "member" }, weightKg: 79, bodyFatPct: 21 },
            { _id: oid(), measuredAt: new Date("2026-11-01"), createdAt: new Date("2026-11-01"), recordedBy: { kind: "staff" }, weightKg: 82, bodyFatPct: 24 },
        ]));
        const out = await svc.listMeasurements({ memberId, now: NOW });
        expect(find.mock.calls[0][0]).toEqual({ memberId, deletedAt: null });
        expect(out.items[0].deltas.weightKg).toBe(-3);
        expect(out.items[0].canDelete).toBe(true);
        expect(out.items[1].canDelete).toBe(false);
        expect(out.items[1].deltas.weightKg).toBeNull();
        expect(out.sinceFirst.bodyFatPct).toBe(-3);
    });

    it("deletes only own member-recorded entries within 24 hours", async () => {
        const findOne = vi.spyOn(BodyMeasurement, "findOne");
        const update = vi.spyOn(BodyMeasurement, "updateOne").mockReturnValue(query({}));
        const del = (row) => {
            findOne.mockReturnValueOnce(query(row));
            return svc.deleteMeasurement({ memberId, id: String(oid()), now: NOW }).then((r) => r, (e) => e.code);
        };
        expect(await del(null)).toBe("MEASUREMENT_NOT_FOUND");
        expect(await del({ _id: oid(), recordedBy: { kind: "staff" }, createdAt: NOW })).toBe("MEASUREMENT_NOT_OWN");
        expect(await del({ _id: oid(), recordedBy: { kind: "member" }, createdAt: new Date("2026-12-09T09:00:00Z") })).toBe("MEASUREMENT_LOCKED");
        expect(update).not.toHaveBeenCalled();
        expect(await del({ _id: oid(), recordedBy: { kind: "member" }, createdAt: new Date("2026-12-10T08:00:00Z") })).toMatchObject({ deleted: true });
        expect(update.mock.calls[0][1]).toEqual({ $set: { deletedAt: NOW } });
        expect(findOne.mock.calls[0][0]).toMatchObject({ memberId, deletedAt: null });
    });
});

describe("attachMeasurementScan", () => {
    afterEach(() => vi.restoreAllMocks());

    it("stores the printout on the member's own entry only and replaces an older one", async () => {
        const memberId = oid();
        const tenantId = String(oid());
        const persist = vi.spyOn(storageService, "persistUpload").mockResolvedValue("new-key.pdf");
        const remove = vi.spyOn(storageService, "deleteFile").mockResolvedValue();
        const findOne = vi.spyOn(BodyMeasurement, "findOne");
        const attach = (row) => {
            findOne.mockReturnValueOnce(query(row));
            return svc.attachMeasurementScan({ memberId, id: String(oid()), file: {}, tenantId }).then((r) => r, (e) => e.code);
        };

        expect(await attach(null)).toBe("MEASUREMENT_NOT_FOUND");
        expect(await attach({ recordedBy: { kind: "staff" } })).toBe("MEASUREMENT_NOT_OWN");
        expect(persist).not.toHaveBeenCalled();

        const row = { _id: oid(), recordedBy: { kind: "member" }, photoKey: "old-key.jpg", save: vi.fn().mockResolvedValue() };
        expect(await attach(row)).toMatchObject({ hasPhoto: true });
        expect(row.photoKey).toBe("new-key.pdf");
        expect(remove).toHaveBeenCalledWith(tenantId, "old-key.jpg");
        expect(findOne.mock.calls[0][0]).toMatchObject({ memberId, deletedAt: null });
    });

    it("removes the new file again when saving the entry fails", async () => {
        vi.spyOn(storageService, "persistUpload").mockResolvedValue("new-key.jpg");
        const remove = vi.spyOn(storageService, "deleteFile").mockResolvedValue();
        const row = { _id: oid(), recordedBy: { kind: "member" }, photoKey: null, save: vi.fn().mockRejectedValue(new Error("db down")) };
        vi.spyOn(BodyMeasurement, "findOne").mockReturnValue(query(row));
        await expect(svc.attachMeasurementScan({ memberId: oid(), id: String(oid()), file: {}, tenantId: "t" })).rejects.toThrow("db down");
        expect(remove).toHaveBeenCalledWith("t", "new-key.jpg");
    });
});

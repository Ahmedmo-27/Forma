import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const requireCjs = createRequire(import.meta.url);
// The same module instances the service requires, so spies reach them.
const workoutPlans = requireCjs("../services/coaching/workoutPlans");
const schemas = requireCjs("../validation/workoutPlanSchemas");
const WorkoutPlan = requireCjs("../models/WorkoutPlan");
const WorkoutTemplate = requireCjs("../models/WorkoutTemplate");
const ReferenceExercise = requireCjs("../models/ReferenceExercise");
const CustomExercise = requireCjs("../models/CustomExercise");
const MaintenanceItem = requireCjs("../models/MaintenanceItem");
const Member = requireCjs("../models/Member");
const Tenant = requireCjs("../models/Tenant");
const audit = requireCjs("../utils/audit");

const id = (n) => `64b0000000000000000${String(n).padStart(5, "0")}`;
const COACH_ID = id(1);
const OTHER_COACH = id(2);
const MEMBER_ID = id(10);
const OTHER_MEMBER = id(11);
const PLAN_ID = id(20);
const OLD_PLAN_ID = id(21);
const BENCH = id(30);
const SQUAT = id(31);
const OLD_CURL = id(32);
const MY_CUSTOM = id(33);
const MACHINE = id(40);
const TEMPLATE_ID = id(50);

const coach = { id: COACH_ID, role: "Coach", tenantId: id(99) };
const day = (offset) => new Date(Date.now() + offset * 86400000);

const memberWith = (pt, extra = {}) => ({
    _id: MEMBER_ID, name: "Mona", current_couch: COACH_ID,
    pt_subscriptions: pt ? [{ _id: id(60), startDate: day(-10), endDate: day(20) }] : [],
    ...extra,
});

const library = {
    reference: [
        { _id: BENCH, name: { en: "Bench press", ar: "بنش برس" }, primaryMuscle: "chest", trackingType: "reps_weight", images: [{ key: "platform/exercises/bench.jpg", source: "platform" }], archived: false },
        { _id: SQUAT, name: { en: "Back squat", ar: "سكوات" }, primaryMuscle: "quads", trackingType: "reps_weight", images: [], archived: false },
        { _id: OLD_CURL, name: { en: "Old curl (new name)", ar: null }, primaryMuscle: "biceps", trackingType: "reps_weight", images: [], archived: true },
    ],
    custom: [{ _id: MY_CUSTOM, name: { en: "Gym plank", ar: "بلانك" }, primaryMuscle: "abs", trackingType: "time", images: [{ key: "plank.jpg", source: "upload" }], archived: false }],
};

const query = (rows) => ({ select: () => ({ lean: async () => rows }) });
const byIds = (rows) => (filter) => query(rows.filter((r) => filter._id.$in.map(String).includes(String(r._id))));

function makePlan(extra = {}) {
    const plan = new WorkoutPlan({
        _id: PLAN_ID, tenantId: coach.tenantId, memberId: MEMBER_ID, coachId: COACH_ID, title: "Block 1", createdBy: COACH_ID,
        draft: { goal: "strength", days: [] }, ...extra,
    });
    vi.spyOn(plan, "save").mockImplementation(async function save() { return this; });
    return plan;
}

function setup({ pt = true, plans = {}, member = {}, machines = [{ _id: MACHINE, title: "Leg press #2", active: true }] } = {}) {
    vi.spyOn(Member, "findById").mockReturnValue({ select: () => ({ lean: async () => memberWith(pt, member) }) });
    vi.spyOn(Tenant, "findById").mockReturnValue({ select: () => ({ lean: async () => ({ settings: { coaching: {} } }) }) });
    vi.spyOn(WorkoutPlan, "findById").mockImplementation(async (planId) => plans[String(planId)] || null);
    vi.spyOn(ReferenceExercise, "find").mockImplementation(byIds(library.reference));
    vi.spyOn(CustomExercise, "find").mockImplementation(byIds(library.custom));
    vi.spyOn(MaintenanceItem, "find").mockImplementation(byIds(machines));
    vi.spyOn(audit, "writeAudit").mockResolvedValue(null);
}

const row = (exerciseId, extra = {}) => ({ exerciseKind: "reference", exerciseId, sets: [{ type: "working", reps: 8 }], ...extra });
const content = (days) => schemas.workoutContentSchema.parse({ goal: "strength", days });

afterEach(() => vi.restoreAllMocks());

describe("workout plan validation limits", () => {
    const ex = { exerciseKind: "reference", exerciseId: BENCH };

    it("allows at most 7 days, 20 exercises a day and 12 sets an exercise", () => {
        const days = (n) => Array.from({ length: n }, (_, i) => ({ name: `Day ${i + 1}` }));
        expect(schemas.workoutContentSchema.safeParse({ days: days(7) }).success).toBe(true);
        expect(schemas.workoutContentSchema.safeParse({ days: days(8) }).success).toBe(false);
        const exercises = (n) => [{ name: "A", exercises: Array.from({ length: n }, () => ex) }];
        expect(schemas.workoutContentSchema.safeParse({ days: exercises(20) }).success).toBe(true);
        expect(schemas.workoutContentSchema.safeParse({ days: exercises(21) }).success).toBe(false);
        const sets = (n) => [{ name: "A", exercises: [{ ...ex, sets: Array.from({ length: n }, () => ({ reps: 10 })) }] }];
        expect(schemas.workoutContentSchema.safeParse({ days: sets(12) }).success).toBe(true);
        expect(schemas.workoutContentSchema.safeParse({ days: sets(13) }).success).toBe(false);
    });

    it("refuses bad ranges, RPE, superset labels, duplicate day keys and reversed dates", () => {
        const one = (extra, set = {}) => schemas.workoutContentSchema.safeParse({ days: [{ name: "A", exercises: [{ ...ex, ...extra, sets: [{ reps: 8, ...set }] }] }] }).success;
        expect(one({}, { repsMax: 12 })).toBe(true);
        expect(one({}, { repsMax: 6 })).toBe(false);
        expect(one({}, { targetRpe: 11 })).toBe(false);
        expect(one({ supersetGroup: "A1" })).toBe(false);
        expect(one({ exerciseId: "nope" })).toBe(false);
        expect(schemas.workoutContentSchema.safeParse({ days: [{ key: "a", name: "A" }, { key: "a", name: "B" }] }).success).toBe(false);
        expect(schemas.workoutPlanUpdateSchema.safeParse({ startDate: "2026-12-10", endDate: "2026-12-01" }).success).toBe(false);
        expect(schemas.workoutPlanCreateSchema.safeParse({ memberId: MEMBER_ID, title: "T", fromTemplateId: TEMPLATE_ID, copyFromPlanId: PLAN_ID }).success).toBe(false);
    });
});

describe("saving a draft", () => {
    it("snapshots each exercise from the library, labels machines and gives days keys", async () => {
        const plan = makePlan();
        setup({ plans: { [PLAN_ID]: plan } });
        const body = schemas.workoutPlanUpdateSchema.parse({
            title: "Block 1b",
            draft: {
                goal: "strength",
                days: [{
                    name: "Push", weekdays: [3, 1], exercises: [
                        row(BENCH, { equipmentId: MACHINE, supersetGroup: "a", restSec: 90 }),
                        { exerciseKind: "custom", exerciseId: MY_CUSTOM, sets: [{ durationSec: 45 }] },
                    ],
                }],
            },
        });
        const out = await workoutPlans.updateWorkoutPlan(coach, PLAN_ID, body);
        const [bench, plank] = out.plan.draft.days[0].exercises;
        expect(out.plan.title).toBe("Block 1b");
        expect(out.plan.draft.days[0].key).toMatch(/^d[0-9a-f]{8}$/);
        expect(out.plan.draft.days[0].weekdays).toEqual([1, 3]);
        expect(bench).toMatchObject({
            nameSnapshot: { en: "Bench press", ar: "بنش برس" }, primaryMuscle: "chest", trackingType: "reps_weight",
            equipmentLabel: "Leg press #2", supersetGroup: "A", restSec: 90,
        });
        expect(plank.thumbnailUrl).toBe(`/api/exercises/custom/${MY_CUSTOM}/images/plank.jpg`);
        expect(plank).toMatchObject({ exerciseKind: "custom", nameSnapshot: { en: "Gym plank" }, trackingType: "time" });
        expect(plank.sets[0].durationSec).toBe(45);
        expect(plan.hasUnpublishedChanges).toBe(true);
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "coaching_plan_updated", meta: expect.objectContaining({ fields: ["title", "draft"] }) }));
    });

    it("keeps the stored snapshot of an exercise that was archived since, but refuses it as a new row", async () => {
        const plan = makePlan({ draft: { goal: "strength", days: [{ key: "a", name: "Arms", exercises: [{ ...row(OLD_CURL), nameSnapshot: { en: "Curl", ar: "كيرل" }, primaryMuscle: "biceps" }] }] } });
        setup({ plans: { [PLAN_ID]: plan } });
        const out = await workoutPlans.updateWorkoutPlan(coach, PLAN_ID, { draft: content([{ key: "a", name: "Arms", exercises: [row(OLD_CURL, { sets: [{ reps: 12 }] })] }]) });
        expect(out.plan.draft.days[0].exercises[0].nameSnapshot).toEqual({ en: "Curl", ar: "كيرل" });
        expect(out.plan.draft.days[0].exercises[0].sets[0].reps).toBe(12);

        const fresh = makePlan();
        vi.mocked(WorkoutPlan.findById).mockResolvedValue(fresh);
        await expect(workoutPlans.updateWorkoutPlan(coach, PLAN_ID, { draft: content([{ name: "Arms", exercises: [row(OLD_CURL)] }]) }))
            .rejects.toMatchObject({ status: 400, code: "WORKOUT_UNKNOWN_EXERCISE" });
        await expect(workoutPlans.updateWorkoutPlan(coach, PLAN_ID, { draft: content([{ name: "X", exercises: [row(id(77))] }]) }))
            .rejects.toMatchObject({ status: 400, code: "WORKOUT_UNKNOWN_EXERCISE" });
        expect(fresh.save).not.toHaveBeenCalled();
    });

    it("refuses a machine that isn't in this gym", async () => {
        setup({ plans: { [PLAN_ID]: makePlan() }, machines: [] });
        await expect(workoutPlans.updateWorkoutPlan(coach, PLAN_ID, { draft: content([{ name: "Legs", exercises: [row(SQUAT, { equipmentId: MACHINE })] }]) }))
            .rejects.toMatchObject({ status: 400, code: "WORKOUT_UNKNOWN_MACHINE" });
    });
});

describe("access", () => {
    it("refuses another coach's client, a member without an active PT period, and view-only roles", async () => {
        setup({ plans: { [PLAN_ID]: makePlan() } });
        await expect(workoutPlans.updateWorkoutPlan({ ...coach, id: OTHER_COACH }, PLAN_ID, { title: "X" })).rejects.toMatchObject({ status: 403, code: "COACHING_NOT_ASSIGNED_COACH" });
        await expect(workoutPlans.getWorkoutPlan({ ...coach, id: OTHER_COACH }, PLAN_ID)).rejects.toMatchObject({ status: 403 });
        await expect(workoutPlans.createWorkoutPlan({ ...coach, role: "Owner" }, { memberId: MEMBER_ID, title: "T" })).rejects.toMatchObject({ status: 403 });
        vi.restoreAllMocks();

        setup({ pt: false, plans: { [PLAN_ID]: makePlan() } });
        await expect(workoutPlans.updateWorkoutPlan(coach, PLAN_ID, { title: "X" })).rejects.toMatchObject({ status: 403, code: "COACHING_NO_ACTIVE_PT" });
        await expect(workoutPlans.createWorkoutPlan(coach, { memberId: MEMBER_ID, title: "T" })).rejects.toMatchObject({ status: 403, code: "COACHING_NO_ACTIVE_PT" });
        // Reading the plan is still fine, read-only.
        const out = await workoutPlans.getWorkoutPlan(coach, PLAN_ID);
        expect(out.access).toMatchObject({ canEdit: false, reason: "no_active_pt" });
        expect(out.plan.canEdit).toBe(false);
    });

    it("refuses edits to an archived plan", async () => {
        setup({ plans: { [PLAN_ID]: makePlan({ status: "archived" }) } });
        await expect(workoutPlans.updateWorkoutPlan(coach, PLAN_ID, { title: "X" })).rejects.toMatchObject({ status: 409 });
    });
});

describe("creating a plan", () => {
    function captureCreated() {
        const created = {};
        vi.spyOn(WorkoutPlan.prototype, "save").mockImplementation(async function save() {
            created.plan = this;
            vi.spyOn(this, "save").mockResolvedValue(this);
            return this;
        });
        const base = vi.mocked(WorkoutPlan.findById).getMockImplementation();
        vi.mocked(WorkoutPlan.findById).mockImplementation(async (planId) => (created.plan && String(created.plan._id) === String(planId) ? created.plan : base(planId)));
        return created;
    }

    it("copies the member's previous plan with new row ids, defaulting to the PT period's dates", async () => {
        const old = makePlan({ _id: OLD_PLAN_ID, status: "archived", draft: { goal: "hypertrophy", days: [{ key: "a", name: "Push", weekdays: [1], exercises: [{ ...row(BENCH), nameSnapshot: { en: "Bench press" }, sets: [{ reps: 8, targetWeightKg: 60 }] }] }] } });
        setup({ plans: { [OLD_PLAN_ID]: old } });
        const created = captureCreated();
        const out = await workoutPlans.createWorkoutPlan(coach, { memberId: MEMBER_ID, title: "Block 2", copyFromPlanId: OLD_PLAN_ID });
        expect(out.plan).toMatchObject({ title: "Block 2", status: "draft", goal: "hypertrophy" });
        expect(out.plan.draft.days[0].exercises[0]).toMatchObject({ nameSnapshot: { en: "Bench press" }, sets: [expect.objectContaining({ targetWeightKg: 60 })] });
        expect(out.plan.draft.days[0].exercises[0].id).not.toBe(String(old.draft.days[0].exercises[0]._id));
        expect(String(created.plan.ptSubscriptionId)).toBe(id(60));
        expect(created.plan.endDate).toBeInstanceOf(Date);
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "coaching_plan_created" }));
    });

    it("refuses to copy another member's plan", async () => {
        setup({ plans: { [OLD_PLAN_ID]: makePlan({ _id: OLD_PLAN_ID, memberId: OTHER_MEMBER }) } });
        // The other member's plan resolves to the same (stubbed) member record for access; the member check still refuses.
        await expect(workoutPlans.createWorkoutPlan(coach, { memberId: MEMBER_ID, title: "B", copyFromPlanId: OLD_PLAN_ID }))
            .rejects.toMatchObject({ status: 400, code: "WORKOUT_COPY_OTHER_MEMBER" });
    });

    it("starts from a gym template, with the goal given or the template's", async () => {
        setup();
        const created = captureCreated();
        vi.spyOn(WorkoutTemplate, "findById").mockReturnValue({
            lean: async () => ({ _id: TEMPLATE_ID, name: "PPL", goal: "hypertrophy", days: [{ key: "p", name: "Push", exercises: [{ ...row(BENCH), _id: id(70), nameSnapshot: { en: "Bench press" } }] }] }),
        });
        const out = await workoutPlans.createWorkoutPlan(coach, { memberId: MEMBER_ID, title: "PPL for Mona", goal: "strength", fromTemplateId: TEMPLATE_ID });
        expect(out.plan.goal).toBe("strength");
        expect(out.plan.draft.days[0]).toMatchObject({ key: "p", name: "Push" });
        expect(String(created.plan.draft.days[0].exercises[0]._id)).not.toBe(id(70));
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ meta: expect.objectContaining({ fromTemplateId: TEMPLATE_ID }) }));
    });
});

describe("templates", () => {
    it("saves a plan's draft as a gym template", async () => {
        const plan = makePlan({ draft: { goal: "strength", days: [{ key: "a", name: "Full body", exercises: [{ ...row(SQUAT), nameSnapshot: { en: "Back squat" } }] }] } });
        setup({ plans: { [PLAN_ID]: plan } });
        const create = vi.spyOn(WorkoutTemplate, "create").mockImplementation(async (doc) => ({ _id: TEMPLATE_ID, ...doc }));
        const out = await workoutPlans.saveTemplate(coach, { planId: PLAN_ID, name: "Beginner full body" });
        expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: "Beginner full body", goal: "strength", createdBy: COACH_ID }));
        expect(create.mock.calls[0][0].days[0].exercises[0]).not.toHaveProperty("_id");
        expect(out.template).toMatchObject({ name: "Beginner full body", dayCount: 1, exerciseCount: 1, canDelete: true });
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "coaching_template_saved" }));
    });

    it("refuses an empty plan, and another coach's client", async () => {
        setup({ plans: { [PLAN_ID]: makePlan() } });
        await expect(workoutPlans.saveTemplate(coach, { planId: PLAN_ID, name: "Empty" })).rejects.toMatchObject({ status: 400, code: "WORKOUT_TEMPLATE_EMPTY" });
        await expect(workoutPlans.saveTemplate({ ...coach, id: OTHER_COACH }, { planId: PLAN_ID, name: "X" })).rejects.toMatchObject({ status: 403 });
    });

    it("lets only the creator or a Head Coach delete a template", async () => {
        vi.spyOn(WorkoutTemplate, "findById").mockReturnValue({ select: () => ({ lean: async () => ({ _id: TEMPLATE_ID, name: "PPL", createdBy: COACH_ID }) }) });
        const del = vi.spyOn(WorkoutTemplate, "deleteOne").mockResolvedValue({ deletedCount: 1 });
        await expect(workoutPlans.deleteTemplate({ ...coach, id: OTHER_COACH }, TEMPLATE_ID)).rejects.toMatchObject({ status: 403 });
        expect(del).not.toHaveBeenCalled();
        await workoutPlans.deleteTemplate({ ...coach, id: OTHER_COACH, role: "Head Coach" }, TEMPLATE_ID);
        await workoutPlans.deleteTemplate(coach, TEMPLATE_ID);
        expect(del).toHaveBeenCalledTimes(2);
    });

    it("lists the gym's templates with counts", async () => {
        vi.spyOn(WorkoutTemplate, "find").mockReturnValue({
            select: () => ({ populate: () => ({ sort: () => ({ limit: () => ({ lean: async () => [
                { _id: TEMPLATE_ID, name: "PPL", goal: "hypertrophy", createdBy: { _id: OTHER_COACH, name: "Omar" }, days: [{ name: "Push", exercises: [{}, {}] }, { name: "Pull", exercises: [{}] }] },
            ] }) }) }) }),
        });
        const { templates } = await workoutPlans.listTemplates(coach);
        expect(templates[0]).toMatchObject({ name: "PPL", dayCount: 2, exerciseCount: 3, dayNames: ["Push", "Pull"], createdByName: "Omar", canDelete: false });
    });
});

describe("WorkoutTemplate model", () => {
    it("is tenant scoped and every index leads with tenantId", () => {
        expect(WorkoutTemplate.schema.path("tenantId")).toBeTruthy();
        for (const [fields] of WorkoutTemplate.schema.indexes()) expect(Object.keys(fields)[0]).toBe("tenantId");
    });
});

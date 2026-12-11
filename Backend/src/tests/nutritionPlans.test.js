import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import path from "path";

const requireCjs = createRequire(import.meta.url);
// The same module instances the service requires, so spies reach them.
const service = requireCjs("../services/coaching/nutritionPlans");
const NutritionPlan = requireCjs("../models/NutritionPlan");
const NutritionTemplate = requireCjs("../models/NutritionTemplate");
const ReferenceFood = requireCjs("../models/ReferenceFood");
const CustomFood = requireCjs("../models/CustomFood");
const BodyMeasurement = requireCjs("../models/BodyMeasurement");
const Member = requireCjs("../models/Member");
const Tenant = requireCjs("../models/Tenant");
const audit = requireCjs("../utils/audit");
const schemas = requireCjs("../validation/nutritionPlanSchemas");

const id = (n) => `64b0000000000000000${String(n).padStart(5, "0")}`;
const COACH_ID = id(1);
const OTHER_COACH = id(2);
const MEMBER_ID = id(10);
const OTHER_MEMBER = id(11);
const PLAN_ID = id(20);
const RICE = id(30);
const CHICKEN = id(31);
const MY_FOOD = id(32);
const TENANT = id(99);

const coach = { id: COACH_ID, role: "Coach", tenantId: TENANT };
const owner = { id: id(3), role: "Owner", tenantId: TENANT };
const day = (offset) => new Date(Date.now() + offset * 86400000);

const foods = {
    [RICE]: { _id: RICE, name: { en: "Rice, cooked", ar: "أرز مطبوخ" }, per100g: { kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, fiber: 0.4 }, servings: [{ label: { en: "cup", ar: "كوب" }, grams: 158 }] },
    [CHICKEN]: { _id: CHICKEN, name: { en: "Chicken breast", ar: null }, per100g: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 }, servings: [] },
    [MY_FOOD]: { _id: MY_FOOD, name: { en: null, ar: "فول" }, per100g: { kcal: 110, protein: 7, carbs: 15, fat: 2, fiber: 5 }, servings: [{ label: { en: "plate", ar: "طبق" }, grams: 250 }] },
};

function findMock(list) {
    return vi.fn((filter) => {
        const ids = filter._id.$in.map(String);
        return { select: () => ({ lean: async () => list.filter((f) => ids.includes(String(f._id))) }) };
    });
}

function fakePlan(extra = {}) {
    return {
        _id: PLAN_ID, memberId: MEMBER_ID, title: "Cut", status: "draft", version: 0, visibleToMember: true,
        draft: { goal: "fat_loss", targets: { kcal: 2000 }, tolerancePct: 5, dayMode: "same", dayTypes: [{ key: "all", name: "Every day", weekdays: [], meals: [] }] },
        published: null,
        save: vi.fn(async function save() { return this; }), markModified: vi.fn(), ...extra,
    };
}

function setup({ pt = true, plan = fakePlan(), currentCoach = COACH_ID } = {}) {
    const member = {
        _id: MEMBER_ID, name: "Mona", current_couch: currentCoach, gender: "female", birthdate: new Date(1996, 0, 1),
        pt_subscriptions: pt ? [{ _id: id(40), startDate: day(-10), endDate: day(20) }] : [],
    };
    vi.spyOn(Member, "findById").mockReturnValue({ select: () => ({ lean: async () => member }) });
    vi.spyOn(Tenant, "findById").mockReturnValue({ select: () => ({ lean: async () => ({ settings: {} }) }) });
    vi.spyOn(NutritionPlan, "findById").mockResolvedValue(plan);
    vi.spyOn(ReferenceFood, "find").mockImplementation(findMock([foods[RICE], foods[CHICKEN]]));
    vi.spyOn(CustomFood, "find").mockImplementation(findMock([foods[MY_FOOD]]));
    vi.spyOn(audit, "writeAudit").mockResolvedValue(null);
    return plan;
}

const item = (foodKind, foodId, quantity, unitLabel = "g", extra = {}) => ({ foodKind, foodId, quantity, unitLabel, ...extra });
const dayTypes = (items) => [{ key: "all", name: "Every day", weekdays: [], meals: [{ name: "Lunch", items }] }];
const parseDraft = (draft) => schemas.updateNutritionPlanSchema.parse({ draft }).draft;

afterEach(() => vi.restoreAllMocks());

describe("item recompute (server-side snapshot rule)", () => {
    it("snapshots new items from the food and computes grams and nutrients", async () => {
        const plan = setup();
        const draft = parseDraft({
            dayMode: "same",
            dayTypes: dayTypes([
                item("reference", RICE, 1, "cup", { alternatives: [item("custom", MY_FOOD, 1, "طبق")] }),
                item("reference", CHICKEN, 150, "g"),
            ]),
        });
        const res = await service.updateNutritionPlan(coach, PLAN_ID, { draft });
        const [rice, chicken] = plan.draft.dayTypes[0].meals[0].items;
        expect(rice).toMatchObject({ nameSnapshot: { en: "Rice, cooked", ar: "أرز مطبوخ" }, unitLabel: "cup", grams: 158, kcal: 205, proteinG: 4.3, carbsG: 44.2 });
        expect(rice.per100gSnapshot.kcal).toBe(130);
        expect(rice.alternatives[0]).toMatchObject({ foodKind: "custom", grams: 250, kcal: 275, fiberG: 12.5, nameSnapshot: { ar: "فول" } });
        expect(chicken).toMatchObject({ grams: 150, kcal: 248, proteinG: 46.5, fiberG: 0 });
        expect(res.totals.draft.dayTypes[0].totals.kcal).toBe(205 + 248); // alternatives don't count
        expect(plan.hasUnpublishedChanges).toBe(true);
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "coaching_plan_updated" }));
    });

    it("ignores nutrient values sent by the client", async () => {
        const plan = setup();
        const draft = parseDraft({ dayMode: "same", dayTypes: dayTypes([{ ...item("reference", CHICKEN, 100), kcal: 9999, nameSnapshot: { en: "Hack" } }]) });
        await service.updateNutritionPlan(coach, PLAN_ID, { draft });
        expect(plan.draft.dayTypes[0].meals[0].items[0]).toMatchObject({ kcal: 165, nameSnapshot: { en: "Chicken breast" } });
    });

    it("keeps an existing item's snapshot when its food didn't change, even if the food database changed", async () => {
        const ITEM = id(50);
        const old = {
            _id: ITEM, foodKind: "reference", foodId: RICE, nameSnapshot: { en: "Old rice", ar: null },
            per100gSnapshot: { kcal: 100, protein: 2, carbs: 20, fat: 0, fiber: 0 }, quantity: 1, unitLabel: "cup", grams: 150, kcal: 150,
        };
        const plan = setup({ plan: fakePlan({ draft: { ...fakePlan().draft, dayTypes: dayTypes([old]) } }) });
        const draft = parseDraft({ dayMode: "same", dayTypes: dayTypes([item("reference", RICE, 2, "cup", { _id: ITEM })]) });
        await service.updateNutritionPlan(coach, PLAN_ID, { draft });
        const saved = plan.draft.dayTypes[0].meals[0].items[0];
        expect(saved).toMatchObject({ nameSnapshot: { en: "Old rice" }, grams: 300, kcal: 300, carbsG: 60 });
        expect(ReferenceFood.find).not.toHaveBeenCalled();
    });

    it("re-snapshots when the coach swaps the food on an existing item", async () => {
        const ITEM = id(51);
        const old = { _id: ITEM, foodKind: "reference", foodId: RICE, nameSnapshot: { en: "Old rice" }, per100gSnapshot: { kcal: 100 }, quantity: 100, unitLabel: "g", grams: 100 };
        const plan = setup({ plan: fakePlan({ draft: { ...fakePlan().draft, dayTypes: dayTypes([old]) } }) });
        await service.updateNutritionPlan(coach, PLAN_ID, { draft: parseDraft({ dayMode: "same", dayTypes: dayTypes([item("reference", CHICKEN, 100, "g", { _id: ITEM })]) }) });
        expect(plan.draft.dayTypes[0].meals[0].items[0]).toMatchObject({ nameSnapshot: { en: "Chicken breast" }, kcal: 165 });
    });

    it("rejects unknown foods and unknown serving units", async () => {
        setup();
        const unknown = parseDraft({ dayMode: "same", dayTypes: dayTypes([item("reference", id(77), 100)]) });
        await expect(service.updateNutritionPlan(coach, PLAN_ID, { draft: unknown })).rejects.toMatchObject({ status: 400, code: "NUTRITION_UNKNOWN_FOOD" });
        const wrongKind = parseDraft({ dayMode: "same", dayTypes: dayTypes([item("custom", RICE, 100)]) });
        await expect(service.updateNutritionPlan(coach, PLAN_ID, { draft: wrongKind })).rejects.toMatchObject({ code: "NUTRITION_UNKNOWN_FOOD" });
        const badUnit = parseDraft({ dayMode: "same", dayTypes: dayTypes([item("reference", RICE, 1, "bucket")]) });
        await expect(service.updateNutritionPlan(coach, PLAN_ID, { draft: badUnit })).rejects.toMatchObject({ code: "NUTRITION_UNKNOWN_UNIT" });
    });

    it("updates meta fields and rejects an end before the start", async () => {
        const plan = setup();
        await service.updateNutritionPlan(coach, PLAN_ID, { meta: { title: "Lean bulk", notes: "x" } });
        expect(plan.title).toBe("Lean bulk");
        await expect(service.updateNutritionPlan(coach, PLAN_ID, { meta: { startDate: day(5), endDate: day(1) } })).rejects.toMatchObject({ status: 400 });
    });
});

describe("validation limits and dayMode rules", () => {
    const ok = (draft) => schemas.updateNutritionPlanSchema.safeParse({ draft }).success;
    const dt = (key, extra = {}) => ({ key, name: key, weekdays: [], meals: [], ...extra });
    const meal = (items = []) => ({ name: "M", items });
    const food = () => item("reference", RICE, 100);

    it("enforces counts: day types, meals, items, alternatives", () => {
        const perWeekday = (n) => Array.from({ length: n }, (_, i) => dt(`d${i}`, { weekdays: [i % 7] }));
        expect(ok({ dayMode: "per_weekday", dayTypes: perWeekday(7) })).toBe(true);
        expect(ok({ dayMode: "per_weekday", dayTypes: [...perWeekday(7), dt("x")] })).toBe(false);
        expect(ok({ dayMode: "same", dayTypes: [dt("all", { meals: Array(8).fill(meal()) })] })).toBe(true);
        expect(ok({ dayMode: "same", dayTypes: [dt("all", { meals: Array(9).fill(meal()) })] })).toBe(false);
        expect(ok({ dayMode: "same", dayTypes: [dt("all", { meals: [meal(Array(25).fill(food()))] })] })).toBe(true);
        expect(ok({ dayMode: "same", dayTypes: [dt("all", { meals: [meal(Array(26).fill(food()))] })] })).toBe(false);
        expect(ok({ dayMode: "same", dayTypes: [dt("all", { meals: [meal([{ ...food(), alternatives: Array(5).fill(food()) }])] })] })).toBe(true);
        expect(ok({ dayMode: "same", dayTypes: [dt("all", { meals: [meal([{ ...food(), alternatives: Array(6).fill(food()) }])] })] })).toBe(false);
    });

    it("same ⇒ exactly one day type", () => {
        expect(ok({ dayMode: "same", dayTypes: [dt("all")] })).toBe(true);
        expect(ok({ dayMode: "same", dayTypes: [dt("a"), dt("b")] })).toBe(false);
        expect(ok({ dayMode: "same", dayTypes: [] })).toBe(false);
    });

    it("training_rest ⇒ exactly training and rest", () => {
        expect(ok({ dayMode: "training_rest", dayTypes: [dt("training"), dt("rest")] })).toBe(true);
        expect(ok({ dayMode: "training_rest", dayTypes: [dt("training")] })).toBe(false);
        expect(ok({ dayMode: "training_rest", dayTypes: [dt("training"), dt("rest"), dt("cheat")] })).toBe(false);
    });

    it("per_weekday ⇒ each weekday at most once, unique keys", () => {
        expect(ok({ dayMode: "per_weekday", dayTypes: [dt("a", { weekdays: [0, 1] }), dt("b", { weekdays: [2] })] })).toBe(true);
        expect(ok({ dayMode: "per_weekday", dayTypes: [dt("a", { weekdays: [0, 1] }), dt("b", { weekdays: [1] })] })).toBe(false);
        expect(ok({ dayMode: "per_weekday", dayTypes: [dt("a"), dt("a")] })).toBe(false);
    });

    it("needs dayMode and dayTypes together; rejects bad times and quantities", () => {
        expect(ok({ dayMode: "same" })).toBe(false);
        expect(ok({ goal: "fat_loss", targets: { kcal: 2000 } })).toBe(true);
        expect(ok({ dayMode: "same", dayTypes: [dt("all", { meals: [{ name: "M", time: "25:00" }] })] })).toBe(false);
        expect(ok({ dayMode: "same", dayTypes: [dt("all", { meals: [meal([item("reference", RICE, 0)])] })] })).toBe(false);
        expect(schemas.updateNutritionPlanSchema.safeParse({}).success).toBe(false);
        expect(schemas.createNutritionPlanSchema.safeParse({ memberId: MEMBER_ID, title: "x", fromTemplateId: id(1), copyFromPlanId: id(2) }).success).toBe(false);
    });
});

describe("access", () => {
    it("refuses another coach's client, view-only roles and archived plans", async () => {
        setup();
        await expect(service.updateNutritionPlan({ ...coach, id: OTHER_COACH }, PLAN_ID, { meta: { title: "x" } })).rejects.toMatchObject({ status: 403 });
        await expect(service.getNutritionPlan({ ...coach, id: OTHER_COACH }, PLAN_ID)).rejects.toMatchObject({ status: 403 });
        await expect(service.updateNutritionPlan(owner, PLAN_ID, { meta: { title: "x" } })).rejects.toMatchObject({ status: 403 });
        vi.restoreAllMocks();
        setup({ plan: fakePlan({ status: "archived" }) });
        await expect(service.updateNutritionPlan(coach, PLAN_ID, { meta: { title: "x" } })).rejects.toMatchObject({ status: 409 });
    });

    it("refuses edits without an active PT period but still lets the coach view (read-only)", async () => {
        setup({ pt: false });
        await expect(service.updateNutritionPlan(coach, PLAN_ID, { meta: { title: "x" } })).rejects.toMatchObject({ status: 403, code: "COACHING_NO_ACTIVE_PT" });
        const view = await service.getNutritionPlan(coach, PLAN_ID);
        expect(view.access.canEdit).toBe(false);
        expect(view.totals.draft.dayTypes).toHaveLength(1);
    });

    it("owner can view with canEdit false", async () => {
        setup();
        const view = await service.getNutritionPlan(owner, PLAN_ID);
        expect(view.access.canEdit).toBe(false);
        expect(view.plan.id).toBe(PLAN_ID);
    });
});

describe("create, copy and templates", () => {
    function captureSave() {
        const saved = [];
        vi.spyOn(NutritionPlan.prototype, "save").mockImplementation(async function save() { saved.push(this); return this; });
        return saved;
    }

    it("creates a blank plan with one 'every day' day type", async () => {
        setup();
        const saved = captureSave();
        NutritionPlan.findById.mockImplementation(async () => saved[0]);
        const res = await service.createNutritionPlan(coach, { memberId: MEMBER_ID, title: "Cut", goal: "fat_loss" });
        expect(saved[0].draft.dayMode).toBe("same");
        expect(saved[0].draft.dayTypes).toHaveLength(1);
        expect(saved[0].draft.goal).toBe("fat_loss");
        expect(res.plan.title).toBe("Cut");
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "coaching_plan_created" }));
    });

    it("creates from a template, keeping snapshots and dropping ids", async () => {
        setup();
        const saved = captureSave();
        NutritionPlan.findById.mockImplementation(async () => saved[0]);
        const content = {
            goal: "hypertrophy", tolerancePct: 7, dayMode: "training_rest",
            dayTypes: [
                { key: "training", name: "Training", meals: [{ _id: id(60), name: "Lunch", items: [{ _id: id(61), foodKind: "reference", foodId: RICE, quantity: 100, unitLabel: "g", grams: 100, kcal: 130, per100gSnapshot: { kcal: 130 } }] }] },
                { key: "rest", name: "Rest", meals: [] },
            ],
        };
        vi.spyOn(NutritionTemplate, "findById").mockReturnValue({ lean: async () => ({ _id: id(70), content }) });
        await service.createNutritionPlan(coach, { memberId: MEMBER_ID, title: "Bulk", fromTemplateId: id(70) });
        const d = saved[0].draft;
        expect(d.dayMode).toBe("training_rest");
        expect(d.tolerancePct).toBe(7);
        expect(d.dayTypes[0].meals[0].items[0].kcal).toBe(130);
        expect(String(d.dayTypes[0].meals[0].items[0]._id)).not.toBe(id(61));
    });

    it("404s a missing template", async () => {
        setup();
        vi.spyOn(NutritionTemplate, "findById").mockReturnValue({ lean: async () => null });
        await expect(service.createNutritionPlan(coach, { memberId: MEMBER_ID, title: "x", fromTemplateId: id(70) })).rejects.toMatchObject({ status: 404 });
    });

    it("copies a previous plan of the same member only", async () => {
        const source = fakePlan({ draft: { ...fakePlan().draft, targets: { kcal: 1800 } } });
        setup({ plan: source });
        const saved = captureSave();
        await service.createNutritionPlan(coach, { memberId: MEMBER_ID, title: "Cut 2", copyFromPlanId: PLAN_ID }).catch(() => {});
        expect(saved[0].draft.targets.kcal).toBe(1800);
        await expect(service.createNutritionPlan(coach, { memberId: OTHER_MEMBER, title: "x", copyFromPlanId: PLAN_ID })).rejects.toMatchObject({ code: "NUTRITION_COPY_OTHER_MEMBER" });
    });

    it("saves a plan as a template and audits it", async () => {
        setup();
        const create = vi.spyOn(NutritionTemplate, "create").mockImplementation(async (doc) => ({ _id: id(80), ...doc }));
        const res = await service.saveTemplate(coach, { planId: PLAN_ID, name: "Cut 2000", description: "" });
        expect(create.mock.calls[0][0]).toMatchObject({ name: "Cut 2000", createdBy: COACH_ID, content: { dayMode: "same", targets: { kcal: 2000 } } });
        expect(res.template).toMatchObject({ id: id(80), name: "Cut 2000", dayTypeCount: 1 });
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "coaching_template_saved" }));
    });

    it("lets only the author or a Head Coach/Owner/GM delete a template", async () => {
        vi.spyOn(NutritionTemplate, "findById").mockReturnValue({ select: () => ({ lean: async () => ({ _id: id(80), createdBy: OTHER_COACH }) }) });
        const del = vi.spyOn(NutritionTemplate, "deleteOne").mockResolvedValue({ deletedCount: 1 });
        await expect(service.deleteTemplate(coach, id(80))).rejects.toMatchObject({ status: 403 });
        expect(del).not.toHaveBeenCalled();
        await service.deleteTemplate({ ...coach, role: "Head Coach" }, id(80));
        await service.deleteTemplate({ ...coach, id: OTHER_COACH }, id(80));
        expect(del).toHaveBeenCalledTimes(2);
        await expect(service.deleteTemplate(coach, "nope")).rejects.toMatchObject({ status: 400 });
    });

    it("follows the coach_templates_delete access key: a grant lets a coach delete, a revoke stops a Head Coach", async () => {
        vi.spyOn(NutritionTemplate, "findById").mockReturnValue({ select: () => ({ lean: async () => ({ _id: id(80), createdBy: OTHER_COACH }) }) });
        const del = vi.spyOn(NutritionTemplate, "deleteOne").mockResolvedValue({ deletedCount: 1 });
        await service.deleteTemplate({ ...coach, featureAccess: { grants: ["coach_templates_delete"], revokes: [] } }, id(80));
        expect(del).toHaveBeenCalledTimes(1);
        await expect(
            service.deleteTemplate({ ...coach, role: "Head Coach", featureAccess: { grants: [], revokes: ["coach_templates_delete"] } }, id(80))
        ).rejects.toMatchObject({ status: 403 });
    });

    it("lists templates with counts", async () => {
        vi.spyOn(NutritionTemplate, "find").mockReturnValue({
            populate: () => ({ sort: () => ({ limit: () => ({ lean: async () => [{ _id: id(80), name: "T", createdBy: { _id: COACH_ID, name: "Ali" }, content: { dayMode: "training_rest", dayTypes: [{ meals: [{}, {}] }, { meals: [{}] }] } }] }) }) }),
        });
        const { templates } = await service.listTemplates();
        expect(templates[0]).toMatchObject({ name: "T", dayTypeCount: 2, mealCount: 3, createdByName: "Ali" });
    });
});

describe("targets helper", () => {
    it("prefills from the latest body measurement and the member profile; coach values win", async () => {
        setup();
        vi.spyOn(BodyMeasurement, "findOne").mockReturnValue({ sort: () => ({ lean: async () => ({ measuredAt: day(-3), weightKg: 70, bodyFatPct: 30, bmi: 25.7, bmrKcal: null }) }) });
        const res = await service.suggestTargetsFor(coach, { memberId: MEMBER_ID, activity: "light", goal: "fat_loss" });
        expect(res.prefill).toMatchObject({ sex: "female", weightKg: 70, bodyFatPct: 30, heightCm: 165 });
        expect(res.suggestion).toMatchObject({ ok: true, bmrMethod: "katch_mcardle" });
        const res2 = await service.suggestTargetsFor(coach, { memberId: MEMBER_ID, weightKg: 72, bodyFatPct: null, activity: "light", goal: "general" });
        expect(res2.input.weightKg).toBe(72);
    });

    it("refuses members the coach can't see", async () => {
        setup({ currentCoach: OTHER_COACH });
        await expect(service.suggestTargetsFor(coach, { memberId: MEMBER_ID, activity: "light", goal: "general" })).rejects.toMatchObject({ status: 403 });
    });

    it("works without a member from typed values", async () => {
        const res = await service.suggestTargetsFor(coach, { weightKg: 80, heightCm: 180, age: 30, sex: "male", activity: "moderate", goal: "general" });
        expect(res.suggestion.targets.kcal).toBe(2759);
    });
});

describe("routes", () => {
    it("gates every route by coaching_nutrition and coach roles, static paths before /:id", () => {
        const src = fs.readFileSync(path.join(__dirname, "../routes/nutritionPlanRoutes.js"), "utf8");
        expect(src).toContain('requireFeature("coaching_nutrition")');
        const routes = src.split("\n").filter((l) => /^router\.(get|post|patch|delete)\(/.test(l));
        expect(routes.length).toBe(7);
        for (const r of routes) expect(r).toMatch(/nutrition, coaches/);
        const firstParam = routes.findIndex((r) => r.includes('"/:id"'));
        expect(routes.slice(firstParam).every((r) => !r.includes("templates") && !r.includes("targets"))).toBe(true);
    });
});

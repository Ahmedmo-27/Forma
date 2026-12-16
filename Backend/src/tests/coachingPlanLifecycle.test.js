import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const requireCjs = createRequire(import.meta.url);
// The same module instances the service requires, so spies reach them.
const lifecycle = requireCjs("../services/coaching/planLifecycle");
const WorkoutPlan = requireCjs("../models/WorkoutPlan");
const Member = requireCjs("../models/Member");
const Tenant = requireCjs("../models/Tenant");
const AuditLog = requireCjs("../models/AuditLog");
const audit = requireCjs("../utils/audit");
const coachingNotify = requireCjs("../services/coaching/coachingNotify");
const { isVisibleToMember } = requireCjs("../models/coachingPlanSchemas");

const COACH_ID = "64b000000000000000000c01";
const OTHER_COACH = "64b000000000000000000c02";
const MEMBER_ID = "64b000000000000000000a01";
const PLAN_ID = "64b000000000000000000p01".replace("p", "0");

const day = (offset) => new Date(Date.now() + offset * 86400000);
const memberWith = (pt) => ({
    _id: MEMBER_ID, name: "Mona", current_couch: COACH_ID,
    pt_subscriptions: pt ? [{ _id: "64b000000000000000000b01", sessions: 12, startDate: day(-10), endDate: day(20), durationMonths: 1 }] : [],
});

function fakePlan(extra = {}) {
    return {
        _id: PLAN_ID, memberId: MEMBER_ID, title: "Push Pull Legs", status: "draft", version: 0, visibleToMember: true,
        draft: { goal: "hypertrophy", days: [{ key: "a", name: "Day A", exercises: [] }] }, published: null,
        save: vi.fn(async function save() { return this; }), markModified: vi.fn(), ...extra,
    };
}

function setup({ pt = true, plan = fakePlan(), allow = false } = {}) {
    vi.spyOn(Member, "findById").mockReturnValue({ select: () => ({ lean: async () => memberWith(pt) }) });
    vi.spyOn(Tenant, "findById").mockReturnValue({ select: () => ({ lean: async () => ({ settings: { coaching: { allowPlansWithoutActivePt: allow } } }) }) });
    vi.spyOn(WorkoutPlan, "findById").mockResolvedValue(plan);
    vi.spyOn(audit, "writeAudit").mockResolvedValue(null);
    vi.spyOn(coachingNotify, "planPublished").mockResolvedValue(null);
    return plan;
}

const coach = { id: COACH_ID, role: "Coach", tenantId: "64b000000000000000000t01".replace("t", "0") };

afterEach(() => vi.restoreAllMocks());

describe("coaching plan lifecycle", () => {
    it("publishes: copies the draft for the member, bumps the version and notifies", async () => {
        const plan = setup();
        await lifecycle.publishPlan(coach, "workout", PLAN_ID);
        expect(plan.status).toBe("published");
        expect(plan.version).toBe(1);
        expect(plan.published.days[0].name).toBe("Day A");
        expect(plan.hasUnpublishedChanges).toBe(false);
        expect(coachingNotify.planPublished).toHaveBeenCalledOnce();
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "coaching_plan_published" }));
    });

    it("refuses to publish without an active PT period, unless the gym allows it", async () => {
        setup({ pt: false });
        await expect(lifecycle.publishPlan(coach, "workout", PLAN_ID)).rejects.toMatchObject({ status: 403, code: "COACHING_NO_ACTIVE_PT" });
        vi.restoreAllMocks();
        const plan = setup({ pt: false, allow: true });
        await lifecycle.publishPlan(coach, "workout", PLAN_ID);
        expect(plan.version).toBe(1);
    });

    it("still lets the coach hide and unhide after the PT period ends; unhiding is remembered", async () => {
        const plan = setup({ pt: false, plan: fakePlan({ status: "published", version: 2 }) });
        await lifecycle.hidePlan(coach, "workout", PLAN_ID, { note: "Paused" });
        expect(plan).toMatchObject({ visibleToMember: false, hiddenReason: "coach", hiddenNote: "Paused" });
        await lifecycle.unhidePlan(coach, "workout", PLAN_ID);
        expect(plan).toMatchObject({ visibleToMember: true, hiddenReason: null, manuallyUnhidden: true });
    });

    it("refuses another coach's client and edits to an archived plan", async () => {
        setup();
        await expect(lifecycle.loadPlanForEdit({ ...coach, id: OTHER_COACH }, "workout", PLAN_ID)).rejects.toMatchObject({ status: 403 });
        vi.restoreAllMocks();
        setup({ plan: fakePlan({ status: "archived" }) });
        await expect(lifecycle.loadPlanForEdit(coach, "workout", PLAN_ID)).rejects.toMatchObject({ status: 409 });
    });

    it("unarchives a published plan hidden from the member, also after the PT period ends", async () => {
        const archivedAt = day(-3);
        const plan = setup({ pt: false, plan: fakePlan({ status: "archived", version: 2, archivedAt, manuallyUnhidden: true }) });
        await lifecycle.unarchivePlan(coach, "workout", PLAN_ID);
        expect(plan).toMatchObject({ status: "published", archivedAt: null, visibleToMember: false, hiddenReason: "coach", hiddenAt: archivedAt, manuallyUnhidden: false });
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "coaching_plan_unarchived" }));
        expect(AuditLog.schema.path("action").enumValues).toContain("coaching_plan_unarchived");
    });

    it("unarchives a never-published plan as a draft, and keeps the reason of one that was already hidden", async () => {
        const draft = setup({ plan: fakePlan({ status: "archived", archivedAt: day(-1) }) });
        await lifecycle.unarchivePlan(coach, "workout", PLAN_ID);
        expect(draft).toMatchObject({ status: "draft", visibleToMember: true });
        vi.restoreAllMocks();
        const hidden = setup({ plan: fakePlan({ status: "archived", version: 1, visibleToMember: false, hiddenReason: "pt_expired" }) });
        await lifecycle.unarchivePlan(coach, "workout", PLAN_ID);
        expect(hidden).toMatchObject({ status: "published", visibleToMember: false, hiddenReason: "pt_expired" });
    });

    it("refuses to unarchive another coach's client's plan, and leaves a live plan alone", async () => {
        setup({ plan: fakePlan({ status: "archived" }) });
        await expect(lifecycle.unarchivePlan({ ...coach, id: OTHER_COACH }, "workout", PLAN_ID)).rejects.toMatchObject({ status: 403 });
        vi.restoreAllMocks();
        const live = setup({ plan: fakePlan({ status: "published", version: 1 }) });
        await lifecycle.unarchivePlan(coach, "workout", PLAN_ID);
        expect(live.visibleToMember).toBe(true);
        expect(live.save).not.toHaveBeenCalled();
    });

    it("rejects an unknown plan kind and a malformed id", async () => {
        await expect(lifecycle.loadPlan(coach, "diet", PLAN_ID)).rejects.toMatchObject({ status: 400 });
        await expect(lifecycle.loadPlan(coach, "workout", "nope")).rejects.toMatchObject({ status: 400 });
    });
});

describe("member visibility", () => {
    const base = { status: "published", visibleToMember: true, version: 1 };

    it("shows only published, visible plans inside their dates", () => {
        expect(isVisibleToMember(base)).toBe(true);
        expect(isVisibleToMember({ ...base, status: "draft" })).toBe(false);
        expect(isVisibleToMember({ ...base, visibleToMember: false })).toBe(false);
        expect(isVisibleToMember({ ...base, startDate: day(2) })).toBe(false);
        expect(isVisibleToMember({ ...base, endDate: day(-2) })).toBe(false);
        expect(isVisibleToMember({ ...base, endDate: new Date() })).toBe(true);
    });
});

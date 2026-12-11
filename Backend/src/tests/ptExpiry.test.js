import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const requireCjs = createRequire(import.meta.url);
const ptExpiry = requireCjs("../services/coaching/ptExpiry");
const WorkoutPlan = requireCjs("../models/WorkoutPlan");
const NutritionPlan = requireCjs("../models/NutritionPlan");
const Member = requireCjs("../models/Member");
const Tenant = requireCjs("../models/Tenant");
const audit = requireCjs("../utils/audit");
const { getTenantContext } = requireCjs("../context/tenantContext");

const day = (offset) => new Date(Date.now() + offset * 86400000);
const ACTIVE = "64b000000000000000000a01";
const EXPIRED = "64b000000000000000000a02";
const members = [
    { _id: ACTIVE, pt_subscriptions: [{ startDate: day(-5), endDate: day(10) }] },
    { _id: EXPIRED, pt_subscriptions: [{ startDate: day(-40), endDate: day(-2) }] },
];

/**
 * An in-memory plan store: `find` honours the job's candidate filter, `updateOne` applies it, so a second run
 * shows whether the job is idempotent.
 */
function fakeModel(Model, plans) {
    const matches = (p) => p.status === "published" && p.visibleToMember === true && p.manuallyUnhidden !== true;
    vi.spyOn(Model, "find").mockImplementation((filter) => {
        expect(filter).toMatchObject({ status: "published", visibleToMember: true, manuallyUnhidden: { $ne: true } });
        return { select: () => ({ lean: async () => plans.filter(matches).map((p) => ({ ...p })) }) };
    });
    vi.spyOn(Model, "updateOne").mockImplementation(async (filter, update) => {
        const plan = plans.find((p) => p._id === filter._id && matches(p));
        if (!plan) return { modifiedCount: 0 };
        Object.assign(plan, update.$set);
        return { modifiedCount: 1 };
    });
    return plans;
}

function setup({ workouts = [], nutritions = [] } = {}) {
    vi.spyOn(Member, "find").mockReturnValue({ select: () => ({ lean: async () => members }) });
    vi.spyOn(audit, "writeAudit").mockResolvedValue(true);
    return { workouts: fakeModel(WorkoutPlan, workouts), nutritions: fakeModel(NutritionPlan, nutritions) };
}

const plan = (id, memberId, extra = {}) => ({ _id: id, memberId, title: `Plan ${id}`, status: "published", visibleToMember: true, manuallyUnhidden: false, ...extra });

afterEach(() => vi.restoreAllMocks());

describe("PT-expiry auto-hide", () => {
    it("hides published visible plans of members without an active PT period", async () => {
        const { workouts, nutritions } = setup({
            workouts: [plan("w1", EXPIRED), plan("w2", ACTIVE)],
            nutritions: [plan("n1", EXPIRED), plan("n2", "64b000000000000000000a09")],
        });
        const now = new Date();
        const out = await ptExpiry.hideExpiredPlansForTenant({ now });
        expect(out.hidden).toBe(3);
        expect(workouts[0]).toMatchObject({ visibleToMember: false, hiddenReason: "pt_expired", hiddenAt: now });
        expect(workouts[1].visibleToMember).toBe(true);
        expect(nutritions[1].hiddenReason).toBe("pt_expired"); // the member no longer exists
        expect(audit.writeAudit).toHaveBeenCalledTimes(3);
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({
            action: "coaching_plan_auto_hidden", targetType: "coaching_plan", actorRole: "system", meta: expect.objectContaining({ kind: "workout" }),
        }));
    });

    it("never re-hides a plan a coach unhid, nor drafts or already-hidden plans", async () => {
        const { workouts } = setup({
            workouts: [
                plan("w1", EXPIRED, { manuallyUnhidden: true }),
                plan("w2", EXPIRED, { status: "draft" }),
                plan("w3", EXPIRED, { visibleToMember: false, hiddenReason: "coach" }),
            ],
        });
        const out = await ptExpiry.hideExpiredPlansForTenant();
        expect(out.hidden).toBe(0);
        expect(workouts[0].visibleToMember).toBe(true);
        expect(workouts[2].hiddenReason).toBe("coach");
        expect(audit.writeAudit).not.toHaveBeenCalled();
    });

    it("is idempotent", async () => {
        setup({ workouts: [plan("w1", EXPIRED)] });
        expect((await ptExpiry.hideExpiredPlansForTenant()).hidden).toBe(1);
        expect((await ptExpiry.hideExpiredPlansForTenant()).hidden).toBe(0);
        expect(audit.writeAudit).toHaveBeenCalledTimes(1);
    });

    it("dry run reports without writing", async () => {
        const { workouts } = setup({ workouts: [plan("w1", EXPIRED)] });
        const out = await ptExpiry.hideExpiredPlansForTenant({ dryRun: true });
        expect(out).toMatchObject({ hidden: 1, planIds: ["w1"] });
        expect(workouts[0].visibleToMember).toBe(true);
        expect(WorkoutPlan.updateOne).not.toHaveBeenCalled();
    });

    it("runs per tenant in tenant context and skips gyms that allow plans without active PT", async () => {
        setup({ workouts: [plan("w1", EXPIRED)] });
        const seen = [];
        WorkoutPlan.find.mockImplementation(() => {
            seen.push(getTenantContext()?.tenantId);
            return { select: () => ({ lean: async () => [] }) };
        });
        vi.spyOn(Tenant, "find").mockReturnValue({ select: () => ({ lean: async () => [
            { _id: "64b000000000000000000f01", slug: "one", settings: {} },
            { _id: "64b000000000000000000f02", slug: "two", settings: { coaching: { allowPlansWithoutActivePt: true } } },
        ] }) });
        const out = await ptExpiry.runPtExpiry();
        expect(out).toMatchObject({ tenants: 1, skipped: 1 });
        expect(seen).toEqual(["64b000000000000000000f01"]);
    });
});

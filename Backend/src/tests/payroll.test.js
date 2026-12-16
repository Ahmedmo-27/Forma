import { beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";

const PayrollRun = require("../models/PayrollRun");
const Payslip = require("../models/Payslip");
const PayrollAdjustment = require("../models/PayrollAdjustment");
const CompensationProfile = require("../models/CompensationProfile");
const AuditLog = require("../models/AuditLog");
const User = require("../models/User");
const payroll = require("../controllers/payrollController");
const { approveRun, generateRun, payRun } = require("../services/payroll/payrollRun");
const { requireFeature } = require("../middleware/featureGating");
const { runWithTenant } = require("../context/tenantContext");
const { commissionPlanSchema, bonusRuleSchema, payslipOverrideSchema, adjustmentSchema } = require("../validation/payrollSchemas");
const { scopeBulkWriteOps } = require("../plugins/tenantPlugin");

const id = () => new mongoose.Types.ObjectId();
const tenantId = id();
const REP = { _id: id(), name: "Rep", role: "Sales", tenantId, memberships: [] };
const COACH = { _id: id(), name: "Coach", role: "Coach", tenantId, memberships: [] };
const PERIOD = "2026-10";
const AFTER = new Date("2026-11-02T10:00:00Z");

/** Enough of a Mongoose query: chainable and awaitable. */
function query(result) {
    const q = { then: (ok, bad) => Promise.resolve(result).then(ok, bad), catch: (bad) => Promise.resolve(result).catch(bad) };
    for (const name of ["select", "sort", "limit", "populate", "lean"]) q[name] = () => q;
    return q;
}

async function call(handler, { user, ...req }) {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await runWithTenant({ tenantId: String(tenantId) }, () => handler({
        params: {}, query: {}, body: {}, planFeatures: ["payroll", "staff_attendance"], get: () => null, headers: {},
        user: { id: String(id()), tenantId: String(tenantId), name: "Actor", ...user }, ...req,
    }, res));
    return res;
}

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(AuditLog, "create").mockResolvedValue({});
    vi.spyOn(User, "find").mockReturnValue(query([REP, COACH]));
});

describe("a locked month", () => {
    it.each(["approved", "paid"])("cannot be edited once %s", async (status) => {
        vi.spyOn(PayrollRun, "findOneAndUpdate").mockReturnValue(query(null)); // no draft run matches
        vi.spyOn(Payslip, "findOne").mockReturnValue(query({ _id: id(), runId: id(), userId: REP._id, lines: [{ key: "base", kind: "base", computedAmount: 1, calc: {} }], status }));
        const write = vi.spyOn(Payslip, "findOneAndUpdate");
        const res = await call(payroll.patchPayslip, {
            user: { role: "Owner" }, params: { id: String(id()) }, body: { line: { key: "base", amount: 9, reason: "more" } },
        });
        expect(res.statusCode).toBe(409);
        expect(res.body.code).toBe("PAYROLL_LOCKED");
        expect(write).not.toHaveBeenCalled();
    });

    it("cannot be recalculated", async () => {
        // The upsert finds no draft and collides with the approved run on {tenantId, period}.
        vi.spyOn(PayrollRun, "findOneAndUpdate").mockRejectedValue(Object.assign(new Error("dup"), { code: 11000 }));
        await expect(generateRun({ tenantId, period: PERIOD, actorId: id() })).rejects.toMatchObject({ code: "PAYROLL_LOCKED", status: 409 });
    });

    it("takes no new bonus or deduction", async () => {
        vi.spyOn(PayrollRun, "findOne").mockReturnValue(query({ status: "approved" }));
        const create = vi.spyOn(PayrollAdjustment, "create");
        const res = await call(payroll.createAdjustment, {
            user: { role: "Owner" }, body: { userId: String(REP._id), period: PERIOD, kind: "bonus", amount: 5, reason: "late one" },
        });
        expect(res.statusCode).toBe(409);
        expect(create).not.toHaveBeenCalled();
    });
});

describe("approving", () => {
    const run = { _id: id(), period: PERIOD, status: "draft", generatedAt: AFTER, updatedAt: AFTER };
    const slip = (over = {}) => ({ userName: "Rep", net: 100, lines: [{ key: "base" }], ...over });
    const setup = ({ slips = [slip()], open = [], stale = null, current = run } = {}) => {
        vi.spyOn(PayrollRun, "findOne").mockReturnValue(query(current));
        vi.spyOn(Payslip, "find").mockReturnValue(query(slips));
        vi.spyOn(PayrollAdjustment, "find").mockReturnValue(query(open));
        for (const name of ["CompensationProfile", "CommissionPlan", "BonusRule", "AttendancePolicy", "StaffShift", "StaffAttendance"]) {
            vi.spyOn(require(`../models/${name}`), "exists").mockResolvedValue(name === stale ? { _id: 1 } : null);
        }
        vi.spyOn(Payslip, "updateMany").mockResolvedValue({});
        vi.spyOn(PayrollAdjustment, "updateMany").mockResolvedValue({});
        return vi.spyOn(PayrollRun, "findOneAndUpdate").mockReturnValue(query({ ...current, status: "approved" }));
    };
    const approve = (now = AFTER) => approveRun({ period: PERIOD, actorId: id(), now });

    it("locks the run and its payslips", async () => {
        setup();
        await expect(approve()).resolves.toMatchObject({ status: "approved" });
        expect(Payslip.updateMany).toHaveBeenCalled();
    });

    it.each([
        ["the month is still running", {}, new Date("2026-10-20T10:00:00Z"), undefined],
        ["it was calculated before the month ended", { current: { ...run, generatedAt: new Date("2026-10-30T10:00:00Z") } }, AFTER, "PAYROLL_RECALCULATE"],
        ["it is being calculated right now", { current: { ...run, generatedAt: null } }, AFTER, "PAYROLL_RECALCULATE"],
        ["a salary changed since", { stale: "CompensationProfile" }, AFTER, "PAYROLL_RECALCULATE"],
        ["a deduction is missing from the payslips", { open: [{ _id: "1", status: "pending" }] }, AFTER, "PAYROLL_RECALCULATE"],
        ["someone's pay is negative", { slips: [slip({ net: -1 })] }, AFTER, "PAYROLL_NEGATIVE_NET"],
    ])("is refused when %s", async (_why, options, now, code) => {
        const flip = setup(options);
        await expect(approve(now)).rejects.toMatchObject({ status: expect.any(Number), ...(code ? { code } : {}) });
        expect(flip).not.toHaveBeenCalled();
    });

    it("is required before paying", async () => {
        setup();
        await expect(payRun({ period: PERIOD, method: "cash", actorId: id() })).rejects.toMatchObject({ status: 409 });
    });
});

describe("who can see and change what", () => {
    const salary = (role, person, extra = {}) => call(payroll.putProfile, {
        user: { role, ...extra }, params: { userId: String(person._id) }, body: { effectiveFrom: "2026-10-01", baseSalary: 5000 },
    });

    it.each([["Sales Manager", REP, COACH], ["Head Coach", COACH, REP]])("lets a %s see and set only their own team's salaries", async (role, own, other) => {
        const profiles = vi.spyOn(CompensationProfile, "find").mockReturnValue(query([{ userId: own._id, baseSalary: 5000 }]));
        const res = await call(payroll.listStaff, { user: { role } });
        expect(res.body.staff).toEqual([expect.objectContaining({ name: own.name, profile: expect.objectContaining({ baseSalary: 5000 }) })]);
        expect(profiles.mock.calls[0][0]).toEqual({ userId: { $in: [own._id] } });

        vi.spyOn(CompensationProfile, "findOne").mockReturnValue(query(null));
        const write = vi.spyOn(CompensationProfile, "findOneAndUpdate").mockReturnValue(query({ baseSalary: 5000 }));
        expect((await salary(role, own)).statusCode).toBe(200);
        expect((await salary(role, other)).statusCode).toBe(404);
        expect(write).toHaveBeenCalledTimes(1);
    });

    it("keeps a lead out of the other team's payslips and adjustments", async () => {
        vi.spyOn(Payslip, "findOne").mockReturnValue(query({ _id: id(), userId: COACH._id, lines: [{ key: "base" }] }));
        vi.spyOn(PayrollAdjustment, "findOne").mockReturnValue(query({ _id: id(), userId: COACH._id, period: PERIOD, status: "pending" }));
        const write = [vi.spyOn(Payslip, "findOneAndUpdate"), vi.spyOn(PayrollAdjustment, "findOneAndUpdate")];
        const user = { role: "Sales Manager" };
        expect((await call(payroll.patchPayslip, { user, params: { id: String(id()) }, body: { line: { key: "base", amount: 9, reason: "more" } } })).statusCode).toBe(404);
        expect((await call(payroll.voidAdjustment, { user, params: { id: String(id()) } })).statusCode).toBe(404);
        for (const spy of write) expect(spy).not.toHaveBeenCalled();
    });

    it("is open by default to managers and team leads only, and follows the access page", async () => {
        vi.spyOn(CompensationProfile, "find").mockReturnValue(query([]));
        const enters = async (role, featureAccess) => (await call(payroll.listStaff, { user: { role, featureAccess } })).statusCode === 200;
        for (const role of ["Owner", "General Manager", "Sales Manager", "Head Coach"]) expect(await enters(role), role).toBe(true);
        for (const role of ["Accountant", "Receptionist", "Sales", "Coach", "Retail"]) expect(await enters(role), role).toBe(false);
        expect(await enters("Accountant", { grants: ["payroll"], revokes: [] })).toBe(true);
        expect(await enters("Sales Manager", { grants: [], revokes: ["payroll_team"] })).toBe(false);
    });

    it("limits a Head Coach to coaches' payslips", async () => {
        vi.spyOn(PayrollRun, "findOne").mockReturnValue(query({ _id: id(), status: "draft" }));
        vi.spyOn(CompensationProfile, "distinct").mockResolvedValue([]);
        const find = vi.spyOn(Payslip, "find").mockReturnValue(query([]));
        await call(payroll.getRun, { user: { role: "Head Coach" }, params: { period: PERIOD } });
        expect(find.mock.calls[0][0].userId).toEqual({ $in: [COACH._id] });
    });

    it("counts a lead's bonuses and deductions at once, for their own team only", async () => {
        vi.spyOn(PayrollRun, "findOne").mockReturnValue(query(null));
        vi.spyOn(PayrollRun, "findOneAndUpdate").mockReturnValue(query(null));
        vi.spyOn(CompensationProfile, "exists").mockResolvedValue({ _id: 1 });
        const create = vi.spyOn(PayrollAdjustment, "create").mockImplementation(async (doc) => ({ _id: id(), ...doc }));
        const post = (body) => call(payroll.createAdjustment, {
            user: { role: "Sales Manager" }, body: { userId: String(REP._id), period: PERIOD, kind: "bonus", amount: 100, reason: "great month", ...body },
        });
        expect((await post({})).statusCode).toBe(201);
        expect(create.mock.calls[0][0].status).toBe("pending");
        expect((await post({ kind: "deduction" })).statusCode).toBe(201);
        expect((await post({ userId: String(COACH._id) })).statusCode).toBe(404);
    });

    it("stops a General Manager from changing their own salary", async () => {
        const me = { ...REP, role: "General Manager" };
        User.find.mockReturnValue(query([me]));
        const write = vi.spyOn(CompensationProfile, "findOneAndUpdate");
        const res = await call(payroll.putProfile, {
            user: { role: "General Manager", id: String(me._id) }, params: { userId: String(me._id) }, body: { effectiveFrom: "2026-10-01", baseSalary: 1 },
        });
        expect(res.statusCode).toBe(403);
        expect(write).not.toHaveBeenCalled();
    });

    it("is closed when the plan does not include payroll", async () => {
        const res = { status(code) { this.code = code; return this; }, json() { return this; } };
        const next = vi.fn();
        await requireFeature("payroll")({ user: { role: "Owner", id: "1", tenantId: "t" }, tenant: { featureOverrides: { add: [], remove: [] } }, plan: { features: ["accounting"] } }, res, next);
        expect(res.code).toBe(403);
        expect(next).not.toHaveBeenCalled();
    });

    it("keeps payslip writes inside the gym, and refuses reads without one", async () => {
        const [op] = scopeBulkWriteOps([{ updateOne: { filter: { runId: 1 }, update: {} } }], String(tenantId));
        expect(String(op.updateOne.filter.tenantId)).toBe(String(tenantId));
        for (const Model of [PayrollRun, Payslip, PayrollAdjustment, CompensationProfile]) {
            await expect(Model.find({})).rejects.toThrow(/TenantContextMissing/);
        }
    });
});

describe("input checks", () => {
    const tiers = (...mins) => ({ name: "P", tiers: mins.map((minAchievementPct) => ({ minAchievementPct, ratePct: 1 })) });
    it("needs tiers from 0, in order, with no repeats", () => {
        expect(commissionPlanSchema.safeParse(tiers(0, 80, 100)).success).toBe(true);
        for (const bad of [tiers(), tiers(50), tiers(0, 100, 80), tiers(0, 80, 80)]) expect(commissionPlanSchema.safeParse(bad).success).toBe(false);
    });
    it("refuses bonus rules that cannot be paid", () => {
        const rule = { name: "R", appliesTo: { roles: ["Sales"] }, metric: "net_sales", threshold: 1, reward: { type: "amount", value: 5 } };
        expect(bonusRuleSchema.safeParse(rule).success).toBe(true);
        expect(bonusRuleSchema.safeParse({ ...rule, appliesTo: {} }).success).toBe(false);
        expect(bonusRuleSchema.safeParse({ ...rule, metric: "renewals", reward: { type: "percent_of_metric", value: 5 } }).success).toBe(false);
        expect(bonusRuleSchema.safeParse({ ...rule, period: { type: "custom", startDate: "2026-10-10", endDate: "2026-10-01" } }).success).toBe(false);
    });
    it("needs a reason for every override and deduction", () => {
        expect(payslipOverrideSchema.safeParse({ commission: { achievementPct: 100, reason: "strong month" } }).success).toBe(true);
        expect(payslipOverrideSchema.safeParse({ commission: null }).success).toBe(true);
        expect(payslipOverrideSchema.safeParse({ commission: { achievementPct: 100 } }).success).toBe(false);
        expect(payslipOverrideSchema.safeParse({ line: { key: "base", amount: 5 } }).success).toBe(false);
        expect(adjustmentSchema.safeParse({ userId: String(REP._id), period: PERIOD, kind: "deduction", amount: 5, reason: "" }).success).toBe(false);
    });
});

describe("the Excel export", () => {
    const { getResource } = require("../services/export/resources");
    const { fetchRows } = getResource("payroll");
    const slip = {
        period: PERIOD, userName: "Rep", roleSnapshot: "Sales", deductionsTotal: 10, net: 190, status: "approved",
        lines: [{ kind: "base", amount: 100 }, { kind: "bonus", amount: 60 }, { kind: "bonus", amount: 40 }, { kind: "deduction", amount: 10 }],
    };
    const req = (over) => ({ user: { role: "Owner", accessOverrides: {} }, planFeatures: ["payroll"], query: { period: PERIOD }, ...over });

    it("adds up each kind of line", async () => {
        vi.spyOn(Payslip, "find").mockReturnValue(query([slip]));
        const { rows, total } = await fetchRows(req());
        expect(total).toBe(1);
        expect(rows[0]).toMatchObject({ name: "Rep", base: 100, bonus: 100, deductions: 10, net: 190 });
    });

    it("exports only the payslips shown when the list is filtered", async () => {
        const find = vi.spyOn(Payslip, "find").mockReturnValue(query([slip]));
        const shown = String(id());
        await fetchRows(req({ query: { period: PERIOD, ids: `${shown},junk` } }));
        expect(find).toHaveBeenCalledWith({ period: PERIOD, _id: { $in: [shown] } });
    });

    it("is refused when the gym does not have payroll", async () => {
        const find = vi.spyOn(Payslip, "find");
        await expect(fetchRows(req({ planFeatures: [] }))).rejects.toMatchObject({ status: 403 });
        expect(find).not.toHaveBeenCalled();
    });

    it("is refused to a role without payroll access", async () => {
        await expect(fetchRows(req({ user: { role: "Sales", accessOverrides: {} } }))).rejects.toMatchObject({ status: 403 });
    });
});

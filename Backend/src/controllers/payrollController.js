const CompensationProfile = require("../models/CompensationProfile");
const CommissionPlan = require("../models/CommissionPlan");
const BonusRule = require("../models/BonusRule");
const AttendancePolicy = require("../models/AttendancePolicy");
const PayrollAdjustment = require("../models/PayrollAdjustment");
const Payslip = require("../models/Payslip");
const { writeAudit } = require("../utils/audit");
const { httpError, fail, assertId } = require("../services/retailService");
const { featureDecision } = require("../middleware/accessMiddleware");
const { periodString } = require("../validation/payrollSchemas");
const payroll = require("../services/payroll/payrollRun");

/** Who manages the whole gym by default. Anyone else needs a grant on the access page. */
const MANAGER_ROLES = {
    payroll: ["Owner", "General Manager"],
    staff_attendance: ["Owner", "General Manager", "Accountant"],
};
/** Team leads manage only the role they lead. */
const TEAM_OF = { "Sales Manager": "Sales", "Head Coach": "Coach" };

const manages = (req, key) => featureDecision(req, key, MANAGER_ROLES[key]) === "allow";
const leadsTeam = (req) => Boolean(TEAM_OF[req.user.role]) && featureDecision(req, "payroll_team", Object.keys(TEAM_OF)) === "allow";
const managesPayroll = (req) => manages(req, "payroll");
const attendanceOn = (req) => Boolean(req.planFeatures?.includes("staff_attendance"));
const isSelf = (req, userId) => String(userId) === String(req.user.id);

/** Same error responses as the retail controllers. */
const handle = (fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (error) {
        fail(res, error);
    }
};

function parsePeriod(value) {
    const parsed = periodString.safeParse(value);
    if (!parsed.success) throw httpError(400, "Month must be YYYY-MM");
    return parsed.data;
}

/** Every payroll change is audited. */
const audit = (req, action, targetId, meta) =>
    writeAudit({ action, actor: req.user.id, actorRole: req.user.role, targetType: "payroll", targetId, meta, req });

/** The routes let every lead role in; this also refuses a lead whose Team Payroll was taken away. */
function assertManagerOrLead(req, key = "payroll") {
    if (!manages(req, key) && !leadsTeam(req)) throw httpError(403, "You do not have access to this feature");
}

/** Staff this request may see and manage: everyone, or the lead's own team. */
async function visibleStaff(req, key = "payroll") {
    assertManagerOrLead(req, key);
    const staff = await payroll.loadStaff(req.user.tenantId);
    return manages(req, key) ? staff : staff.filter((user) => user.role === TEAM_OF[req.user.role]);
}

async function assertVisible(req, userId, key = "payroll") {
    assertId(userId, "staff id");
    const person = (await visibleStaff(req, key)).find((user) => String(user._id) === String(userId));
    if (!person) throw httpError(404, "Staff member not found");
    return person;
}

/** Managers may also change the pay of someone who has left; leads only their current team. */
async function assertTeam(req, userId) {
    if (!managesPayroll(req)) await assertVisible(req, userId);
}

/** Nobody but the Owner changes their own pay. */
function assertNotSelf(req, userId) {
    if (req.user.role !== "Owner" && isSelf(req, userId)) throw httpError(403, "You cannot change your own pay");
}

// ── Staff and salaries ───────────────────────────────────────────────────────

const listStaff = handle(async (req, res) => {
    const staff = await visibleStaff(req);
    const profiles = await CompensationProfile.find({ userId: { $in: staff.map((user) => user._id) } }).sort({ effectiveFrom: 1 }).lean();
    const latest = new Map(profiles.map((profile) => [String(profile.userId), profile]));
    res.json({
        staff: staff.map((user) => ({
            _id: user._id,
            name: user.name,
            role: user.role,
            monthlyTarget: user.monthlyTarget || 0,
            disabled: user.disabled,
            profile: latest.get(String(user._id)) || null,
        })),
    });
});

const getProfile = handle(async (req, res) => {
    const user = await assertVisible(req, req.params.userId);
    const versions = await CompensationProfile.find({ userId: user._id }).sort({ effectiveFrom: -1 }).lean();
    res.json({ user: { _id: user._id, name: user.name, role: user.role }, versions });
});

/** Saves the terms from `effectiveFrom`: the same date edits that version, a new date adds one. */
const putProfile = handle(async (req, res) => {
    const user = await assertVisible(req, req.params.userId);
    assertNotSelf(req, user._id);
    const { effectiveFrom, ...terms } = req.body;
    const [plan, policy] = await Promise.all([
        terms.commissionPlanId ? CommissionPlan.exists({ _id: terms.commissionPlanId }) : true,
        terms.attendancePolicyId ? AttendancePolicy.exists({ _id: terms.attendancePolicyId }) : true,
    ]);
    if (!plan) throw httpError(404, "Commission plan not found");
    if (!policy) throw httpError(404, "Attendance policy not found");
    const before = await CompensationProfile.findOne({ userId: user._id, effectiveFrom }).lean();
    const profile = await CompensationProfile.findOneAndUpdate(
        { userId: user._id, effectiveFrom },
        { $set: terms },
        { upsert: true, new: true, runValidators: true },
    ).lean();
    await audit(req, "payroll_profile_updated", user._id, {
        name: user.name, effectiveFrom, before: before?.baseSalary ?? null, after: profile.baseSalary, ptGymCutPercent: profile.ptGymCutPercent,
    });
    res.json({ profile });
});

// ── Commission plans, bonus rules, attendance policies ──────────────────────

/** List, create, replace and delete one kind of payroll setting. `usedBy` is the salary field that points at it. */
function settingHandlers(Model, label, usedBy = null) {
    return {
        list: handle(async (req, res) => {
            assertManagerOrLead(req);
            res.json({ items: await Model.find({}).sort({ name: 1 }).lean() });
        }),
        create: handle(async (req, res) => {
            const item = await Model.create(req.body);
            await audit(req, "payroll_config_created", item._id, { label, name: item.name });
            res.status(201).json({ item });
        }),
        update: handle(async (req, res) => {
            assertId(req.params.id);
            const item = await Model.findOneAndUpdate({ _id: req.params.id }, { $set: req.body }, { new: true, runValidators: true }).lean();
            if (!item) throw httpError(404, `${label} not found`);
            await audit(req, "payroll_config_updated", item._id, { label, after: req.body });
            res.json({ item });
        }),
        remove: handle(async (req, res) => {
            assertId(req.params.id);
            if (usedBy && await CompensationProfile.exists({ [usedBy]: req.params.id })) {
                throw httpError(409, `This is used in a staff salary, so it cannot be deleted`);
            }
            const item = await Model.findOneAndDelete({ _id: req.params.id }).lean();
            if (!item) throw httpError(404, `${label} not found`);
            await audit(req, "payroll_config_deleted", item._id, { label, name: item.name });
            res.json({ message: `${label} deleted` });
        }),
    };
}

const commissionPlans = settingHandlers(CommissionPlan, "Commission plan", "commissionPlanId");
const bonusRules = settingHandlers(BonusRule, "Bonus rule");
const attendancePolicies = settingHandlers(AttendancePolicy, "Attendance policy", "attendancePolicyId");

// ── Manual bonuses and deductions ────────────────────────────────────────────

const refresh = (req, { userId, period }) =>
    payroll.refreshDraftPayslip({ tenantId: req.user.tenantId, period, userId: String(userId), attendanceOn: attendanceOn(req) });

const listAdjustments = handle(async (req, res) => {
    const period = parsePeriod(req.query.period);
    const staff = await visibleStaff(req);
    const personOf = new Map(staff.map((user) => [String(user._id), user]));
    const items = await PayrollAdjustment.find({ period, userId: { $in: staff.map((user) => user._id) } })
        .sort({ createdAt: -1 })
        .populate("createdBy", "name")
        .lean();
    res.json({
        items: items.map((item) => {
            const { name, role } = personOf.get(String(item.userId));
            return { ...item, userName: name, userRole: role };
        }),
    });
});

const createAdjustment = handle(async (req, res) => {
    const { userId, period, kind } = req.body;
    const user = await assertVisible(req, userId);
    assertNotSelf(req, userId);
    await payroll.assertMonthOpen(period);
    if (!(await CompensationProfile.exists({ userId }))) throw httpError(400, `Set a salary for ${user.name} first`);
    const item = await PayrollAdjustment.create({ ...req.body, status: "pending", createdBy: req.user.id });
    await refresh(req, item);
    await audit(req, "payroll_adjustment_created", item._id, { name: user.name, period, kind, amount: item.amount, reason: item.reason });
    res.status(201).json({ item });
});

/** Cancel an adjustment. */
const voidAdjustment = handle(async (req, res) => {
    assertId(req.params.id);
    const found = await PayrollAdjustment.findOne({ _id: req.params.id }).lean();
    if (!found) throw httpError(404, "Adjustment not found");
    await assertTeam(req, found.userId);
    assertNotSelf(req, found.userId);
    await payroll.assertMonthOpen(found.period);
    const item = await PayrollAdjustment.findOneAndUpdate(
        { _id: found._id, status: "pending" },
        { $set: { status: "void", decidedBy: req.user.id } },
        { new: true },
    ).lean();
    if (!item) throw httpError(409, "This adjustment was already changed");
    await refresh(req, item);
    await audit(req, "payroll_adjustment_voided", item._id, { period: item.period, kind: item.kind, amount: item.amount });
    res.json({ item });
});

// ── Monthly runs ─────────────────────────────────────────────────────────────

/** The month's run with the payslips this request may see. `run` is null before the first calculation. */
const getRun = handle(async (req, res) => {
    const period = parsePeriod(req.params.period);
    const manager = managesPayroll(req);
    const [run, staff, profiled] = await Promise.all([
        payroll.findRun(period).catch((error) => {
            if (error.status === 404) return null;
            throw error;
        }),
        visibleStaff(req),
        CompensationProfile.distinct("userId"),
    ]);
    const payslips = run
        ? await Payslip.find({ runId: run._id, ...(manager ? {} : { userId: { $in: staff.map((user) => user._id) } }) })
            .sort({ userName: 1 })
            .lean()
        : [];
    const hasProfile = new Set(profiled.map(String));
    res.json({
        run,
        payslips,
        withoutSalary: staff
            .filter((user) => user.role !== "Owner" && !user.disabled && !hasProfile.has(String(user._id)))
            .map((user) => user.name),
    });
});

const generateRun = handle(async (req, res) => {
    const period = parsePeriod(req.params.period);
    const run = await payroll.generateRun({ tenantId: req.user.tenantId, period, actorId: req.user.id, attendanceOn: attendanceOn(req) });
    await audit(req, "payroll_run_generated", run._id, { period });
    res.json({ run });
});

const approveRun = handle(async (req, res) => {
    const period = parsePeriod(req.params.period);
    const run = await payroll.approveRun({ period, actorId: req.user.id });
    await audit(req, "payroll_run_approved", run._id, { period });
    res.json({ run });
});

const payRun = handle(async (req, res) => {
    const period = parsePeriod(req.params.period);
    const { method, payslipIds } = req.body;
    const { run, paidCount } = await payroll.payRun({ period, payslipIds, method, actorId: req.user.id });
    await audit(req, "payroll_run_paid", run._id, { period, method, paidCount, payslipIds: payslipIds || "all" });
    res.json({ run, paidCount });
});

const patchPayslip = handle(async (req, res) => {
    assertId(req.params.id, "payslip id");
    const slip = await Payslip.findOne({ _id: req.params.id }).lean();
    if (!slip) throw httpError(404, "Payslip not found");
    await assertTeam(req, slip.userId);
    assertNotSelf(req, slip.userId);
    const { commission, line } = req.body;
    const who = { by: req.user.id, byName: req.user.name || "", at: new Date() };

    let { commissionOverride = null, lineOverrides = [] } = slip;
    if (commission !== undefined) {
        if (commission && !slip.lines.some((l) => l.key === "commission")) throw httpError(400, "This payslip has no commission");
        commissionOverride = commission && { ...commission, ...who };
    }
    if (line) {
        if (line.key === "commission") throw httpError(400, "Change the commission by its achievement or rate");
        if (!slip.lines.some((l) => l.key === line.key)) throw httpError(404, "Payslip line not found");
        lineOverrides = lineOverrides.filter((o) => o.key !== line.key);
        if (line.amount !== null) lineOverrides.push({ ...line, ...who });
    }
    const updated = await payroll.overridePayslip(slip, { commissionOverride, lineOverrides });
    await audit(req, "payslip_overridden", slip._id, { name: slip.userName, period: slip.period, change: req.body, before: slip.net, after: updated.net });
    res.json({ payslip: updated });
});

// ── My pay ───────────────────────────────────────────────────────────────────

/** Own payslips (approved months only: drafts still change) and this month so far. */
const getMyPay = handle(async (req, res) => {
    const [payslips, estimate] = await Promise.all([
        Payslip.find({ userId: req.user.id, status: { $ne: "draft" } }).sort({ period: -1 }).limit(24).lean(),
        payroll.estimatePay({ tenantId: req.user.tenantId, userId: req.user.id, attendanceOn: attendanceOn(req) }),
    ]);
    res.json({ payslips, estimate });
});

const getEstimate = handle(async (req, res) => {
    const user = isSelf(req, req.params.userId) ? { _id: req.user.id } : await assertVisible(req, req.params.userId);
    const estimate = await payroll.estimatePay({ tenantId: req.user.tenantId, userId: String(user._id), attendanceOn: attendanceOn(req) });
    res.json({ estimate });
});

module.exports = {
    handle,
    parsePeriod,
    visibleStaff,
    assertVisible,
    assertNotSelf,
    audit,
    listStaff,
    getProfile,
    putProfile,
    commissionPlans,
    bonusRules,
    attendancePolicies,
    listAdjustments,
    createAdjustment,
    voidAdjustment,
    getRun,
    generateRun,
    approveRun,
    payRun,
    patchPayslip,
    getMyPay,
    getEstimate,
};

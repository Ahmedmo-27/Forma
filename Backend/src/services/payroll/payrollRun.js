const Member = require("../../models/Member");
const CompensationProfile = require("../../models/CompensationProfile");
const CommissionPlan = require("../../models/CommissionPlan");
const BonusRule = require("../../models/BonusRule");
const AttendancePolicy = require("../../models/AttendancePolicy");
const StaffShift = require("../../models/StaffShift");
const StaffAttendance = require("../../models/StaffAttendance");
const PayrollAdjustment = require("../../models/PayrollAdjustment");
const PayrollRun = require("../../models/PayrollRun");
const Payslip = require("../../models/Payslip");
const { findStaffInTenant, withMembershipContext } = require("../../utils/staffMembership");
const { loadAttributableDropIns } = require("../../utils/salesCredit");
const { cairoDayBounds } = require("../../utils/revenueUtils");
const { httpError } = require("../retailService");
const { monthOf, hasLeft, ruleRange, computePayslip, finalize, memoPtValues, todayKey } = require("./computePayslip");

const PT_METRICS = ["pt_sessions_delivered", "pt_clients_active"];
const COACH_ROLES = ["Coach", "Head Coach"];
const ADJUSTMENTS_IN_PAY = ["pending", "applied"];

const SUB_FIELDS = ["startDate", "endDate", "createdAt", "pricePaid", "packageSnapshot", "package", "refundAmount", "refunded",
    "refundedAt", "cancelled", "cancelledAt", "transferFee", "transferredFrom", "isRenewal", "isUpgrade", "salesManager", "createdBy"]
    .map((field) => `subscriptions.${field}`).join(" ");

function groupByUser(rows) {
    const groups = new Map();
    for (const row of rows) {
        const key = String(row.userId);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    return groups;
}

/** Everyone in the gym with the role they hold here (disabled staff stay payable for past work). */
async function loadStaff(tenantId) {
    const rows = await findStaffInTenant(tenantId, {}, {
        select: "name email role monthlyTarget status tenantId memberships allowedLocationIds canAccessAllLocations",
        sort: { name: 1 },
    });
    return rows.map((user) => {
        const member = withMembershipContext(user, tenantId);
        return { ...(member || user), disabled: !member || user.status === "disabled" };
    });
}

/**
 * Everything the payslips of one month are computed from, loaded once for all staff.
 * @param {string[]|null} userIds limit to these people
 */
async function loadPayrollData({ tenantId, period, attendanceOn = false, userIds = null, now = new Date() }) {
    const month = monthOf(period);
    const only = userIds ? { userId: { $in: userIds } } : {};
    const [staff, profiles, plans, policies, allRules, shifts, attendance, adjustments] = await Promise.all([
        loadStaff(tenantId),
        CompensationProfile.find({ ...only, effectiveFrom: { $lte: month.to } }).sort({ effectiveFrom: 1 }).lean(),
        CommissionPlan.find({}).lean(),
        AttendancePolicy.find({}).lean(),
        BonusRule.find({ active: true }).lean(),
        attendanceOn ? StaffShift.find(only).lean() : [],
        attendanceOn ? StaffAttendance.find({ ...only, date: { $gte: month.from, $lte: month.to } }).lean() : [],
        PayrollAdjustment.find({ ...only, period, status: { $in: ADJUSTMENTS_IN_PAY } }).sort({ createdAt: 1 }).lean(),
    ]);

    const byUser = { profiles: groupByUser(profiles), attendance: groupByUser(attendance), adjustments: groupByUser(adjustments) };
    const shiftOf = new Map(shifts.map((shift) => [String(shift.userId), shift]));
    const people = staff.filter((user) => byUser.profiles.has(String(user._id))).map((user) => {
        const id = String(user._id);
        return {
            user,
            versions: byUser.profiles.get(id),
            shift: shiftOf.get(id) || null,
            attendance: byUser.attendance.get(id) || [],
            adjustments: byUser.adjustments.get(id) || [],
        };
    });

    // A custom bonus can reach back before this month.
    const bonusRules = allRules.filter((rule) => ruleRange(rule, period));
    const from = bonusRules.map((rule) => ruleRange(rule, period).from).concat(month.from).sort()[0];
    const { start, end } = cairoDayBounds(from, month.to);

    const needSales = people.some((p) => p.versions.some((v) => v.commissionPlanId))
        || bonusRules.some((rule) => !PT_METRICS.includes(rule.metric));
    const needPt = people.some((p) => COACH_ROLES.includes(p.user.role) || p.versions.some((v) => v.ptGymCutPercent != null))
        || bonusRules.some((rule) => PT_METRICS.includes(rule.metric));
    if (needSales) require("../../models/Package");
    const [salesMembers, dropIns, ptMembers] = people.length ? await Promise.all([
        needSales
            ? Member.find({ subscriptions: { $elemMatch: { startDate: { $gte: start, $lte: end } } } })
                .select(`assignedSales ${SUB_FIELDS}`)
                .populate("subscriptions.package", "name price")
                .lean()
            : [],
        needSales ? loadAttributableDropIns({ from: start, to: end }) : [],
        needPt
            ? Member.find({ userlog: { $elemMatch: { type: "pt-session", createdAt: { $gte: start, $lte: end } } } })
                .select(`current_couch used_PT_sessions pt_subscriptions userlog.type userlog.createdAt userlog.coachId userlog.sessionCount userlog.sessionValue userlog.ptSubscriptionId ${SUB_FIELDS}`)
                .lean()
            : [],
    ]) : [[], [], []];

    return {
        period,
        today: todayKey(now),
        attendanceOn,
        staff,
        people,
        salesRepIds: staff.filter((user) => user.role === "Sales").map((user) => String(user._id)),
        plans: new Map(plans.map((plan) => [String(plan._id), plan])),
        policies: new Map(policies.map((policy) => [String(policy._id), policy])),
        bonusRules,
        salesMembers,
        dropIns,
        ptMembers,
        ptValuesOf: memoPtValues(),
    };
}

const locked = () => httpError(409, "This month's payroll is already approved and cannot be changed", "PAYROLL_LOCKED");
const isDuplicateKey = (error) => error?.code === 11000;

/** Payslip updates for these people. Saved overrides are kept; only draft slips are touched. */
async function writePayslips(run, data) {
    const existing = await Payslip.find({ runId: run._id }).lean();
    const slipOf = new Map(existing.map((slip) => [String(slip.userId), slip]));
    const monthStart = monthOf(run.period).from;
    const ops = [];
    for (const person of data.people) {
        const userId = String(person.user._id);
        const old = slipOf.get(userId);
        const { rules, ...slip } = computePayslip(person, data, old);
        const empty = hasLeft(person.versions, monthStart) && slip.lines.every((line) => !line.amount);
        const filter = { runId: run._id, userId: person.user._id, status: "draft" };
        if (empty) ops.push({ deleteOne: { filter } });
        else ops.push({ updateOne: {
            filter,
            update: { $set: { ...slip, period: run.period, userName: person.user.name, roleSnapshot: person.user.role } },
            upsert: true,
        } });
    }
    if (!ops.length) return;
    try {
        await Payslip.bulkWrite(ops, { ordered: false });
    } catch (error) {
        // The slip exists but is no longer a draft: the run was approved meanwhile.
        if (isDuplicateKey(error)) throw locked();
        throw error;
    }
}

/**
 * Calculate (or recalculate) a draft month. Approving is refused while
 * generatedAt is empty, so it never locks half-written payslips.
 */
async function generateRun({ tenantId, period, actorId, attendanceOn, now = new Date() }) {
    if (period > todayKey(now).slice(0, 7)) throw httpError(400, "This month has not started yet");
    let run;
    try {
        run = await PayrollRun.findOneAndUpdate(
            { period, status: "draft" },
            { $set: { generatedAt: null, generatedBy: actorId } },
            { upsert: true, new: true },
        );
    } catch (error) {
        if (isDuplicateKey(error)) throw locked();
        throw error;
    }
    const data = await loadPayrollData({ tenantId, period, attendanceOn, now });
    await writePayslips(run, data);
    const done = await PayrollRun.findOneAndUpdate(
        { _id: run._id, status: "draft" },
        { $set: { generatedAt: now } },
        { new: true },
    );
    if (!done) throw locked();
    return done;
}

/** Put a new or voided adjustment on the person's draft payslip, when the month was already calculated. */
async function refreshDraftPayslip({ tenantId, period, userId, attendanceOn }) {
    // Touching the run makes an approval that started before this change fail.
    const run = await PayrollRun.findOneAndUpdate({ period, status: "draft" }, { $set: { updatedAt: new Date() } }, { new: true });
    if (!run) return;
    await writePayslips(run, await loadPayrollData({ tenantId, period, attendanceOn, userIds: [userId] }));
}

async function assertMonthOpen(period) {
    const run = await PayrollRun.findOne({ period }).select("status").lean();
    if (run && run.status !== "draft") throw locked();
}

async function findRun(period) {
    const run = await PayrollRun.findOne({ period }).lean();
    if (!run) throw httpError(404, "Payroll for this month has not been calculated yet");
    return run;
}

/** Save a manager's override and redo the totals from the stored numbers. */
async function overridePayslip(slip, { commissionOverride, lineOverrides }) {
    const run = await PayrollRun.findOneAndUpdate({ _id: slip.runId, status: "draft" }, { $set: { updatedAt: new Date() } });
    if (!run) throw locked();
    const updated = await Payslip.findOneAndUpdate(
        { _id: slip._id, status: "draft", updatedAt: slip.updatedAt },
        { $set: { commissionOverride, lineOverrides, ...finalize(slip.lines, commissionOverride, lineOverrides) } },
        { new: true, runValidators: true },
    ).lean();
    if (!updated) throw httpError(409, "This payslip was just changed by someone else. Reload and try again.");
    return updated;
}

async function approveRun({ period, actorId, now = new Date() }) {
    const run = await findRun(period);
    if (run.status !== "draft") throw locked();
    const { end } = cairoDayBounds(monthOf(period).from, monthOf(period).to);
    if (now <= end) throw httpError(400, "Payroll can be approved after the month ends");
    if (!run.generatedAt || new Date(run.generatedAt) <= end) {
        throw httpError(409, "Recalculate this month before approving it", "PAYROLL_RECALCULATE");
    }

    const [slips, open] = await Promise.all([
        Payslip.find({ runId: run._id }).lean(),
        PayrollAdjustment.find({ period, status: "pending" }).lean(),
    ]);
    if (!slips.length) throw httpError(400, "There are no payslips to approve");
    // Salaries, rules or attendance changed after the calculation: the payslips are out of date.
    const changed = { updatedAt: { $gt: run.generatedAt } };
    const month = monthOf(period);
    const stale = await Promise.all([
        ...[CompensationProfile, CommissionPlan, BonusRule, AttendancePolicy, StaffShift].map((Model) => Model.exists(changed)),
        StaffAttendance.exists({ ...changed, date: { $gte: month.from, $lte: month.to } }),
    ]);
    if (stale.some(Boolean)) {
        throw httpError(409, "Salaries, rules, or attendance changed. Recalculate this month before approving it", "PAYROLL_RECALCULATE");
    }
    const keys = new Set(slips.flatMap((slip) => slip.lines.map((line) => line.key)));
    if (open.some((a) => !keys.has(`adj:${a._id}`))) {
        throw httpError(409, "Recalculate this month before approving it", "PAYROLL_RECALCULATE");
    }
    const negative = slips.filter((slip) => slip.net < 0).map((slip) => slip.userName);
    if (negative.length) {
        throw httpError(409, `Deductions are more than the pay for: ${negative.join(", ")}`, "PAYROLL_NEGATIVE_NET");
    }

    // updatedAt: any recalculation or edit since the checks above makes this miss.
    const approved = await PayrollRun.findOneAndUpdate(
        { _id: run._id, status: "draft", updatedAt: run.updatedAt },
        { $set: { status: "approved", approvedAt: now, approvedBy: actorId } },
        { new: true },
    ).lean();
    if (!approved) throw httpError(409, "Payroll was just changed by someone else. Reload and try again.");
    await Promise.all([
        Payslip.updateMany({ runId: run._id, status: "draft" }, { $set: { status: "approved" } }),
        PayrollAdjustment.updateMany({ _id: { $in: open.map((a) => a._id) } }, { $set: { status: "applied" } }),
    ]);
    return approved;
}

/** Record that approved payslips were paid. Without payslipIds, pays everyone still unpaid. */
async function payRun({ period, payslipIds = null, method, actorId, now = new Date() }) {
    const run = await findRun(period);
    if (run.status !== "approved") {
        throw httpError(409, run.status === "paid" ? "This month is already paid" : "Approve the payroll before paying it");
    }
    const result = await Payslip.updateMany(
        { runId: run._id, status: "approved", ...(payslipIds ? { _id: { $in: payslipIds } } : {}) },
        { $set: { status: "paid", paidAt: now, paidBy: actorId, paymentMethod: method } },
    );
    if (!result.modifiedCount) throw httpError(409, "These payslips are already paid");
    const unpaid = await Payslip.countDocuments({ runId: run._id, status: { $ne: "paid" } });
    if (!unpaid) {
        await PayrollRun.updateOne({ _id: run._id, status: "approved" }, { $set: { status: "paid", paidAt: now, paidBy: actorId } });
    }
    return { run: await findRun(period), paidCount: result.modifiedCount };
}

/** This month so far for one person, calculated live and never saved. Null when no salary is set. */
async function estimatePay({ tenantId, userId, attendanceOn, now = new Date() }) {
    const period = todayKey(now).slice(0, 7);
    const data = await loadPayrollData({ tenantId, period, attendanceOn, userIds: [userId], now });
    const person = data.people[0];
    if (!person) return null;
    return { period, ...computePayslip(person, data) };
}

module.exports = {
    loadStaff,
    loadPayrollData,
    generateRun,
    refreshDraftPayslip,
    assertMonthOpen,
    findRun,
    overridePayslip,
    approveRun,
    payRun,
    estimatePay,
};

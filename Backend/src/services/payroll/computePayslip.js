const { toCents, fromCents, roundMoney } = require("../../utils/retailMath");
const { cairoDayBounds, dayKey, CAIRO_ZONE } = require("../../utils/revenueUtils");
const { eachDateKey } = require("../../utils/scheduleTime");
const { addLocalDays, weekdayOfKey } = require("../bi/time");
const { creditedInRange } = require("../../utils/salesCredit");
const { ptSessionValues, ptLogCoachId, sessionsOf } = require("./ptSessionValue");

/**
 * Payslip math. No database here: everything is computed from the data that
 * payrollRun.loadPayrollData() collected for the month.
 */

/** "2026-11" -> first and last day, day count. */
function monthOf(period) {
    const [year, month] = period.split("-").map(Number);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { from: `${period}-01`, to: `${period}-${String(days).padStart(2, "0")}`, days };
}

/** Profile version in force on a day (versions sorted by effectiveFrom). */
function profileOn(versions, day) {
    let current = null;
    for (const version of versions) if (version.effectiveFrom <= day) current = version;
    return current;
}

/** True when the salary was stopped (a 0 version after a paid one). */
function hasLeft(versions, day) {
    const current = profileOn(versions, day);
    return Boolean(current) && !(current.baseSalary > 0)
        && versions.some((v) => v.effectiveFrom < current.effectiveFrom && v.baseSalary > 0);
}

function computeBase(versions, period) {
    const month = monthOf(period);
    const segments = [];
    versions.forEach((version, i) => {
        const from = version.effectiveFrom > month.from ? version.effectiveFrom : month.from;
        const next = versions[i + 1];
        const until = next ? addLocalDays(next.effectiveFrom, -1) : month.to;
        const to = until < month.to ? until : month.to;
        if (from > to) return;
        segments.push({ from, to, days: Number(to.slice(8)) - Number(from.slice(8)) + 1, baseSalary: version.baseSalary });
    });
    const amount = roundMoney(segments.reduce((sum, s) => sum + (s.baseSalary * s.days) / month.days, 0));
    return { amount, calc: { segments, daysInMonth: month.days } };
}

/** Exact up to rounding of one division, so 199,999.99 of 200,000 stays below 100. Null without a target. */
function achievementPct(achieved, target) {
    const targetCents = toCents(target);
    return targetCents > 0 ? (toCents(achieved) * 100) / targetCents : null;
}

// Display only: 99.999% must not read as 100%.
const floorPct = (pct) => (pct === null ? null : Math.floor(pct * 100 + 1e-6) / 100);

/** Highest tier whose minimum is reached. Tiers are stored in ascending order. */
function pickTier(tiers, pct) {
    let hit = null;
    for (const tier of tiers || []) if (pct >= tier.minAchievementPct) hit = tier;
    return hit;
}

function commissionLine({ plan, target, netSales }) {
    const pct = achievementPct(netSales, target);
    const tier = pct === null ? null : pickTier(plan.tiers, pct);
    const ratePct = tier?.ratePct || 0;
    return {
        key: "commission",
        kind: "commission",
        label: plan.name,
        computedAmount: roundMoney((netSales * ratePct) / 100),
        calc: {
            target: target || 0,
            achieved: roundMoney(netSales),
            achievementPct: floorPct(pct),
            tierPct: tier?.minAchievementPct ?? null,
            ratePct,
            tiers: plan.tiers.map(({ minAchievementPct, ratePct: rate }) => ({ minAchievementPct, ratePct: rate })),
        },
    };
}

/** Rate and amount a manager's override gives. An explicit rate beats a tier. */
function overriddenCommission(calc, override) {
    const tier = override.achievementPct == null ? null : pickTier(calc.tiers, override.achievementPct);
    const ratePct = override.ratePct ?? tier?.ratePct ?? 0;
    return { ratePct, tierPct: override.ratePct == null ? tier?.minAchievementPct ?? null : null, amount: roundMoney((calc.achieved * ratePct) / 100) };
}

/** Sessions a coach delivered in [start, end] and what they were worth. */
function coachSessions(ptMembers, userId, { start, end }, valuesOf) {
    const result = { sessions: 0, value: 0, clients: 0, unpriced: 0 };
    for (const member of ptMembers) {
        let seen = false;
        for (const [log, worth] of valuesOf(member)) {
            const at = new Date(log.createdAt).getTime();
            if (!(at >= start.getTime() && at <= end.getTime())) continue;
            if (ptLogCoachId(log, member) !== userId) continue;
            result.sessions += sessionsOf(log);
            result.value += worth.value;
            result.unpriced += worth.unpriced;
            seen = true;
        }
        if (seen) result.clients += 1;
    }
    result.value = roundMoney(result.value);
    return result;
}

function compare(value, operator, threshold) {
    if (operator === ">") return value > threshold;
    if (operator === "=") return value === threshold;
    return value >= threshold;
}

/** The days a rule is measured on, or null when it does not pay in this month. */
function ruleRange(rule, period) {
    const month = monthOf(period);
    if (rule.period?.type !== "custom") return { from: month.from, to: month.to };
    const { startDate, endDate } = rule.period;
    return endDate >= month.from && endDate <= month.to ? { from: startDate, to: endDate } : null;
}

/** Monthly target spread over the days of a range (a full month gives the target itself). */
function targetForRange(monthlyTarget, { from, to }) {
    const days = new Map();
    for (const day of eachDateKey(from, to)) days.set(day.slice(0, 7), (days.get(day.slice(0, 7)) || 0) + 1);
    return [...days].reduce((sum, [period, count]) => sum + (monthlyTarget * count) / monthOf(period).days, 0);
}

/** Charging by the minute never costs more than being absent that day. */
function lateCharge(policy, minutes, absenceCost) {
    if (policy.latePenalty === "per_minute") return Math.min(policy.lateAmount * minutes, absenceCost || Infinity);
    if (policy.latePenalty === "per_incident") return policy.lateAmount;
    let amount = 0;
    for (const tier of policy.lateTiers || []) if (minutes >= tier.fromMinutes) amount = tier.amount;
    return amount;
}

/** Scheduled days before today with no record at all. */
function missedDays({ versions, shift, recordedDays, period, today }) {
    if (!shift) return [];
    const month = monthOf(period);
    const weekdays = new Set(shift.days.map((d) => d.weekday));
    const from = [month.from, shift.startsOn, versions[0].effectiveFrom].sort().at(-1);
    const yesterday = addLocalDays(today, -1);
    const to = yesterday < month.to ? yesterday : month.to;
    return eachDateKey(from, to).filter((day) =>
        weekdays.has(weekdayOfKey(day, CAIRO_ZONE)) && !recordedDays.has(day) && !hasLeft(versions, day));
}

function attendanceLines({ versions, policy, shift, records, period, today }) {
    const month = monthOf(period);
    const lines = [];
    const weekdays = new Set((shift?.days || []).map((d) => d.weekday));
    const workingDays = eachDateKey(month.from, month.to).filter((day) => weekdays.has(weekdayOfKey(day, CAIRO_ZONE))).length || month.days;
    const absenceCost = (day) => (policy.absencePenalty === "fixed"
        ? policy.absenceAmount
        : (profileOn(versions, day)?.baseSalary || 0) / workingDays);

    const late = records.filter((r) => r.status === "late").sort((a, b) => a.date.localeCompare(b.date));
    const charged = late.slice(policy.freeLateIncidents || 0);
    const lateAmount = roundMoney(charged.reduce((sum, r) => sum + lateCharge(policy, r.lateMinutes, absenceCost(r.date)), 0));
    if (lateAmount > 0) {
        lines.push({
            key: "late",
            kind: "deduction",
            label: policy.name,
            computedAmount: lateAmount,
            calc: {
                incidents: late.length,
                freeIncidents: policy.freeLateIncidents || 0,
                minutes: charged.reduce((sum, r) => sum + r.lateMinutes, 0),
                penalty: policy.latePenalty,
                days: charged.map((r) => ({ date: r.date, minutes: r.lateMinutes })),
            },
        });
    }

    const recordedDays = new Set(records.map((r) => r.date));
    const absent = records.filter((r) => r.status === "absent").map((r) => r.date)
        .concat(missedDays({ versions, shift, recordedDays, period, today }))
        .sort();
    const absenceAmount = roundMoney(absent.reduce((sum, day) => sum + absenceCost(day), 0));
    if (absenceAmount > 0) {
        lines.push({
            key: "absence",
            kind: "deduction",
            label: policy.name,
            computedAmount: absenceAmount,
            calc: { days: absent, workingDays, penalty: policy.absencePenalty },
        });
    }
    return lines;
}

/**
 * Amounts and totals after the manager's edits. Runs on a fresh calculation and
 * again when only an override changes, so both always agree.
 */
function finalize(lines, commissionOverride = null, lineOverrides = []) {
    const byKey = new Map(lineOverrides.map((o) => [o.key, o]));
    let gross = 0;
    let deductions = 0;
    const finished = lines.map((line) => {
        let amount = line.computedAmount;
        let override = null;
        if (line.key === "commission" && commissionOverride) {
            const result = overriddenCommission(line.calc, commissionOverride);
            amount = result.amount;
            const { achievementPct: pct, reason, by, byName, at } = commissionOverride;
            override = { achievementPct: pct ?? null, tierPct: result.tierPct, ratePct: result.ratePct, reason, by, byName, at };
        } else if (byKey.has(line.key)) {
            const { amount: fixed, reason, by, byName, at } = byKey.get(line.key);
            amount = roundMoney(fixed);
            override = { amount, reason, by, byName, at };
        }
        if (line.kind === "deduction") deductions += toCents(amount);
        else gross += toCents(amount);
        return { ...line, amount, override };
    });
    return {
        lines: finished,
        gross: fromCents(gross),
        deductionsTotal: fromCents(deductions),
        net: fromCents(gross - deductions),
    };
}

/**
 * One person's payslip for one month.
 * @param {object} person {user, versions, shift, attendance, adjustments} for this person
 * @param {object} data   the shared month data (see loadPayrollData)
 * @param {object} edits  {commissionOverride, lineOverrides} kept from the existing payslip
 * @returns payslip fields plus `rules`, the progress of every bonus rule that applies
 */
function computePayslip(person, data, edits = {}) {
    const { user, versions } = person;
    const { period, plans, policies, bonusRules, today } = data;
    const userId = String(user._id);
    const month = monthOf(period);
    const profile = profileOn(versions, month.to);
    const warnings = [];
    const lines = [];

    const base = computeBase(versions, period);
    lines.push({ key: "base", kind: "base", label: "", computedAmount: base.amount, calc: base.calc });

    // A Sales Manager is paid on the whole team's sales, like their target.
    const sellerIds = user.role === "Sales Manager" ? [...new Set([...data.salesRepIds, userId])] : [userId];
    const monthlyTarget = Number(user.monthlyTarget) || 0;
    const boundsOf = ({ from, to }) => cairoDayBounds(from, to);
    const salesIn = (range) => creditedInRange(data.salesMembers, sellerIds, boundsOf(range), data.dropIns);
    const sessionsIn = (range) => coachSessions(data.ptMembers, userId, boundsOf(range), data.ptValuesOf);
    const wholeMonth = { from: month.from, to: month.to };

    const plan = profile.commissionPlanId ? plans.get(String(profile.commissionPlanId)) : null;
    if (plan) {
        lines.push(commissionLine({ plan, target: monthlyTarget, netSales: salesIn(wholeMonth).netSales }));
        if (!monthlyTarget) warnings.push("NO_TARGET");
    }

    const delivered = sessionsIn(wholeMonth);
    const cut = profile.ptGymCutPercent;
    if (delivered.sessions && (cut === null || cut === undefined)) warnings.push("NO_PT_CUT");
    else if (delivered.sessions) {
        lines.push({
            key: "pt_share",
            kind: "pt_share",
            label: "",
            computedAmount: roundMoney((delivered.value * (100 - cut)) / 100),
            calc: { ...delivered, gymCutPercent: cut },
        });
        if (delivered.unpriced) warnings.push("PT_UNPRICED");
    }

    const rules = [];
    for (const rule of bonusRules) {
        const applies = (rule.appliesTo?.roles || []).includes(user.role)
            || (rule.appliesTo?.userIds || []).some((id) => String(id) === userId);
        const range = applies ? ruleRange(rule, period) : null;
        if (!range) continue;
        let value;
        let target = null;
        if (rule.metric === "pt_sessions_delivered") value = sessionsIn(range).sessions;
        else if (rule.metric === "pt_clients_active") value = sessionsIn(range).clients;
        else {
            const sales = salesIn(range);
            target = targetForRange(monthlyTarget, range);
            value = {
                sales_achievement_pct: achievementPct(sales.netSales, target),
                net_sales: roundMoney(sales.netSales),
                new_contracts: sales.newContracts,
                renewals: sales.renewals,
            }[rule.metric];
        }
        const earned = value !== null && compare(value, rule.operator, rule.threshold);
        const shown = rule.metric === "sales_achievement_pct" ? floorPct(value) : value;
        const calc = {
            metric: rule.metric,
            operator: rule.operator,
            threshold: rule.threshold,
            value: shown,
            reward: { type: rule.reward.type, value: rule.reward.value },
            ...range,
        };
        rules.push({ name: rule.name, earned, ...calc });
        if (!earned) continue;
        const of = { amount: 100, percent_of_base: base.amount, percent_of_metric: value }[rule.reward.type];
        lines.push({
            key: `rule:${rule._id}`,
            kind: "bonus",
            label: rule.name,
            computedAmount: roundMoney((of * rule.reward.value) / 100),
            calc,
        });
    }

    const policy = profile.attendancePolicyId ? policies.get(String(profile.attendancePolicyId)) : null;
    if (data.attendanceOn && policy) {
        lines.push(...attendanceLines({ versions, policy, shift: person.shift, records: person.attendance, period, today }));
    }

    for (const adjustment of person.adjustments) {
        lines.push({
            key: `adj:${adjustment._id}`,
            kind: adjustment.kind,
            label: adjustment.reason,
            computedAmount: roundMoney(adjustment.amount),
            calc: { manual: true },
        });
    }

    return {
        ...finalize(lines, edits.commissionOverride || null, edits.lineOverrides || []),
        warnings,
        rules,
    };
}

/** Replays each member's PT history once, however many coaches and rules ask. */
function memoPtValues() {
    const cache = new Map();
    return (member) => {
        if (!cache.has(member)) cache.set(member, ptSessionValues(member));
        return cache.get(member);
    };
}

module.exports = {
    monthOf,
    profileOn,
    hasLeft,
    ruleRange,
    missedDays,
    pickTier,
    achievementPct,
    finalize,
    computePayslip,
    memoPtValues,
    todayKey: (now = new Date()) => dayKey(now),
};

import { describe, expect, it } from "vitest";
import { computePayslip, finalize, memoPtValues } from "./computePayslip.js";
import { ptSessionStamp, ptSessionValues } from "./ptSessionValue.js";
import { arrivalStatus } from "./attendance.js";

const REP = "a".repeat(24);
const COACH = "b".repeat(24);
const PLAN = { _id: "plan1", name: "Reps", tiers: [
    { minAchievementPct: 0, ratePct: 0 },
    { minAchievementPct: 95, ratePct: 2 },
    { minAchievementPct: 100, ratePct: 4 },
    { minAchievementPct: 120, ratePct: 6 },
] };

const rep = (over = {}) => ({ _id: REP, name: "Rep", role: "Sales", monthlyTarget: 200000, ...over });
const coach = (over = {}) => ({ _id: COACH, name: "Coach", role: "Coach", ...over });
const version = (over = {}) => ({ baseSalary: 6000, commissionPlanId: null, ptGymCutPercent: null, attendancePolicyId: null, effectiveFrom: "2026-01-01", ...over });
const sale = (price, over = {}) => ({ assignedSales: REP, subscriptions: [{ startDate: "2026-11-10T10:00:00Z", pricePaid: price, ...over }] });

/** Payslip of one person for November 2026 (30 days). */
function slip({ user = rep(), versions = [version({ commissionPlanId: "plan1" })], shift = null, attendance = [], adjustments = [], edits, ...data }) {
    return computePayslip({ user, versions, shift, attendance, adjustments }, {
        period: "2026-11", today: "2026-12-05", attendanceOn: true, salesRepIds: [REP],
        plans: new Map([["plan1", PLAN]]), policies: new Map(), bonusRules: [],
        salesMembers: [], dropIns: [], ptMembers: [], ptValuesOf: memoPtValues(), ...data,
    }, edits);
}
const line = (result, key) => result.lines.find((l) => l.key === key);

describe("commission", () => {
    it.each([
        [189999.99, 0, 0],
        [190000, 2, 3800],
        [199999.99, 2, 4000],
        [200000, 4, 8000],
        [239999.99, 4, 9600],
        [240000, 6, 14400],
    ])("sales of %s pay %s%% on the whole amount", (sales, rate, amount) => {
        const commission = line(slip({ salesMembers: [sale(sales)] }), "commission");
        expect(commission.calc.ratePct).toBe(rate);
        expect(commission.amount).toBe(amount);
    });

    it("never shows 99.999% as 100%", () => {
        expect(line(slip({ salesMembers: [sale(199999.99)] }), "commission").calc.achievementPct).toBe(99.99);
    });

    it("pays the tier of an overridden achievement on the real sales, and survives recalculation", () => {
        const commissionOverride = { achievementPct: 100, ratePct: null, reason: "strong month", byName: "Ahmed" };
        const result = slip({ salesMembers: [sale(190000)], edits: { commissionOverride } });
        expect(line(result, "commission")).toMatchObject({ computedAmount: 3800, amount: 7600, override: { ratePct: 4, reason: "strong month" } });
        expect(result.net).toBe(13600);
        expect(finalize(result.lines, commissionOverride).net).toBe(13600);
        expect(finalize(result.lines).net).toBe(9800);
    });

    it("nets refunds, ignores other months and other reps, and adds drop-ins", () => {
        const result = slip({
            salesMembers: [
                sale(100000, { refundAmount: 20000 }),
                sale(50000, { startDate: "2026-10-31T10:00:00Z" }),
                { ...sale(70000), assignedSales: "c".repeat(24) },
            ],
            dropIns: [{ soldBy: REP, amount: 500, createdAt: "2026-11-30T20:00:00Z" }],
        });
        expect(line(result, "commission").calc.achieved).toBe(80500);
    });

    it("pays a Sales Manager on the team's sales", () => {
        const manager = rep({ _id: "d".repeat(24), role: "Sales Manager" });
        expect(line(slip({ user: manager, salesMembers: [sale(200000)] }), "commission").amount).toBe(8000);
    });

    it("pays nothing and warns without a target", () => {
        const result = slip({ user: rep({ monthlyTarget: 0 }), salesMembers: [sale(200000)] });
        expect(line(result, "commission").amount).toBe(0);
        expect(result.warnings).toContain("NO_TARGET");
    });
});

describe("base salary", () => {
    it("is prorated by day for someone who joined mid-month", () => {
        expect(slip({ versions: [version({ effectiveFrom: "2026-11-16" })] }).net).toBe(3000);
    });
    it("splits the month at a raise", () => {
        const versions = [version(), version({ effectiveFrom: "2026-11-21", baseSalary: 9000 })];
        expect(slip({ versions }).net).toBe(7000);
    });
});

const ptLog = (day, over = {}) => ({ type: "pt-session", createdAt: `2026-${day}T10:00:00Z`, coachId: COACH, sessionCount: 1, ...over });
const pack = (id, sessions, pricePaid, over = {}) => ({ _id: id, sessions, pricePaid, startDate: "2026-10-01T00:00:00Z", createdAt: "2026-10-01T00:00:00Z", endDate: "2026-12-31T00:00:00Z", ...over });
const ptMember = (packs, logs, over = {}) => ({ pt_subscriptions: packs, subscriptions: [], userlog: logs, used_PT_sessions: logs.reduce((n, l) => n + l.sessionCount, 0), ...over });

describe("PT share", () => {
    const pay = (members, cut = 40) => slip({ user: coach(), versions: [version({ ptGymCutPercent: cut })], ptMembers: members });

    it("pays 5 of 12 sessions less the gym cut", () => {
        const logs = ["11-02", "11-05", "11-09", "11-12", "11-16"].map((d) => ptLog(d));
        expect(line(pay([ptMember([pack("p1", 12, 6000)], logs)]), "pt_share")).toMatchObject({ amount: 1500, calc: { sessions: 5, value: 2500, clients: 1 } });
    });

    it("uses the oldest package first and prices each session from its own package", () => {
        const member = ptMember([pack("new", 10, 5000, { startDate: "2026-11-01", createdAt: "2026-11-01" }), pack("old", 2, 200)],
            [ptLog("11-02", { sessionCount: 3 })]);
        const worth = ptSessionValues(member).get(member.userlog[0]);
        expect(worth).toMatchObject({ value: 700, ptSubscriptionId: "old", unpriced: 0 });
    });

    it("keeps delivered sessions of a refunded package and skips it afterwards", () => {
        const refunded = pack("p1", 10, 1000, { refunded: true, refundedAt: "2026-11-10T00:00:00Z", endDate: "2026-11-10T00:00:00Z" });
        const next = pack("p2", 10, 3000, { startDate: "2026-11-11", createdAt: "2026-11-11" });
        expect(line(pay([ptMember([refunded, next], [ptLog("11-05"), ptLog("11-12")])], 0), "pt_share").amount).toBe(400);
    });

    it("skips an expired package while another is open", () => {
        const member = ptMember([pack("old", 10, 1000, { endDate: "2026-11-01" }), pack("new", 10, 3000)], [ptLog("11-05")]);
        expect(ptSessionValues(member).get(member.userlog[0]).value).toBe(300);
    });

    it("counts sessions used before logging existed against the oldest package", () => {
        const member = ptMember([pack("old", 4, 400), pack("new", 4, 800, { startDate: "2026-10-05", createdAt: "2026-10-05" })], [ptLog("11-05")], { used_PT_sessions: 5 });
        expect(ptSessionValues(member).get(member.userlog[0]).value).toBe(200);
    });

    it("adds up to exactly the package price", () => {
        const logs = ["11-02", "11-03", "11-04"].map((d) => ptLog(d));
        expect(line(pay([ptMember([pack("p1", 3, 100)], logs)], 0), "pt_share").amount).toBe(100);
    });

    it("values free sessions at 0 and says so", () => {
        const member = ptMember([], [ptLog("11-05")], { subscriptions: [{ startDate: "2026-11-01", endDate: "2026-12-01", packageSnapshot: { free_pt_sessions: 2 } }] });
        const result = pay([member]);
        expect(line(result, "pt_share").amount).toBe(0);
        expect(result.warnings).toContain("PT_UNPRICED");
    });

    it("warns instead of guessing when the coach has no gym cut", () => {
        expect(pay([ptMember([pack("p1", 10, 1000)], [ptLog("11-05")])], null).warnings).toContain("NO_PT_CUT");
    });

    it("stamps a new log and keeps the stamp even if the package changes later", () => {
        const log = ptLog("11-05");
        const member = ptMember([pack("p1", 10, 1000)], [log]);
        expect(ptSessionStamp(member, log)).toEqual({ sessionValue: 100, ptSubscriptionId: "p1" });
        Object.assign(log, ptSessionStamp(member, log));
        member.pt_subscriptions[0].pricePaid = 9000;
        expect(ptSessionValues(member).get(log).value).toBe(100);
    });
});

describe("bonus rules", () => {
    const rule = (over) => ({ _id: "r1", name: "Rule", appliesTo: { roles: ["Sales"], userIds: [] }, operator: ">=", period: { type: "monthly" }, reward: { type: "amount", value: 500 }, ...over });
    const bonus = (r, data = {}) => line(slip({ bonusRules: [r], ...data }), "rule:r1")?.amount;
    const sales = { salesMembers: [sale(150000), sale(50000, { isRenewal: true }), sale(0)] };

    it.each([
        ["sales_achievement_pct", 100, 101],
        ["net_sales", 200000, 200001],
        ["new_contracts", 1, 2],
        ["renewals", 1, 2],
    ])("%s pays at the threshold and not below it", (metric, reached, missed) => {
        expect(bonus(rule({ metric, threshold: reached }), sales)).toBe(500);
        expect(bonus(rule({ metric, threshold: missed }), sales)).toBeUndefined();
    });

    it.each([["pt_sessions_delivered", 3], ["pt_clients_active", 2]])("%s is counted for the coach", (metric, value) => {
        const data = {
            user: coach(), versions: [version({ ptGymCutPercent: 0 })],
            ptMembers: [ptMember([pack("p1", 10, 1000)], [ptLog("11-05"), ptLog("11-06")]), ptMember([pack("p2", 10, 1000)], [ptLog("11-07")])],
        };
        const applies = { appliesTo: { roles: [], userIds: [COACH] } };
        expect(bonus(rule({ metric, threshold: value, operator: "=", ...applies }), data)).toBe(500);
        expect(bonus(rule({ metric, threshold: value, operator: ">", ...applies }), data)).toBeUndefined();
    });

    it("pays percent rewards", () => {
        expect(bonus(rule({ metric: "net_sales", threshold: 1, reward: { type: "percent_of_metric", value: 1 } }), sales)).toBe(2000);
        expect(bonus(rule({ metric: "net_sales", threshold: 1, reward: { type: "percent_of_base", value: 10 } }), sales)).toBe(600);
    });

    it("pays a campaign once, in the month it ends, against a target scaled to its days", () => {
        const campaign = (startDate, endDate) => rule({ metric: "sales_achievement_pct", threshold: 100, period: { type: "custom", startDate, endDate } });
        // 15 days of November: the target is half, so 100,000 is enough.
        expect(bonus(campaign("2026-11-01", "2026-11-15"), { salesMembers: [sale(100000)] })).toBe(500);
        expect(bonus(campaign("2026-11-01", "2026-12-15"), { salesMembers: [sale(900000)] })).toBeUndefined();
    });
});

describe("attendance", () => {
    const shift = { startsOn: "2026-11-01", graceMinutes: 10, days: [{ weekday: 0, start: "09:00", end: "17:00" }] }; // Sundays: 1, 8, 15, 22, 29
    const policy = { _id: "pol", name: "Standard", latePenalty: "per_minute", lateAmount: 2, freeLateIncidents: 1, absencePenalty: "day_rate" };
    const pay = (attendance, over = {}, data = {}) => slip({
        user: coach(), versions: [version({ attendancePolicyId: "pol" })], shift, attendance,
        policies: new Map([["pol", { ...policy, ...over }]]), ...data,
    });
    const present = ["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29"].map((date) => ({ date, status: "present", lateMinutes: 0 }));
    const late = (i, minutes) => present.map((r, n) => (i.includes(n) ? { ...r, status: "late", lateMinutes: minutes } : r));

    it("charges nothing for a full month", () => expect(pay(present).deductionsTotal).toBe(0));
    it("charges late minutes after the free ones", () => expect(line(pay(late([0, 1], 20)), "late").amount).toBe(40));
    it("never charges more by the minute than an absent day", () => expect(line(pay(late([0, 1], 900)), "late").amount).toBe(1200));
    it("charges per incident or by tier", () => {
        expect(line(pay(late([0, 1, 2], 20), { latePenalty: "per_incident", lateAmount: 50 }), "late").amount).toBe(100);
        const lateTiers = [{ fromMinutes: 10, amount: 30 }, { fromMinutes: 30, amount: 80 }];
        expect(line(pay(late([0, 1], 29), { latePenalty: "tiered", lateTiers }), "late").amount).toBe(30);
    });
    it("counts a scheduled day without a record as absent, at base / scheduled days", () => {
        expect(line(pay(present.slice(1)), "absence")).toMatchObject({ amount: 1200, calc: { days: ["2026-11-01"], workingDays: 5 } });
    });
    it("does not charge leave, future days, or anything when the module is off", () => {
        expect(pay([{ ...present[0], status: "leave" }, ...present.slice(1)]).deductionsTotal).toBe(0);
        expect(pay(present.slice(0, 1), {}, { today: "2026-11-08" }).deductionsTotal).toBe(0);
        expect(pay([], {}, { attendanceOn: false }).deductionsTotal).toBe(0);
    });
    it("marks an arrival late only past the grace period, counting from the shift start", () => {
        // 09:00 in Cairo is 07:00 UTC in November.
        expect(arrivalStatus(shift, "2026-11-08", new Date("2026-11-08T07:10:00Z"))).toEqual({ status: "present", lateMinutes: 0 });
        expect(arrivalStatus(shift, "2026-11-08", new Date("2026-11-08T07:11:00Z"))).toEqual({ status: "late", lateMinutes: 11 });
        expect(arrivalStatus(shift, "2026-11-09", new Date("2026-11-09T12:00:00Z")).status).toBe("present");
    });
});

describe("totals", () => {
    it("adds manual bonuses, subtracts deductions, and keeps a negative net visible", () => {
        const adjustments = [{ _id: "1", kind: "bonus", amount: 250.5, reason: "Event" }, { _id: "2", kind: "deduction", amount: 7000, reason: "Advance" }];
        const result = slip({ user: coach(), versions: [version()], adjustments });
        expect(result).toMatchObject({ gross: 6250.5, deductionsTotal: 7000, net: -749.5 });
    });
});

const { z } = require("zod");
const { sanitizePlainText } = require("../utils/sanitizeText");
const { STAFF_ROLES } = require("../utils/staffMembership");
const { PAYMENT_METHODS } = require("../constants/paymentMethods");
const { TIME_RE } = require("../utils/scheduleTime");
const { dateRangeError } = require("../utils/revenueUtils");
const { BONUS_METRICS, BONUS_OPERATORS, BONUS_REWARDS } = require("../models/BonusRule");
const { LATE_PENALTIES, ABSENCE_PENALTIES } = require("../models/AttendancePolicy");
const { ATTENDANCE_STATUSES } = require("../models/StaffAttendance");

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const nullableId = objectId.nullable().default(null);
const dayString = z.string().refine((v) => !dateRangeError(v, v), "Dates must be YYYY-MM-DD");
const periodString = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Month must be YYYY-MM");
const timeString = z.string().regex(TIME_RE, "Time must be HH:MM");
const money = z.number().min(0).max(100000000);
const percent = z.number().min(0).max(100);
const name = z.string().trim().min(1, "Name is required").max(120).transform(sanitizePlainText);
const reason = z.string().trim().min(3, "Write a reason").max(300).transform(sanitizePlainText);

/** Each row must start above the one before it. */
const ascending = (field) => (rows) => rows.every((row, i) => i === 0 || row[field] > rows[i - 1][field]);

const profileSchema = z.object({
    baseSalary: money,
    commissionPlanId: nullableId,
    ptGymCutPercent: percent.nullable().default(null),
    attendancePolicyId: nullableId,
    effectiveFrom: dayString,
}).strict();

const commissionPlanSchema = z.object({
    name,
    tiers: z.array(z.object({ minAchievementPct: z.number().min(0).max(10000), ratePct: percent }).strict())
        .min(1, "Add at least one tier")
        .max(20)
        .refine((tiers) => tiers[0]?.minAchievementPct === 0, "The first tier must start at 0%")
        .refine(ascending("minAchievementPct"), "Each tier must start above the one before it"),
}).strict();

const bonusRuleSchema = z.object({
    name,
    appliesTo: z.object({
        roles: z.array(z.enum(STAFF_ROLES)).max(20).default([]),
        userIds: z.array(objectId).max(200).default([]),
    }).strict().refine((v) => v.roles.length + v.userIds.length > 0, "Choose at least one role or person"),
    metric: z.enum(BONUS_METRICS),
    operator: z.enum(BONUS_OPERATORS).default(">="),
    threshold: z.number().min(0).max(1000000000),
    reward: z.object({ type: z.enum(BONUS_REWARDS), value: money }).strict()
        .refine((r) => r.type === "amount" || r.value <= 100, "A percent reward cannot be above 100"),
    period: z.object({
        type: z.enum(["monthly", "custom"]),
        startDate: dayString.nullable().default(null),
        endDate: dayString.nullable().default(null),
    }).strict().default({ type: "monthly", startDate: null, endDate: null }),
    active: z.boolean().default(true),
}).strict()
    .refine((rule) => rule.reward.type !== "percent_of_metric" || rule.metric === "net_sales", {
        message: "A percent of the result only works with net sales",
        path: ["reward"],
    })
    .refine((rule) => rule.period.type !== "custom"
        || (rule.period.startDate && rule.period.endDate && !dateRangeError(rule.period.startDate, rule.period.endDate)), {
        message: "Choose a start date and an end date, at most a year apart",
        path: ["period"],
    });

const attendancePolicySchema = z.object({
    name,
    latePenalty: z.enum(LATE_PENALTIES),
    lateAmount: money.default(0),
    lateTiers: z.array(z.object({ fromMinutes: z.number().int().min(0).max(1440), amount: money }).strict())
        .max(20)
        .refine(ascending("fromMinutes"), "Each tier must start above the one before it")
        .default([]),
    freeLateIncidents: z.number().int().min(0).max(31).default(0),
    absencePenalty: z.enum(ABSENCE_PENALTIES),
    absenceAmount: money.default(0),
}).strict();

const adjustmentSchema = z.object({
    userId: objectId,
    period: periodString,
    kind: z.enum(["bonus", "deduction"]),
    amount: money.min(0.01, "Amount must be above zero"),
    reason,
}).strict();

const override = { reason };
const payslipOverrideSchema = z.object({
    // null removes the override
    commission: z.object({
        achievementPct: z.number().min(0).max(10000).nullable().default(null),
        ratePct: percent.nullable().default(null),
        ...override,
    }).strict()
        .refine((v) => (v.achievementPct === null) !== (v.ratePct === null), "Enter an achievement or a rate")
        .nullable()
        .optional(),
    line: z.object({ key: z.string().min(1).max(60), amount: money.nullable(), reason: reason.optional() }).strict()
        .refine((v) => v.amount === null || v.reason, "Write a reason")
        .optional(),
}).strict().refine((v) => v.commission !== undefined || v.line, "Nothing to change");

const paySchema = z.object({
    method: z.enum(PAYMENT_METHODS),
    payslipIds: z.array(objectId).min(1).max(1000).optional(),
}).strict();

const shiftSchema = z.object({
    userId: objectId,
    days: z.array(z.object({ weekday: z.number().int().min(0).max(6), start: timeString, end: timeString }).strict())
        .min(1, "Choose at least one day")
        .max(7)
        .refine((days) => new Set(days.map((d) => d.weekday)).size === days.length, "Each day can appear once"),
    graceMinutes: z.number().int().min(0).max(240).default(0),
    startsOn: dayString,
}).strict();

const attendanceSchema = z.object({
    userId: objectId,
    date: dayString,
    status: z.enum(ATTENDANCE_STATUSES),
    clockIn: timeString.nullable().default(null),
    clockOut: timeString.nullable().default(null),
    lateMinutes: z.number().int().min(0).max(1440).default(0),
    note: z.string().trim().max(300).transform(sanitizePlainText).default(""),
}).strict();

module.exports = {
    periodString,
    profileSchema,
    commissionPlanSchema,
    bonusRuleSchema,
    attendancePolicySchema,
    adjustmentSchema,
    payslipOverrideSchema,
    paySchema,
    shiftSchema,
    attendanceSchema,
};

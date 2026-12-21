const { z } = require("zod");

/** PUT /member-portal/health: daily totals the member app read from Apple Health or Health Connect. */
const amount = (max) => z.number().int().min(0).max(max).optional();

const healthDaysSchema = z.object({
    days: z.array(z.object({
        date: z.iso.date(),
        steps: amount(200000),
        activeKcal: amount(20000),
        sleepMinutes: amount(1440),
        avgHeartRate: amount(300),
        restingHeartRate: amount(300),
        workouts: z.array(z.object({
            type: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/),
            startAt: z.iso.datetime({ offset: true }),
            minutes: z.number().int().min(0).max(1440),
            kcal: amount(20000),
        }).strict()).max(20).optional(),
        sources: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
    }).strict()).min(1).max(31),
}).strict();

module.exports = { healthDaysSchema };

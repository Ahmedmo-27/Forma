const { z } = require("zod");
const { sanitizePlainText } = require("../utils/sanitizeText");

/**
 * Request bodies for InBody / body measurements and the PT clients list (coaching phase C4).
 * Ranges mirror models/BodyMeasurement.js so a bad value is a 400 here, not a Mongoose error.
 */

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");

const emptyToNull = (v) => (v === "" || v === undefined ? null : v);

/** An optional number in [min, max]. Empty strings and null clear the value. */
const num = (min, max) => z.preprocess(emptyToNull, z.coerce.number().min(min).max(max).nullable()).optional();

const segmentalLean = z
    .object({
        leftArm: num(0, 100),
        rightArm: num(0, 100),
        trunk: num(0, 200),
        leftLeg: num(0, 100),
        rightLeg: num(0, 100),
    })
    .strict()
    .nullable()
    .optional();

const circumferences = z
    .object({
        waist: num(0, 400),
        hip: num(0, 400),
        chest: num(0, 400),
        arm: num(0, 200),
        thigh: num(0, 200),
    })
    .strict()
    .nullable()
    .optional();

const text = (max) => z.preprocess(emptyToNull, z.string().trim().max(max).transform(sanitizePlainText).nullable()).optional();

const measuredAt = z.coerce.date().refine((d) => !Number.isNaN(d.getTime()), "Invalid date")
    // A little slack for clock drift; a measurement can't be in the future.
    .refine((d) => d.getTime() <= Date.now() + 24 * 60 * 60 * 1000, "The measurement date can't be in the future")
    .refine((d) => d.getFullYear() >= 2000, "Invalid date");

const valueFields = {
    skeletalMuscleMassKg: num(0, 200),
    bodyFatMassKg: num(0, 300),
    bodyFatPct: num(0, 80),
    bmi: num(5, 100),
    visceralFatLevel: num(0, 60),
    bmrKcal: num(0, 6000),
    totalBodyWaterL: num(0, 150),
    proteinKg: num(0, 100),
    mineralKg: num(0, 50),
    inbodyScore: num(0, 120),
    segmentalLean,
    circumferences,
    notes: text(1000),
};

const createBodyMeasurementSchema = z
    .object({
        memberId: objectId,
        measuredAt,
        weightKg: z.coerce.number().min(20).max(400),
        ...valueFields,
        coachComment: text(1000),
    })
    .strict();

const updateBodyMeasurementSchema = z
    .object({
        measuredAt: measuredAt.optional(),
        weightKg: z.coerce.number().min(20).max(400).optional(),
        ...valueFields,
        coachComment: text(1000),
    })
    .strict()
    .refine((body) => Object.keys(body).length > 0, "Nothing to change");

const CLIENT_STATUSES = ["recent", "active", "ending", "expired", "all"];
const CLIENT_FLAGS = ["no_plan", "draft_unpublished", "pt_ending", "pt_expired_visible"];

const coachingClientsQuerySchema = z.object({
    q: z.string().trim().max(100).optional(),
    status: z.enum(CLIENT_STATUSES).optional(),
    flag: z.enum(CLIENT_FLAGS).optional(),
    coachId: objectId.optional(),
    page: z.coerce.number().int().min(1).max(10000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
});

module.exports = {
    createBodyMeasurementSchema,
    updateBodyMeasurementSchema,
    coachingClientsQuerySchema,
    CLIENT_STATUSES,
    CLIENT_FLAGS,
};

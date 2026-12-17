const { z } = require("zod");
const { sanitizePlainText } = require("../utils/sanitizeText");
const { dateRangeError } = require("../utils/revenueUtils");
const { LEAD_TYPES, LEAD_STAGES, LOST_REASONS, ACTIVITY_OUTCOMES } = require("../models/Lead");

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const dayString = z.string().refine((v) => !dateRangeError(v, v), "Dates must be YYYY-MM-DD");

const createLeadSchema = z.object({
    memberId: objectId,
    type: z.enum(LEAD_TYPES),
    nextStepOn: dayString.optional(),
}).strict();

const updateLeadSchema = z.object({
    stage: z.enum(LEAD_STAGES).optional(),
    lostReason: z.enum(LOST_REASONS).optional(),
    nextStepOn: dayString.optional(),
}).strict()
    .refine((data) => data.stage || data.nextStepOn, "Nothing to update")
    .refine((data) => data.stage !== "lost" || data.lostReason, { message: "Pick a reason for losing this lead", path: ["lostReason"] });

const leadActivitySchema = z.object({
    kind: z.enum(["call", "visit"]),
    outcome: z.enum(ACTIVITY_OUTCOMES),
    note: z.string().trim().max(500).transform(sanitizePlainText).optional(),
}).strict();

module.exports = { createLeadSchema, updateLeadSchema, leadActivitySchema };

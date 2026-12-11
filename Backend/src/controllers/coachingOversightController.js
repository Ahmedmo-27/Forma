const { z } = require("zod");
const adherence = require("../services/coaching/adherence");

/**
 * Coach oversight endpoints: /api/coaching/oversight (docs/COACHING_PLANS_PLAN.md §C7).
 * Who sees which member: services/coaching/adherence.js (summary) and utils/coachingAccess.js (one member).
 */

const daysSchema = z.coerce.number().int().refine((n) => adherence.ALLOWED_DAYS.includes(n), {
    message: `days must be one of ${adherence.ALLOWED_DAYS.join(", ")}`,
});
const summaryQuery = z.object({
    days: daysSchema.optional(),
    coachId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid coach id").optional(),
});
const memberQuery = z.object({ days: daysSchema.optional() });

function fail(res, error) {
    if (error instanceof z.ZodError) return res.status(400).json({ message: error.issues[0]?.message || "Invalid query" });
    if (error?.status) return res.status(error.status).json({ message: error.message, ...(error.code ? { code: error.code } : {}) });
    console.error("[coaching-oversight]", error);
    return res.status(500).json({ message: "Server error" });
}

/** GET /api/coaching/oversight/summary?days=7|14|30|90&coachId= */
const summary = async (req, res) => {
    try {
        const q = summaryQuery.parse(req.query || {});
        res.json(await adherence.summary(req.user, { days: q.days ?? 14, coachId: q.coachId || null }));
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/coaching/oversight/member/:memberId?days= */
const member = async (req, res) => {
    try {
        const q = memberQuery.parse(req.query || {});
        res.json(await adherence.memberDetail(req.user, req.params.memberId, { days: q.days ?? 30 }));
    } catch (error) {
        fail(res, error);
    }
};

module.exports = { summary, member };

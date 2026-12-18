const { z } = require("zod");
const adherence = require("../services/coaching/adherence");
const workoutFeedback = require("../services/coaching/workoutFeedback");
const formClips = require("../services/coaching/formClips");
const weeklyCheckIn = require("../services/coaching/weeklyCheckIn");
const monthlyReport = require("../services/coaching/monthlyReport");
const responseTime = require("../services/coaching/responseTime");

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
const feedbackBody = z.object({ text: z.string().trim().max(1000, "Keep the note under 1000 characters") }).strict();

function fail(res, error) {
    if (error instanceof z.ZodError) return res.status(400).json({ message: error.issues[0]?.message || "Invalid request" });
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

/** PUT /api/coaching/oversight/member/:memberId/workouts/:kind/:logId/feedback  { text }; empty text clears the note. */
const saveFeedback = async (req, res) => {
    try {
        const { text } = feedbackBody.parse(req.body || {});
        const { memberId, kind, logId } = req.params;
        res.json(await workoutFeedback.saveFeedback(req.user, { memberId, kind, logId, text }));
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/coaching/oversight/review-queue */
const reviewQueue = async (req, res) => {
    try {
        res.json(await adherence.reviewQueue(req.user));
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/coaching/oversight/member/:memberId/clips — form clips with links to watch them (active PT only). */
const memberClips = async (req, res) => {
    try {
        res.json(await formClips.listForStaff(req.user, req.params.memberId));
    } catch (error) {
        fail(res, error);
    }
};

/** DELETE /api/coaching/oversight/member/:memberId/clips/:clipId/video — the coach deletes a video no longer needed. */
const removeClipVideo = async (req, res) => {
    try {
        res.json(await formClips.removeVideoForStaff(req.user, req.params.memberId, req.params.clipId));
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/coaching/oversight/member/:memberId/check-ins — weekly check-ins (active PT only). */
const memberCheckIns = async (req, res) => {
    try {
        res.json(await weeklyCheckIn.forStaff(req.user, req.params.memberId));
    } catch (error) {
        fail(res, error);
    }
};

/** GET /api/coaching/oversight/member/:memberId/report?month=YYYY-MM — the printable PT report (active PT only). */
const memberReport = async (req, res) => {
    try {
        const month = typeof req.query.month === "string" ? req.query.month : undefined;
        res.json(await monthlyReport.forStaff(req.user, req.params.memberId, { month }));
    } catch (error) {
        fail(res, error);
    }
};

/** PUT /api/coaching/oversight/response-target  { hours: 1-168 | null } — Owner / General Manager; null = no target. */
const saveResponseTarget = async (req, res) => {
    try {
        res.json(await responseTime.setTarget(req.user, req.body?.hours ?? null));
    } catch (error) {
        fail(res, error);
    }
};

module.exports = { summary, member, saveFeedback, reviewQueue, memberClips, removeClipVideo, memberCheckIns, memberReport, saveResponseTarget };

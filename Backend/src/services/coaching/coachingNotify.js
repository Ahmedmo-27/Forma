const { isVisibleToMember } = require("../../models/coachingPlanSchemas");
const memberPush = require("../push/memberPush");
const notificationService = require("../../utils/notificationService");

/**
 * Coaching notifications (docs/COACHING_PLANS_PLAN.md §C7). The lifecycle and the member-app endpoints call these;
 * they never throw (errors are logged as warnings) and never block the request.
 *   - planPublished:       push to the member that a plan was published (version 1) or updated (later versions).
 *                          Nothing is sent while the plan is hidden or outside its dates.
 *   - measurementRecorded: when the member logs an InBody entry, an in-app notification to their coach.
 */

const idOf = (v) => (v == null ? null : String(v._id || v));

/** @param {{ kind: "workout"|"nutrition", plan: object, member: object }} event */
async function planPublished({ kind, plan, member } = {}) {
    try {
        const memberId = idOf(member?._id || plan?.memberId);
        if (!plan || !memberId || !isVisibleToMember(plan)) return null;
        const pushKind = Number(plan.version) <= 1 ? "coaching_plan_published" : "coaching_plan_updated";
        return await memberPush.notifyMember(memberId, pushKind, {
            planKind: kind === "nutrition" ? "nutrition" : "workout",
            planId: idOf(plan._id),
            title: plan.title || "",
        });
    } catch (error) {
        console.warn("[coaching-notify] planPublished failed:", error?.message);
        return null;
    }
}

/** @param {{ measurement: object, member: object }} event */
async function measurementRecorded({ measurement, member } = {}) {
    try {
        const coachId = idOf(member?.current_couch);
        if (!coachId || !measurement) return null;
        // A coach entering their own client's measurement doesn't need telling.
        if (measurement.recordedBy?.kind === "staff" && idOf(measurement.recordedBy.userId) === coachId) return null;
        return await notificationService.notifyCoachingMeasurementLogged({ recipientId: coachId, member, measurement });
    } catch (error) {
        console.warn("[coaching-notify] measurementRecorded failed:", error?.message);
        return null;
    }
}

module.exports = { planPublished, measurementRecorded };

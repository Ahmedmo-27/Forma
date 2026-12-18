/**
 * The coach's note on a workout a PT client logged: on a plan workout (WorkoutLog) or one they logged alone in
 * My training (SelfWorkoutLog). One note per workout; the coach can change or clear it. No replies: the owner wants
 * no chat in Forma (2026-12-18).
 * Who may write: whoever may change the member's plans (utils/coachingAccess canCoachMember canEdit). A workout the
 * member logged alone also needs an active PT period, for every role (owner rule, 2026-12-17).
 */
const { isValidObjectId } = require("mongoose");
const SelfWorkoutLog = require("../../models/SelfWorkoutLog");
const User = require("../../models/User");
const WorkoutLog = require("../../models/WorkoutLog");
const FormClip = require("../../models/FormClip");
const WeeklyCheckIn = require("../../models/WeeklyCheckIn");
const push = require("../push/memberPush");
const { httpError, loadMemberForCoaching } = require("./planLifecycle");

// A form clip takes the same one note.
const MODELS = { plan: WorkoutLog, self: SelfWorkoutLog, clip: FormClip, checkin: WeeklyCheckIn };
const PUSH = { plan: "coach_feedback_plan", self: "coach_feedback_self", clip: "coach_feedback_clip", checkin: "coach_feedback_checkin" };

/** What staff and the member see; null when there is no note. */
function feedbackView(feedback) {
    if (!feedback?.text) return null;
    return { text: feedback.text, coachName: feedback.coachName || "", at: feedback.at || null };
}

/**
 * @param {object} user     req.user
 * @param {"plan"|"self"} kind
 * @param {string} text     already trimmed; empty clears the note
 */
async function saveFeedback(user, { memberId, kind, logId, text, now = new Date() }) {
    const Model = MODELS[kind];
    if (!Model) throw httpError(400, "Unknown workout kind", "FEEDBACK_UNKNOWN_KIND");
    if (!isValidObjectId(logId)) throw httpError(400, "Invalid workout id");
    const { member, access } = await loadMemberForCoaching(user, memberId, "edit");
    if (kind !== "plan" && !access.activePt) {
        throw httpError(403, "You can comment on workouts they logged alone only while their PT is active", "COACHING_NO_ACTIVE_PT");
    }

    const before = await Model.findOne({ _id: logId, memberId: member._id }).select("coachFeedback").lean().exec();
    if (!before) throw httpError(404, "Workout not found", "FEEDBACK_WORKOUT_NOT_FOUND");

    let feedback = null;
    if (text) {
        const coach = await User.findById(user.id).select("name").lean().exec();
        // An edited note keeps when and by whom it was first written: that is the response time (responseTime.js).
        const first = before.coachFeedback?.text ? before.coachFeedback : null;
        feedback = { text, by: first?.by || user.id, coachName: coach?.name || "", at: first?.at || now };
    }
    await Model.updateOne({ _id: logId, memberId: member._id }, { $set: { coachFeedback: feedback } }).exec();

    // Tell the member only when there is something new to read.
    if (text && text !== before.coachFeedback?.text) {
        push.notifyMember(member._id, PUSH[kind], { coach: feedback.coachName });
    }
    return { feedback: feedbackView(feedback) };
}

module.exports = { saveFeedback, feedbackView };

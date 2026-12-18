/** Staff side of My training: /api/coaching/pt-app. Who may do what is decided in the services. */
const ptInterest = require("../services/memberApp/ptInterest");
const training = require("../services/coaching/selfTraining");
const { writeAudit } = require("../utils/audit");
const { fail } = require("./coachingPlanController");

const handle = (fn) => async (req, res) => {
    try {
        res.json(await fn(req));
    } catch (error) {
        fail(res, error);
    }
};

const audit = (req, action, targetType, targetId, meta = {}) =>
    writeAudit({ action, actor: req.user.id, actorRole: req.user.role, targetType, targetId, meta, req });

const listRequests = handle((req) => ptInterest.listInterests(req.user));

const reviewRequest = handle(async (req) => {
    const { request, coach } = await ptInterest.reviewInterest(req.user, req.params.id, req.body);
    await audit(req, coach ? "pt_interest_assigned" : "pt_interest_declined", "member", request.memberId, {
        requestId: request._id,
        ...(coach ? { coachId: coach._id } : {}),
    });
    return { request: { id: String(request._id), status: request.status } };
});

const listProfiles = handle(async (req) => ({ profiles: await ptInterest.listProfiles(req.user) }));

const saveProfile = handle(async (req) => {
    const profile = await ptInterest.saveProfile(req.user, req.params.coachId, req.body);
    await audit(req, "coach_app_profile_updated", "user", req.params.coachId, { published: profile.published });
    return { profile };
});

const setPhoto = handle(async (req) => {
    const profile = await ptInterest.setProfilePhoto(req.user, req.params.coachId, req.file);
    await audit(req, "coach_app_profile_updated", "user", req.params.coachId, { photo: true });
    return { profile };
});

const memberWorkouts = handle((req) => training.listForStaff(req.user, req.params.memberId));

module.exports = { listRequests, reviewRequest, listProfiles, saveProfile, setPhoto, memberWorkouts };

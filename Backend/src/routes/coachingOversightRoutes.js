const express = require("express");
const router = express.Router();
const oversight = require("../controllers/coachingOversightController");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");

/**
 * Coach oversight: adherence per client, streaks, flags, weight trend (docs/COACHING_PLANS_PLAN.md §C7).
 * Mounted at /api/coaching/oversight in app.js. Which members a user sees is decided in services/coaching/adherence.js.
 */
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireAccess("coaching"));

const coaches = allowRoles("coach_clients", "Coach", "Head Coach", "Owner", "General Manager");

router.get("/summary", requireFeature("coaching_workouts"), coaches, oversight.summary);
router.get("/member/:memberId/clips", requireFeature("coaching_workouts"), coaches, oversight.memberClips);
router.delete("/member/:memberId/clips/:clipId/video", requireFeature("coaching_workouts"), coaches, oversight.removeClipVideo);
router.get("/member/:memberId/check-ins", requireFeature("coaching_workouts"), coaches, oversight.memberCheckIns);
router.get("/member/:memberId/report", requireFeature("coaching_workouts"), coaches, oversight.memberReport);
// The gym's target for answering clients (the service lets only Owner / General Manager change it).
router.put("/response-target", coaches, oversight.saveResponseTarget);
router.get("/review-queue", requireFeature("coaching_workouts"), coaches, oversight.reviewQueue);
router.get("/member/:memberId", requireFeature("coaching_workouts"), coaches, oversight.member);
// The coach's note on one logged workout (kind: plan | self). The service decides who may write it.
router.put("/member/:memberId/workouts/:kind/:logId/feedback", requireFeature("coaching_workouts"), coaches, oversight.saveFeedback);

module.exports = router;

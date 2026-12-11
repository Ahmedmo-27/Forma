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
router.get("/member/:memberId", requireFeature("coaching_workouts"), coaches, oversight.member);

module.exports = router;

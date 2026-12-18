const express = require("express");
const router = express.Router();
const c = require("../controllers/ptAppController");
const { uploadCoachPhoto } = require("../config/multer");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const uploadLimiter = require("../middleware/uploadLimiter");
const validate = require("../middleware/validate");
const { coachProfileSchema, reviewInterestSchema } = require("../validation/memberTrainingSchemas");

/**
 * PT in the member app, staff side: who asked about PT, what members see about each coach, and the workouts an
 * active PT client logs alone. Mounted at /api/coaching/pt-app in app.js. The services decide per person: a Coach
 * edits only their own profile, and nobody reads a member's own workouts without an active PT period.
 */
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireAccess("coaching"));
router.use(requireFeature("app_training"));

const staff = allowRoles("coach_clients", "Coach", "Head Coach", "Owner", "General Manager");
const managers = allowRoles("coach_clients", "Head Coach", "Owner", "General Manager");

router.get("/requests", managers, c.listRequests);
router.post("/requests/:id/review", managers, validate(reviewInterestSchema), c.reviewRequest);
router.get("/profiles", staff, c.listProfiles);
router.put("/profiles/:coachId", staff, validate(coachProfileSchema), c.saveProfile);
router.post("/profiles/:coachId/photo", staff, uploadLimiter, uploadCoachPhoto, c.setPhoto);
router.get("/members/:memberId/workouts", staff, c.memberWorkouts);

module.exports = router;

const express = require("express");
const router = express.Router();
const plans = require("../controllers/coachingPlanController");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const validate = require("../middleware/validate");
const { coachingPlanHideSchema } = require("../validation/schemas");

// Coaching plan lifecycle (list / publish / hide / unhide / archive / unarchive) for both plan kinds. Each kind is gated by its
// own module. Who may act on which member is decided per member by utils/coachingAccess.js inside
// services/coaching/planLifecycle.js. `req.params.kind` comes from the literal path segment.
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireAccess("coaching"));

const coaches = allowRoles("coach_clients", "Coach", "Head Coach", "Owner", "General Manager");
const workout = requireFeature("coaching_workouts");
const nutrition = requireFeature("coaching_nutrition");
const as = (kind) => (req, _res, next) => { req.params.kind = kind; next(); };

router.get("/workout/member/:memberId", workout, coaches, as("workout"), plans.listForMember);
router.post("/workout/:id/publish", workout, coaches, as("workout"), plans.publish);
router.post("/workout/:id/hide", workout, coaches, as("workout"), validate(coachingPlanHideSchema), plans.hide);
router.post("/workout/:id/unhide", workout, coaches, as("workout"), plans.unhide);
router.post("/workout/:id/archive", workout, coaches, as("workout"), plans.archive);
router.post("/workout/:id/unarchive", workout, coaches, as("workout"), plans.unarchive);

router.get("/nutrition/member/:memberId", nutrition, coaches, as("nutrition"), plans.listForMember);
router.post("/nutrition/:id/publish", nutrition, coaches, as("nutrition"), plans.publish);
router.post("/nutrition/:id/hide", nutrition, coaches, as("nutrition"), validate(coachingPlanHideSchema), plans.hide);
router.post("/nutrition/:id/unhide", nutrition, coaches, as("nutrition"), plans.unhide);
router.post("/nutrition/:id/archive", nutrition, coaches, as("nutrition"), plans.archive);
router.post("/nutrition/:id/unarchive", nutrition, coaches, as("nutrition"), plans.unarchive);

module.exports = router;

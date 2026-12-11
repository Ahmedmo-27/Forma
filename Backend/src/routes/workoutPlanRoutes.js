const express = require("express");
const router = express.Router();
const plans = require("../controllers/workoutPlanController");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const validate = require("../middleware/validate");
const {
    workoutPlanCreateSchema,
    workoutPlanUpdateSchema,
    workoutTemplateCreateSchema,
} = require("../validation/workoutPlanSchemas");

/**
 * Workout plan builder API: create, read and edit workout plan drafts, and the gym's workout templates
 * (docs/COACHING_PLANS_PLAN.md §5 C2). Mounted at /api/coaching/workout-plans in app.js.
 * Who may act on which member is decided per member in services/coaching/planLifecycle.js.
 * Publish / hide / unhide / archive: routes/coachingPlanRoutes.js.
 */
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireAccess("coaching"));

const coaches = allowRoles("coach_clients", "Coach", "Head Coach", "Owner", "General Manager");
const templateSavers = allowRoles("coach_templates_save", "Coach", "Head Coach", "Owner", "General Manager");
const workout = requireFeature("coaching_workouts");

// Templates first, so "/templates" is never read as a plan id.
router.get("/templates", workout, coaches, plans.listTemplates);
router.post("/templates", workout, coaches, templateSavers, validate(workoutTemplateCreateSchema), plans.saveTemplate);
router.delete("/templates/:id", workout, coaches, plans.deleteTemplate);

router.post("/", workout, coaches, validate(workoutPlanCreateSchema), plans.create);
router.get("/:id", workout, coaches, plans.getOne);
router.patch("/:id", workout, coaches, validate(workoutPlanUpdateSchema), plans.update);

module.exports = router;

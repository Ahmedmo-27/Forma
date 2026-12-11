const express = require("express");
const router = express.Router();
const plans = require("../controllers/nutritionPlanController");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const validate = require("../middleware/validate");
const {
    createNutritionPlanSchema,
    updateNutritionPlanSchema,
    suggestTargetsSchema,
    saveNutritionTemplateSchema,
} = require("../validation/nutritionPlanSchemas");

/**
 * Nutrition plan builder API: create, read and edit nutrition plan drafts, targets helper, templates.
 * Mounted at /api/coaching/nutrition-plans in app.js (docs/COACHING_PLANS_PLAN.md §5 C3).
 * Who may act on which member is decided per member by utils/coachingAccess.js inside
 * services/coaching/planLifecycle.js.
 */
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireAccess("coaching"));

const coaches = allowRoles("coach_clients", "Coach", "Head Coach", "Owner", "General Manager");
const templateSavers = allowRoles("coach_templates_save", "Coach", "Head Coach", "Owner", "General Manager");
const nutrition = requireFeature("coaching_nutrition");

// Static paths first, so they never match /:id.
router.post("/targets/suggest", nutrition, coaches, validate(suggestTargetsSchema), plans.suggestTargets);
router.get("/templates", nutrition, coaches, plans.listTemplates);
router.post("/templates", nutrition, coaches, templateSavers, validate(saveNutritionTemplateSchema), plans.saveTemplate);
router.delete("/templates/:id", nutrition, coaches, plans.deleteTemplate);

router.post("/", nutrition, coaches, validate(createNutritionPlanSchema), plans.create);
router.get("/:id", nutrition, coaches, plans.getOne);
router.patch("/:id", nutrition, coaches, validate(updateNutritionPlanSchema), plans.update);

module.exports = router;

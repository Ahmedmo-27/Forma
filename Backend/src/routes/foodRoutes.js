const express = require("express");
const router = express.Router();
const foods = require("../controllers/foodController");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const validate = require("../middleware/validate");
const { createCustomFoodSchema, updateCustomFoodSchema } = require("../validation/schemas");

// Food database for coaching nutrition plans: shared reference foods plus the gym's own foods.
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("pt_tracking"));
router.use(requireAccess("coaching"));

const coaches = allowRoles("coach_foods", "Coach", "Head Coach", "Owner", "General Manager");

router.get("/search", coaches, foods.search);
router.get("/categories", coaches, foods.categories);
router.get("/custom", coaches, foods.listCustom);
router.post("/custom", coaches, validate(createCustomFoodSchema), foods.createCustom);
router.patch("/custom/:id", coaches, validate(updateCustomFoodSchema), foods.updateCustom);
router.delete("/custom/:id", coaches, foods.archiveCustom);
router.get("/:kind/:id", coaches, foods.getOne);

module.exports = router;

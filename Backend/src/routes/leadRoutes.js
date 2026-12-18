const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const validate = require("../middleware/validate");
const { requireFeature } = require("../middleware/featureGating");
const { locationScopeOptional } = require("../middleware/locationScope");
const { createLeadSchema, updateLeadSchema, leadActivitySchema } = require("../validation/leadSchemas");
const { getBoard, getFollowUps, getLead, createLead, updateLead, addActivity } = require("../controllers/leadController");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("sales_crm"));
router.use(requireAccess("sales"));
router.use(locationScopeOptional);

const salesStaff = allowRoles("sales_members", "Sales", "Sales Manager", "Owner", "General Manager");

// Not cached: the board must show a move or a sale right away.
router.get("/board", salesStaff, getBoard);
router.get("/follow-ups", salesStaff, getFollowUps);
router.get("/:id", salesStaff, getLead);
router.post("/", salesStaff, validate(createLeadSchema), createLead);
router.patch("/:id", salesStaff, validate(updateLeadSchema), updateLead);
router.post("/:id/activities", salesStaff, validate(leadActivitySchema), addActivity);

module.exports = router;

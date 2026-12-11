/**
 * App notifications: staff write and send push notifications to member app
 * phones. The gym needs the mobile app and the app_notifications feature;
 * Owner, General Manager and Sales Manager have it by default (access key app_push).
 */
const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const { getOverview, getHistory, getOne, sendNotification } = require("../controllers/appNotificationController");

const PUSH_ROLES = ["Owner", "General Manager", "Sales Manager"];
const canPush = allowRoles("app_push", ...PUSH_ROLES);

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("mobile_app"));
router.use(requireFeature("app_notifications"));

router.get("/overview", canPush, getOverview);
router.get("/", canPush, getHistory);
router.post("/", canPush, sendNotification);
router.get("/:id", canPush, getOne);

module.exports = router;

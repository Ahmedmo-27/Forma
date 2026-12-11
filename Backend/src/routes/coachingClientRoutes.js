const express = require("express");
const router = express.Router();
const clients = require("../controllers/coachingClientController");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");

/**
 * My PT clients: each PT client with plan status, PT period, PT-expired prompts (coaching phase C4).
 * Mounted at /api/coaching/clients in app.js. A Coach sees their own clients; Head Coach, Owner and GM see all.
 */
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireAccess("coaching"));

router.get(
    "/",
    requireFeature("coaching_workouts"),
    allowRoles("coach_clients", "Coach", "Head Coach", "Owner", "General Manager"),
    clients.list
);

module.exports = router;

const express = require("express");
const router = express.Router();
const {
    getCreatedTasks,
    getAssigningOverview,
    getAssignedTasks,
    getAssignedHistory,
    completeMemberTask,
} = require("../controllers/taskController");
const {
    getTaskAssignmentRequests,
    acceptRequest,
    rejectRequest,
} = require("../controllers/taskAssignmentRequestController");
const { protect, authorizeRoles } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { requireFeature } = require("../middleware/featureGating");
const { allowAnyFeature } = require("../middleware/accessMiddleware");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const { locationScopeOptional } = require("../middleware/locationScope");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("tasks"));
router.use(locationScopeOptional);

// ============================================================================
// 1. ASSIGNING PLAYER ROUTES (Player Type: Assigning)
// Strictly for Sales Manager, Head Coach, Owner, General Manager,
// or staff with explicit "transfer" / "coach_transfer" permissions.
// Regular Sales and Coaches are NOT authorized on these endpoints.
// ============================================================================
const assigningGuard = allowAnyFeature(["transfer", "coach_transfer"], "Sales Manager", "Head Coach", "Owner", "General Manager");
const taskRequestGuard = allowAnyFeature(["transfer", "coach_transfer"], "Sales Manager", "Head Coach", "Owner", "General Manager");
const taskReviewGuard = authorizeRoles("Owner", "General Manager");

// History & list of tasks created by the manager
router.get("/assigning/created", assigningGuard, getCreatedTasks);
router.get("/assigning/history", assigningGuard, getCreatedTasks);

// Overview metrics of created assignments (progress, counts, completion rate)
router.get("/assigning/overview", assigningGuard, getAssigningOverview);

// Grant-based assigners propose tasks; Owner/GM accept or reject.
router.get("/assignment-requests", taskRequestGuard, getTaskAssignmentRequests);
router.post("/assignment-requests/:id/accept", taskReviewGuard, autoInvalidate(["members", "tasks"]), acceptRequest);
router.post("/assignment-requests/:id/reject", taskReviewGuard, rejectRequest);

// ============================================================================
// 2. ASSIGNED PLAYER ROUTES (Player Type: Assigned)
// For regular Sales and Coaches (and managers with assigned tasks).
// Zero privilege requirement beyond their core assigned role.
// ============================================================================
const assignedGuard = allowAnyFeature(["sales_members", "coach_members", "transfer", "coach_transfer"], "Sales", "Coach", "Sales Manager", "Head Coach", "Owner", "General Manager");

// Active tasks assigned to the caller
router.get("/assigned/active", assignedGuard, getAssignedTasks);

// Complete history of members assigned to the caller
router.get("/assigned/history", assignedGuard, getAssignedHistory);

// Mark an assigned member task as completed
router.patch("/assigned/:taskId/members/:memberId/complete", assignedGuard, autoInvalidate(["members"]), completeMemberTask);

// ============================================================================
// 3. BACKWARD-COMPATIBILITY ALIASES
// Kept to ensure uninterrupted operation for existing callers.
// ============================================================================
router.get("/created", assigningGuard, getCreatedTasks);
router.get("/assigned", assignedGuard, getAssignedTasks);
router.get("/history", assignedGuard, getAssignedHistory);
router.patch("/:taskId/members/:memberId/complete", assignedGuard, autoInvalidate(["members"]), completeMemberTask);

module.exports = router;

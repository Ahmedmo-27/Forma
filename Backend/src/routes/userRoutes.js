const express = require("express");
const router = express.Router();
const {
    registerUser,
    loginUser,
    selectTenant,
    logoutUser,
    getSalesRevenue,
    getSalesManagerRevenue,
    getSalesUsers,
    getReceptionists,
    getSalesReps,
    getMyProfile,
    getUserById,
    updateSalesRepTarget,
    createStaffUser,
    updateSalesRepAbilities,
    updateCoachRepAbilities,
    getSalesTeam,
    getSalesProfile,
    getDropInPayments,
    getSubscriptionsByDate,
    getSalesMySubscriptions,
    change_Role,
    getCoachTeam,
    getCoachProfile,
    getPtReportData,
    getMyCoachStats,
    updatePhonePrivacy,
    updateStaffMobile,
    getReceptionistTeam,
    resetUserPassword,
    changeMyPassword,
    resendStaffInvite,
    lockStaffUser,
    suspendStaffUser,
    unlockStaffUser,
    updateMyProfile,
    uploadMyPhoto,
    deleteMyPhoto,
    checkUsernameAvailability,
    getTeamsPage
} = require("../controllers/userController");
const {
    searchUsersForAccess,
    getUserAccess,
    updateUserAccess,
    updateUserAreaAccess,
} = require("../controllers/accessController");
const { protect, authorizeRoles } = require("../middleware/authMiddleware");
const { allowRoles, allowAnyFeature } = require("../middleware/accessMiddleware");
const loginLimiter = require("../middleware/loginLimiter");
const uploadLimiter = require("../middleware/uploadLimiter");
const { uploadStaffPhoto } = require("../config/multer");
const { forgotPasswordLimiter, setupPasswordLimiter } = loginLimiter;
const validate = require("../middleware/validate");
const {
    loginSchema,
    selectTenantSchema,
    createStaffSchema,
    setupPasswordSchema,
    forgotPasswordSchema,
    blockStaffSchema,
    suspendStaffSchema,
} = require("../validation/schemas");
const { setupPassword, forgotPassword } = require("../controllers/passwordSetupController");
const { enforceStaffLimit, enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { requireFeature } = require("../middleware/featureGating");
const { cacheResponse } = require("../middleware/apiCache");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const { locationScopeOptional } = require("../middleware/locationScope");

// Public auth — rate limited + validated
router.post("/login", loginLimiter, validate(loginSchema), loginUser);
router.post("/select-tenant", loginLimiter, validate(selectTenantSchema), selectTenant);
router.post("/logout", logoutUser);
router.post("/setup-password", setupPasswordLimiter, validate(setupPasswordSchema), setupPassword);
router.post("/forgot-password", forgotPasswordLimiter, validate(forgotPasswordSchema), forgotPassword);

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(locationScopeOptional);

// Registration is Owner-only (was publicly open — anyone could create Receptionist accounts)
router.post("/register", authorizeRoles("Owner"), requireFeature("staff_management"), enforceStaffLimit, autoInvalidate(["users"]), registerUser);

router.get("/profile", (req, res) => {
    res.json({ message: "protected route accessed", user: req.user });
});

router.get("/me", getMyProfile);
router.patch("/me", autoInvalidate(["users"]), updateMyProfile);
router.post("/me/photo", uploadLimiter, uploadStaffPhoto, autoInvalidate(["users"]), uploadMyPhoto);
router.delete("/me/photo", uploadLimiter, autoInvalidate(["users"]), deleteMyPhoto);
router.post("/me/password", loginLimiter, autoInvalidate(["users"]), changeMyPassword);
router.get("/username-available", checkUsernameAvailability);
router.get("/access/search", allowRoles("access_control", "Owner", "General Manager", "Sales Manager", "Head Coach"), requireFeature("access_control"), searchUsersForAccess);
router.get("/sales-revenue", allowRoles("sales_dashboard", "Sales"), requireFeature("sales_crm"), cacheResponse({ ttlSeconds: 60, scope: "user", tags: ["revenue"] }), getSalesRevenue);
router.get("/sales-manager/revenue", allowRoles("reports", "Sales Manager", "Owner", "Accountant"), requireFeature("accounting"), cacheResponse({ ttlSeconds: 120, tags: ["revenue"] }), getSalesManagerRevenue);
router.get("/sales-manager/subscriptions", allowRoles("reports", "Sales Manager", "Owner", "Accountant"), requireFeature("accounting"), cacheResponse({ ttlSeconds: 120, tags: ["revenue", "contracts"] }), getSubscriptionsByDate);
router.get("/sales-manager/drop-ins", allowRoles("targets", "Sales Manager", "Owner", "General Manager", "Accountant"), requireFeature("accounting"), cacheResponse({ ttlSeconds: 120, tags: ["revenue", "contracts"] }), getDropInPayments);
router.get("/my-subscriptions", allowRoles("sales_dashboard", "Sales"), requireFeature("sales_crm"), cacheResponse({ ttlSeconds: 60, scope: "user", tags: ["revenue"] }), getSalesMySubscriptions);
router.get("/sales-reps", allowRoles("sales_team", "Sales Manager", "Owner"), requireFeature("sales_crm"), cacheResponse({ ttlSeconds: 180, tags: ["users"] }), getSalesReps);
router.get("/sales", allowAnyFeature(["sales_team", "members", "sales_members", "member_profile", "reports", "contracts"], "Sales Manager", "Owner", "Accountant", "Receptionist", "Sales", "General Manager", "Head Coach"), cacheResponse({ ttlSeconds: 180, tags: ["users"] }), getSalesUsers);
router.get("/receptionists", cacheResponse({ ttlSeconds: 180, tags: ["users"] }), getReceptionists);
router.get("/team", allowRoles("sales_team", "Sales Manager", "Owner", "Accountant"), requireFeature("sales_crm"), cacheResponse({ ttlSeconds: 180, tags: ["users"] }), getSalesTeam);
router.get("/team/:id", allowRoles("sales_team", "Sales Manager", "Owner", "Accountant"), requireFeature("sales_crm"), cacheResponse({ ttlSeconds: 180, tags: ["users"] }), getSalesProfile);
router.get("/my-coach-stats", allowRoles("coach_dashboard", "Coach", "Head Coach"), requireFeature("coaching"), cacheResponse({ ttlSeconds: 60, scope: "user", tags: ["users", "members"] }), getMyCoachStats);
router.get("/coach-team", allowAnyFeature(["coach_team", "members", "sales_members", "member_profile", "reports", "check_in"], "Head Coach", "Owner", "Sales Manager", "Receptionist", "Sales", "Accountant", "General Manager"), requireFeature("coaching"), cacheResponse({ ttlSeconds: 180, tags: ["users"] }), getCoachTeam);
router.get("/coach-team/:id", allowRoles("coach_team", "Head Coach", "Owner"), requireFeature("coaching"), cacheResponse({ ttlSeconds: 180, tags: ["users", "members"] }), getCoachProfile);
router.get("/pt-report", allowRoles("pt_report", "Head Coach", "Owner", "General Manager"), requireFeature("coaching"), cacheResponse({ ttlSeconds: 60, tags: ["users", "members"] }), getPtReportData);
router.post("/staff", allowRoles("staff", "Sales Manager", "Owner", "General Manager", "Head Coach"), requireFeature("staff_management"), enforceStaffLimit, validate(createStaffSchema), autoInvalidate(["users"]), createStaffUser);
router.patch("/:id/target", protect, allowRoles("targets", "Sales Manager", "Owner", "General Manager", "Accountant"), requireFeature("accounting"), autoInvalidate(["users", "revenue"]), updateSalesRepTarget);
router.patch("/:id/abilities", protect, authorizeRoles("Sales Manager", "Owner", "General Manager"), autoInvalidate(["users"]), updateSalesRepAbilities);
router.patch("/:id/coach-abilities", protect, authorizeRoles("Head Coach", "Owner", "General Manager"), requireFeature("coaching"), autoInvalidate(["users"]), updateCoachRepAbilities);
router.patch("/:id/phone-privacy", protect, authorizeRoles("Sales Manager", "Owner", "General Manager"), autoInvalidate(["users"]), updatePhonePrivacy);
router.patch("/:id/mobile", protect, authorizeRoles("Sales Manager", "Owner"), autoInvalidate(["users"]), updateStaffMobile);
router.patch("/:id/reset-password", protect, allowRoles("staff", "Owner", "General Manager", "Sales Manager", "Head Coach"), requireFeature("staff_management"), autoInvalidate(["users"]), resetUserPassword);
router.post("/:id/resend-invite", protect, allowRoles("staff", "Owner", "General Manager", "Sales Manager", "Head Coach"), requireFeature("staff_management"), resendStaffInvite);
router.patch("/:id/lock", protect, authorizeRoles("Owner", "General Manager"), requireFeature("staff_management"), validate(blockStaffSchema), autoInvalidate(["users"]), lockStaffUser);
router.patch("/:id/suspend", protect, authorizeRoles("Owner", "General Manager"), requireFeature("staff_management"), validate(suspendStaffSchema), autoInvalidate(["users"]), suspendStaffUser);
router.patch("/:id/unlock", protect, authorizeRoles("Owner", "General Manager"), requireFeature("staff_management"), autoInvalidate(["users"]), unlockStaffUser);
router.get("/receptionist-team", protect, allowRoles("sales_team", "Sales Manager", "Owner", "Accountant"), cacheResponse({ ttlSeconds: 180, tags: ["users"] }), getReceptionistTeam);
router.patch("/changerole/:id/:new_role", protect, allowRoles("change_role", "Owner", "General Manager", "Sales Manager"), requireFeature("staff_management"), autoInvalidate(["users"]), change_Role);
router.get("/allTeams", protect, allowRoles("teams_overview", "Owner"), requireFeature("staff_management"), cacheResponse({ ttlSeconds: 180, tags: ["users"] }), getTeamsPage);
router.get("/:id/access", allowRoles("access_control", "Owner", "General Manager", "Sales Manager", "Head Coach"), requireFeature("access_control"), getUserAccess);
router.put("/:id/access", allowRoles("access_control", "Owner", "General Manager", "Sales Manager", "Head Coach"), requireFeature("access_control"), autoInvalidate(["users"]), updateUserAccess);
router.patch("/:id/access", allowRoles("access_control", "Owner", "General Manager"), requireFeature("access_control"), autoInvalidate(["users"]), updateUserAreaAccess);
router.get("/:id", protect, authorizeRoles("Sales Manager", "Owner", "Accountant", "General Manager"), cacheResponse({ ttlSeconds: 180, tags: ["users"] }), getUserById);


module.exports = router;

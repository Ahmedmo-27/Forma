const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, allowAnyFeature } = require("../middleware/accessMiddleware");
const validate = require("../middleware/validate");
const { requireFeature } = require("../middleware/featureGating");
const { cacheResponse } = require("../middleware/apiCache");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const { locationScopeOptional } = require("../middleware/locationScope");
const {
    createExceptionSchema,
    exceptionStatusSchema,
} = require("../validation/schemas");
const {
    createException,
    updateExceptionStatus,
    getExceptions,
    getMemberPendingException,
} = require("../controllers/packageExceptionController");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("exception_approvals"));
router.use(locationScopeOptional);

router.get("/", allowRoles("package_approvals", "Accountant", "Owner", "General Manager"), cacheResponse({ ttlSeconds: 60, tags: ["package-exceptions"] }), getExceptions);
// Read-only: anyone who can open a member profile Packages tab may see pending state.
router.get(
    "/member/:memberId",
    allowRoles(
        "member_profile",
        "Receptionist",
        "Owner",
        "Sales",
        "Sales Manager",
        "Coach",
        "Head Coach",
        "Accountant",
        "General Manager"
    ),
    cacheResponse({ ttlSeconds: 60, tags: ["package-exceptions"] }),
    getMemberPendingException
);
router.post("/", allowAnyFeature(["packages", "request_package"], "Sales", "Sales Manager", "Receptionist", "Owner", "General Manager"), validate(createExceptionSchema), autoInvalidate(["package-exceptions"]), createException);
router.put("/:id/status", allowRoles("package_approvals", "Accountant", "Owner", "General Manager"), validate(exceptionStatusSchema), autoInvalidate(["package-exceptions", "contracts", "revenue"]), updateExceptionStatus);

module.exports = router;

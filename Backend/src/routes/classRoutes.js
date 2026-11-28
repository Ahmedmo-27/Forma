const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, allowAnyFeature, requireAccess } = require("../middleware/accessMiddleware");
const validate = require("../middleware/validate");
const { requireFeature } = require("../middleware/featureGating");
const { cacheResponse } = require("../middleware/apiCache");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const { createClassSchema, updateClassSchema } = require("../validation/schemas");
const { createClass, getAllClasses, updateClass, deleteClass } = require("../controllers/classController");
const { locationScopeOptional } = require("../middleware/locationScope");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("packages"));
router.use(locationScopeOptional);

// Catalog for package forms and desk class attendance.
router.get(
    "/",
    allowAnyFeature(
        ["packages", "request_package", "package_approvals", "bypass_package_approval", "check_in"],
        "Sales",
        "Sales Manager",
        "Owner",
        "Accountant",
        "General Manager",
        "Receptionist"
    ),
    cacheResponse({ ttlSeconds: 120, tags: ["classes"] }),
    getAllClasses
);

router.use(requireAccess("packages"));
router.post("/", allowRoles("packages", "Owner", "Sales Manager", "General Manager"), validate(createClassSchema), autoInvalidate(["classes", "packages"]), createClass);
router.patch("/:id", allowRoles("packages", "Owner", "Sales Manager", "General Manager"), validate(updateClassSchema), autoInvalidate(["classes", "packages"]), updateClass);
router.delete("/:id", allowRoles("packages", "Owner", "Sales Manager", "General Manager"), autoInvalidate(["classes", "packages"]), deleteClass);

module.exports = router;

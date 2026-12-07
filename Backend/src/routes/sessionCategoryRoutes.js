const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, allowAnyFeature, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const { cacheResponse } = require("../middleware/apiCache");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const {
    createCategory,
    getAllCategories,
    updateCategory,
    deleteCategory,
} = require("../controllers/sessionCategoryController");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("packages"));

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
    cacheResponse({ ttlSeconds: 120, tags: ["session-categories", "sessions"] }),
    getAllCategories
);

router.use(requireAccess("packages"));
router.post(
    "/",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["session-categories", "sessions", "packages"]),
    createCategory
);
router.patch(
    "/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["session-categories", "sessions", "packages"]),
    updateCategory
);
router.delete(
    "/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["session-categories", "sessions", "packages"]),
    deleteCategory
);

module.exports = router;

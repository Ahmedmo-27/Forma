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
} = require("../controllers/classCategoryController");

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
    cacheResponse({ ttlSeconds: 120, tags: ["class-categories", "classes"] }),
    getAllCategories
);

router.use(requireAccess("packages"));
router.post(
    "/",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["class-categories", "classes", "packages"]),
    createCategory
);
router.patch(
    "/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["class-categories", "classes", "packages"]),
    updateCategory
);
router.delete(
    "/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["class-categories", "classes", "packages"]),
    deleteCategory
);

module.exports = router;

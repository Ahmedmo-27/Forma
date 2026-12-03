const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, allowAnyFeature } = require("../middleware/accessMiddleware");
const validate = require("../middleware/validate");
const { requireFeature } = require("../middleware/featureGating");
const { cacheResponse } = require("../middleware/apiCache");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const { createPackageSchema, updatePackageSchema } = require("../validation/schemas");
const { createPackage, getAllPackages, updatePackage, deletePackage } = require("../controllers/packageController");
const { locationScopeOptional } = require("../middleware/locationScope");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("packages"));
router.use(locationScopeOptional);

// Create defaults to every staff role except Retail; update/delete stay managerial
// unless granted on the access page (hasExplicitGrant in allowRoles).
const PACKAGE_CREATE_ROLES = [
    "Owner",
    "General Manager",
    "Sales Manager",
    "Sales",
    "Head Coach",
    "Coach",
    "Receptionist",
    "Accountant",
];
const PACKAGE_MANAGE_ROLES = ["Owner", "Sales Manager", "General Manager"];

// Catalog pickers for assign / request / approve flows — not only package managers.
router.get(
    "/",
    allowAnyFeature(
        [
            "packages",
            "packages_create",
            "packages_update",
            "packages_delete",
            "request_package",
            "package_approvals",
            "bypass_package_approval",
        ],
        "Sales",
        "Sales Manager",
        "Owner",
        "Accountant",
        "General Manager",
        "Head Coach",
        "Coach",
        "Receptionist"
    ),
    cacheResponse({ ttlSeconds: 300, tags: ["packages"] }),
    getAllPackages
);

router.post(
    "/",
    allowRoles("packages_create", ...PACKAGE_CREATE_ROLES),
    validate(createPackageSchema),
    autoInvalidate(["packages"]),
    createPackage
);
router.patch(
    "/:id",
    allowRoles("packages_update", ...PACKAGE_MANAGE_ROLES),
    validate(updatePackageSchema),
    autoInvalidate(["packages"]),
    updatePackage
);
router.delete(
    "/:id",
    allowRoles("packages_delete", ...PACKAGE_MANAGE_ROLES),
    autoInvalidate(["packages"]),
    deletePackage
);

module.exports = router;

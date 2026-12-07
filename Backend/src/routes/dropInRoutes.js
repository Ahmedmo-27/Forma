const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, allowAnyFeature, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const {
    getDropInPricing,
    updateDropInDefaults,
    updateBranchOpenGymPrice,
    recordOpenGymDropIn,
    recordSessionDropIn,
    listDropIns,
} = require("../controllers/dropInController");
const { locationScopeOptional } = require("../middleware/locationScope");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("packages"));
router.use(locationScopeOptional);

router.get(
    "/pricing",
    allowAnyFeature(["packages", "check_in", "settings"], "Owner", "Sales Manager", "General Manager", "Receptionist", "Sales"),
    getDropInPricing
);

router.get(
    "/",
    allowAnyFeature(["packages", "check_in"], "Owner", "Sales Manager", "General Manager", "Receptionist", "Accountant", "Sales"),
    listDropIns
);

router.post(
    "/open-gym",
    allowAnyFeature(["check_in", "packages"], "Receptionist", "Owner", "Sales Manager", "Sales", "General Manager"),
    autoInvalidate(["dropins", "checkins", "members", "contracts", "revenue"]),
    recordOpenGymDropIn
);

router.post(
    "/session",
    allowAnyFeature(["check_in", "packages"], "Receptionist", "Owner", "Sales Manager", "Sales", "General Manager"),
    autoInvalidate(["dropins", "checkins", "members", "schedule", "contracts", "revenue"]),
    recordSessionDropIn
);

router.use(requireAccess("packages"));
router.patch(
    "/defaults",
    allowRoles("packages", "Owner", "General Manager", "Sales Manager"),
    autoInvalidate(["dropins", "sessions"]),
    updateDropInDefaults
);
router.patch(
    "/branches/:locationId/open-gym-price",
    allowRoles("packages", "Owner", "General Manager", "Sales Manager"),
    autoInvalidate(["dropins"]),
    updateBranchOpenGymPrice
);

module.exports = router;

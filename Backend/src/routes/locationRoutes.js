const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles } = require("../middleware/accessMiddleware");
const { authorizeRoles } = require("../middleware/authMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const {
    listLocations,
    createLocation,
    updateLocation,
    deleteLocation,
    updateCheckInMode,
    updateDefaultCheckInMode,
} = require("../controllers/locationController");
const { getStaffOccupancy, updateOccupancySettings } = require("../controllers/occupancyController");

router.use(protect);
router.use(enforceSubscriptionStatus);

router.get("/", listLocations);
// Live headcount per branch plus its occupancy settings (any signed-in staff, scoped to their branches).
router.get("/occupancy", getStaffOccupancy);
router.post(
    "/",
    allowRoles("settings", "Owner"),
    requireFeature("locations"),
    autoInvalidate(["tenant", "locations"]),
    createLocation
);
// Check-in mode (QR or physical access card): Owner and General Manager only.
// A role gate, not a feature key: desk staff hold check_in but must not switch it.
// Gym-wide default for branches that do not pick their own mode. Declared before
// "/:id/..." so "checkin-mode" is never read as a branch id.
router.patch(
    "/checkin-mode/default",
    authorizeRoles("Owner", "General Manager"),
    requireFeature("locations"),
    autoInvalidate(["tenant", "locations"]),
    updateDefaultCheckInMode
);
router.patch(
    "/:id/checkin-mode",
    authorizeRoles("Owner", "General Manager"),
    requireFeature("locations"),
    autoInvalidate(["tenant", "locations"]),
    updateCheckInMode
);
// Busy number, peak hours and visit lengths: Owner and General Manager, like check-in mode.
router.patch(
    "/:id/occupancy",
    authorizeRoles("Owner", "General Manager"),
    autoInvalidate(["tenant", "locations"]),
    updateOccupancySettings
);
router.patch(
    "/:id",
    allowRoles("settings", "Owner"),
    requireFeature("locations"),
    autoInvalidate(["tenant", "locations"]),
    updateLocation
);
router.delete(
    "/:id",
    allowRoles("settings", "Owner"),
    requireFeature("locations"),
    autoInvalidate(["tenant", "locations"]),
    deleteLocation
);

module.exports = router;

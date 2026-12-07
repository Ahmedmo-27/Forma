const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, allowAnyFeature, requireAccess } = require("../middleware/accessMiddleware");
const validate = require("../middleware/validate");
const { requireFeature } = require("../middleware/featureGating");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const {
    createSessionSeriesSchema,
    updateSessionSeriesSchema,
    createSessionSlotSchema,
    updateSessionSlotSchema,
} = require("../validation/schemas");
const {
    createSeries,
    listSeries,
    updateSeries,
    deleteSeries,
    getSchedule,
    getSlot,
    createSlot,
    updateSlot,
    cancelSlot,
} = require("../controllers/scheduleController");
const { locationScopeOptional } = require("../middleware/locationScope");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("packages"));
router.use(locationScopeOptional);

router.get(
    "/",
    allowAnyFeature(
        ["packages", "check_in"],
        "Owner",
        "Sales Manager",
        "General Manager",
        "Receptionist",
        "Accountant",
        "Head Coach",
        "Sales"
    ),
    getSchedule
);

router.get(
    "/slots/:id",
    allowAnyFeature(
        ["packages", "check_in"],
        "Owner",
        "Sales Manager",
        "General Manager",
        "Receptionist",
        "Accountant",
        "Head Coach",
        "Sales"
    ),
    getSlot
);

router.get(
    "/series",
    allowAnyFeature(["packages"], "Owner", "Sales Manager", "General Manager"),
    listSeries
);

router.use(requireAccess("packages"));
router.post(
    "/series",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    validate(createSessionSeriesSchema),
    autoInvalidate(["schedule", "sessions"]),
    createSeries
);
router.patch(
    "/series/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    validate(updateSessionSeriesSchema),
    autoInvalidate(["schedule", "sessions"]),
    updateSeries
);
router.delete(
    "/series/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["schedule", "sessions"]),
    deleteSeries
);
router.post(
    "/slots",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    validate(createSessionSlotSchema),
    autoInvalidate(["schedule"]),
    createSlot
);
router.patch(
    "/slots/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    validate(updateSessionSlotSchema),
    autoInvalidate(["schedule"]),
    updateSlot
);
router.delete(
    "/slots/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["schedule"]),
    cancelSlot
);

module.exports = router;

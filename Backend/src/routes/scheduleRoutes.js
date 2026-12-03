const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, allowAnyFeature, requireAccess } = require("../middleware/accessMiddleware");
const validate = require("../middleware/validate");
const { requireFeature } = require("../middleware/featureGating");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const {
    createClassSeriesSchema,
    updateClassSeriesSchema,
    createClassSessionSchema,
    updateClassSessionSchema,
} = require("../validation/schemas");
const {
    createSeries,
    listSeries,
    updateSeries,
    deleteSeries,
    getSchedule,
    getSession,
    createSession,
    updateSession,
    cancelSession,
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
    "/sessions/:id",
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
    getSession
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
    validate(createClassSeriesSchema),
    autoInvalidate(["schedule", "classes"]),
    createSeries
);
router.patch(
    "/series/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    validate(updateClassSeriesSchema),
    autoInvalidate(["schedule", "classes"]),
    updateSeries
);
router.delete(
    "/series/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["schedule", "classes"]),
    deleteSeries
);
router.post(
    "/sessions",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    validate(createClassSessionSchema),
    autoInvalidate(["schedule"]),
    createSession
);
router.patch(
    "/sessions/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    validate(updateClassSessionSchema),
    autoInvalidate(["schedule"]),
    updateSession
);
router.delete(
    "/sessions/:id",
    allowRoles("packages", "Owner", "Sales Manager", "General Manager"),
    autoInvalidate(["schedule"]),
    cancelSession
);

module.exports = router;

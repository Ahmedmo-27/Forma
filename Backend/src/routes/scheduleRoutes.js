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
const {
    getMyClasses,
    getClassQr,
    getSlotRoster,
    lookupForSlot,
    checkInToSlot,
} = require("../controllers/classCheckInController");
const {
    getSlotWaitlist,
    addToSlotWaitlist,
    removeFromSlotWaitlist,
    promoteSlotWaitlistEntry,
} = require("../controllers/scheduleWaitlistController");
const { locationScopeOptional } = require("../middleware/locationScope");

// Per-class check-in: desk staff (check_in) for any class in their branches,
// coaches (class_checkin) for the classes they teach. The controller enforces
// the coach assignment, the check-in window and the member's package rules.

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
    "/my-classes",
    allowRoles("class_checkin", "Coach", "Head Coach"),
    getMyClasses
);
router.get(
    "/slots/:id/roster",
    allowAnyFeature(
        ["check_in", "class_checkin"],
        "Owner",
        "General Manager",
        "Sales Manager",
        "Receptionist",
        "Sales",
        "Head Coach",
        "Coach"
    ),
    getSlotRoster
);
router.get(
    "/classes/:id/qr",
    allowAnyFeature(
        ["packages", "check_in", "class_checkin"],
        "Owner",
        "General Manager",
        "Sales Manager",
        "Receptionist",
        "Sales",
        "Head Coach",
        "Coach"
    ),
    getClassQr
);
router.get(
    "/slots/:id/check-in/lookup",
    allowAnyFeature(
        ["check_in", "class_checkin"],
        "Owner",
        "General Manager",
        "Sales Manager",
        "Receptionist",
        "Sales",
        "Head Coach",
        "Coach"
    ),
    lookupForSlot
);
router.post(
    "/slots/:id/check-in",
    allowAnyFeature(
        ["check_in", "class_checkin"],
        "Owner",
        "General Manager",
        "Sales Manager",
        "Receptionist",
        "Sales",
        "Head Coach",
        "Coach"
    ),
    autoInvalidate(["schedule", "checkins", "members"]),
    checkInToSlot
);

// Class waitlist: the desk and managers see and run the queue of a full class.
const waitlistDesk = allowAnyFeature(
    ["check_in", "packages"],
    "Owner",
    "General Manager",
    "Sales Manager",
    "Receptionist",
    "Sales",
    "Head Coach"
);
router.get("/slots/:id/waitlist", waitlistDesk, getSlotWaitlist);
router.post("/slots/:id/waitlist", waitlistDesk, autoInvalidate(["schedule"]), addToSlotWaitlist);
router.delete("/slots/:id/waitlist/:entryId", waitlistDesk, autoInvalidate(["schedule"]), removeFromSlotWaitlist);
router.post("/slots/:id/waitlist/:entryId/promote", waitlistDesk, autoInvalidate(["schedule"]), promoteSlotWaitlistEntry);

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

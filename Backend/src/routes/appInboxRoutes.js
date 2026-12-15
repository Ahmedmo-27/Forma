/**
 * Staff App inbox: orders, bookings and requests from the member app.
 * Front desk roles (check-in access) work it; the gym needs the mobile app.
 */
const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowAnyFeature } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const { locationScopeOptional } = require("../middleware/locationScope");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const {
    listAppOrders,
    cancelAppOrder,
    getAppOrderProof,
    verifyAppOrder,
    refundAppOrder,
    listAppBookings,
    cancelAppBooking,
    listAppRequests,
    reviewAppRequest,
    getAppInboxSummary,
} = require("../controllers/appInboxController");

const DESK_ROLES = ["Owner", "General Manager", "Sales Manager", "Receptionist", "Sales"];
const REFUND_ROLES = ["Owner", "General Manager"];
const desk = allowAnyFeature(["check_in", "members"], ...DESK_ROLES);

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("mobile_app"));
router.use(locationScopeOptional);

router.get("/summary", desk, getAppInboxSummary);
router.get("/orders", desk, listAppOrders);
router.post("/orders/:orderId/cancel", desk, cancelAppOrder);
// InstaPay: view the member's transfer screenshot, then approve or reject it.
router.get("/orders/:orderId/proof", desk, getAppOrderProof);
router.post("/orders/:orderId/verify", desk, verifyAppOrder);
// Card payments: a full refund through the gym's own provider (owner and GM only).
router.post("/orders/:orderId/refund", allowAnyFeature(["members"], ...REFUND_ROLES), autoInvalidate(["members"]), refundAppOrder);
router.get("/bookings", desk, listAppBookings);
router.post("/bookings/:bookingId/cancel", desk, cancelAppBooking);
router.get("/requests", desk, listAppRequests);
// Approving a freeze changes the member, like the staff freeze action.
router.post("/requests/:requestId/review", desk, autoInvalidate(["members"]), reviewAppRequest);

module.exports = router;

const express = require("express");
const router = express.Router();
const loginLimiter = require("../middleware/loginLimiter");
const uploadLimiter = require("../middleware/uploadLimiter");
const { uploadPaymentProof } = require("../config/multer");
const { csrfOrigin } = require("../middleware/csrfOrigin");
const {
    protectMember,
    requireMemberAppModule,
    requireMobileClient,
    requireFullMember,
} = require("../middleware/memberAuth");
const {
    login,
    logout,
    changePassword,
    getMe,
    getAttendance,
    getConfig,
} = require("../controllers/memberPortalController");
const {
    getCatalogPackages,
    getCatalogSchedule,
    getCatalogDropIns,
} = require("../controllers/memberCatalogController");
const {
    getMyBookings,
    createBooking,
    cancelMyBooking,
    getMyOrders,
    getMyOrder,
    createOrder,
    uploadOrderProof,
    checkoutOrder,
    cancelMyOrder,
    getMyRequests,
    createRequest,
    cancelMyRequest,
} = require("../controllers/memberAppActionsController");

// Member-facing API. Staff routes live under /api/members/:memberId/portal-access.
router.use(csrfOrigin);

router.post("/login", loginLimiter, login);
router.post("/logout", logout);

router.get("/me", protectMember, getMe);
// What this gym's app shows the signed-in member or guest (also embedded in /me).
router.get("/config", protectMember, getConfig);
router.get("/attendance", protectMember, getAttendance);
// Catalog (members and guests), mobile app only, when the gym has the catalog
// module on. The web portal stays read-only (QR, active package, visits).
const catalog = [protectMember, requireMobileClient, requireMemberAppModule("catalog")];
router.get("/catalog/packages", ...catalog, getCatalogPackages);
router.get("/catalog/schedule", ...catalog, getCatalogSchedule);
router.get("/catalog/drop-ins", ...catalog, getCatalogDropIns);
// Class bookings (members and guests). A class not covered by a package is a
// drop-in paid at reception, which the booking service checks separately.
const booking = [protectMember, requireMobileClient, requireMemberAppModule("booking")];
router.get("/bookings", ...booking, getMyBookings);
router.post("/bookings", ...booking, createBooking);
router.post("/bookings/:bookingId/cancel", ...booking, cancelMyBooking);
// Orders: buy a package, paid at the gym, by InstaPay (the member uploads the
// transfer screenshot; staff verify it in the App inbox) or by card on the gym's
// own Paymob account (checkout; the provider's callback lands on /api/webhooks).
const purchases = [protectMember, requireMobileClient, requireMemberAppModule("purchases")];
router.get("/orders", ...purchases, getMyOrders);
router.post("/orders", ...purchases, createOrder);
router.get("/orders/:orderId", ...purchases, getMyOrder);
router.post("/orders/:orderId/proof", ...purchases, uploadLimiter, uploadPaymentProof, uploadOrderProof);
router.post("/orders/:orderId/checkout", ...purchases, checkoutOrder);
router.post("/orders/:orderId/cancel", ...purchases, cancelMyOrder);
// Freeze and PT requests: members only (guests have no package to freeze).
const requests = [protectMember, requireMobileClient, requireMemberAppModule("requests"), requireFullMember];
router.get("/requests", ...requests, getMyRequests);
router.post("/requests", ...requests, createRequest);
router.post("/requests/:requestId/cancel", ...requests, cancelMyRequest);
router.post("/password", loginLimiter, protectMember, changePassword);

module.exports = router;

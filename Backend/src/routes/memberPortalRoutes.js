const express = require("express");
const router = express.Router();
const loginLimiter = require("../middleware/loginLimiter");
const uploadLimiter = require("../middleware/uploadLimiter");
const { uploadPaymentProof, uploadMemberAppPhoto } = require("../config/multer");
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
    deleteAccount,
    getMe,
    getAttendance,
    getConfig,
    uploadAppPhoto,
    deleteAppPhoto,
} = require("../controllers/memberPortalController");
const {
    getCatalogPackages,
    getCatalogSchedule,
    getCatalogDropIns,
} = require("../controllers/memberCatalogController");
const { getMemberGallery } = require("../controllers/galleryController");
const {
    getMyBookings,
    createBooking,
    cancelMyBooking,
    getMyWaitlist,
    joinMyWaitlist,
    leaveMyWaitlist,
    claimMyWaitlistSpot,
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
const { getMemberOccupancy } = require("../controllers/occupancyController");
const { registerDevice, removeDevice } = require("../controllers/memberDeviceController");
const { getNews, readNews, readAllNews, getBadges } = require("../controllers/memberNewsController");
const { getPendingCardChoices, resolveCardChoice } = require("../controllers/memberCardCheckInController");
const { memberClassCheckIn } = require("../controllers/memberClassCheckInController");
const { getHealth, putHealth, deleteHealth } = require("../controllers/memberHealthController");

// Member-facing API. Staff routes live under /api/members/:memberId/portal-access.
router.use(csrfOrigin);

router.post("/login", loginLimiter, login);
router.post("/logout", logout);

router.get("/me", protectMember, getMe);
// The member's own picture in the app (members and guests). The gym's check-in picture is separate and staff-only.
router.post("/me/photo", protectMember, requireMobileClient, uploadLimiter, uploadMemberAppPhoto, uploadAppPhoto);
router.delete("/me/photo", protectMember, requireMobileClient, uploadLimiter, deleteAppPhoto);
// What this gym's app shows the signed-in member or guest (also embedded in /me).
router.get("/config", protectMember, getConfig);
router.get("/attendance", protectMember, getAttendance);
// How busy the gym is right now, plus today's peak hours (home screen).
router.get("/occupancy", protectMember, getMemberOccupancy);
// Branch photos on the app's Home (members and guests), when the gym turned the Gallery on.
router.get("/gallery", protectMember, requireMobileClient, getMemberGallery);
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
// Class waitlist: queue for a full class; a seat that opens is held for the
// next in line, who claims it (POST .../claim, or POST /bookings) before it runs out.
router.get("/waitlist", ...booking, getMyWaitlist);
router.post("/waitlist/:slotId", ...booking, joinMyWaitlist);
router.delete("/waitlist/:slotId", ...booking, leaveMyWaitlist);
router.post("/waitlist/:slotId/claim", ...booking, claimMyWaitlistSpot);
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
// Push notifications: the app's Firebase Installation ID (members and guests).
// Coaching (workout and nutrition plans, InBody): mobile only, behind the "coaching" app module.
router.use("/coaching", require("./memberCoachingRoutes"));
// My training (own workouts, records, insights, PT preview): mobile only, behind the "training" app module.
router.use("/training", require("./memberTrainingRoutes"));
// My health: daily totals from the member's watch or phone. Members only; no staff route reads them.
const health = [protectMember, requireMobileClient, requireFullMember];
router.get("/health", ...health, getHealth);
router.put("/health", ...health, putHealth);
router.delete("/health", ...health, deleteHealth);

// Access-card taps waiting for the member to choose (class, PT or open gym).
const cardChoice = [protectMember, requireMobileClient];
router.get("/card-checkin/pending", ...cardChoice, getPendingCardChoices);
router.post("/card-checkin/:entryId/resolve", ...cardChoice, resolveCardChoice);

// Scan a class's QR code to check in on a package (web portal and app).
router.post("/class-check-in", protectMember, requireFullMember, memberClassCheckIn);
// News: every notification kept for the signed-in member or guest, and the app's counts.
const news = [protectMember, requireMobileClient];
router.get("/news", ...news, getNews);
router.post("/news/read-all", ...news, readAllNews);
router.post("/news/:newsId/read", ...news, readNews);
router.get("/badges", ...news, getBadges);
router.post("/devices", protectMember, requireMobileClient, registerDevice);
router.post("/devices/remove", protectMember, requireMobileClient, removeDevice);
router.post("/password", loginLimiter, protectMember, changePassword);
router.post("/account/delete", loginLimiter, protectMember, deleteAccount);

module.exports = router;

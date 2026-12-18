const express = require("express");
const router = express.Router();
const c = require("../controllers/ptBookingController");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const validate = require("../middleware/validate");
const { ptSlotCreateSchema, ptSlotUpdateSchema, ptBookingAddSchema, ptBookingResolveSchema } = require("../validation/memberTrainingSchemas");

/**
 * PT 1:1 times and bookings, staff side. Mounted at /api/coaching/pt-booking in app.js. A Coach manages only their
 * own times; Head Coach, Owner and GM manage any coach's (checked in services/coaching/ptBooking).
 */
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireAccess("coaching"));
router.use(requireFeature("pt_tracking"));

const staff = allowRoles("coach_clients", "Coach", "Head Coach", "Owner", "General Manager");

router.get("/slots", staff, c.listSlots);
router.post("/slots", staff, validate(ptSlotCreateSchema), c.createSlots);
router.patch("/slots/:id", staff, validate(ptSlotUpdateSchema), c.updateSlot);
router.post("/slots/:id/bookings", staff, validate(ptBookingAddSchema), c.addMember);
// Cancel a booking; { useSession: true } marks a late cancel or no-show as a used session.
router.post("/bookings/:id/resolve", staff, validate(ptBookingResolveSchema), c.resolveBooking);

module.exports = router;

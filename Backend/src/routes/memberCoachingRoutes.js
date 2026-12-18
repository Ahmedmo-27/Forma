const express = require("express");
const router = express.Router();
const {
    protectMember,
    requireMobileClient,
    requireFullMember,
    requireMemberAppModule,
} = require("../middleware/memberAuth");
const c = require("../controllers/memberCoachingController");
const uploadLimiter = require("../middleware/uploadLimiter");

/**
 * Member app coaching API (mobile only): today's workout and meals, ticks, plan overview, InBody self-logging and
 * progress. docs/COACHING_PLANS_PLAN.md §5 C5–C6. Mounted at /api/member-portal/coaching in
 * routes/memberPortalRoutes.js (which already applies csrfOrigin).
 *
 * Every route: signed-in member, mobile app, full member (not a guest), and the gym's "coaching" app module
 * (granted app_coaching AND switched on by the owner).
 */
const guard = [protectMember, requireMobileClient, requireFullMember, requireMemberAppModule("coaching")];

router.get("/today", ...guard, c.getToday);
router.get("/plans", ...guard, c.getPlans);
router.get("/exercises/:kind/:id", ...guard, c.getExerciseDetail);
router.get("/history", ...guard, c.getHistory);
router.get("/coach", ...guard, c.getCoach);
// Form clips: the phone uploads the video to the signed link, then calls /done so the server checks it.
// PT 1:1 booking with the member's own coach (services/coaching/ptBooking).
router.get("/pt-sessions", ...guard, c.ptSessions);
router.post("/pt-sessions/slots/:slotId/book", ...guard, c.bookPt);
router.delete("/pt-sessions/bookings/:id", ...guard, c.cancelPt);
router.get("/check-in", ...guard, c.getCheckIn);
router.get("/report", ...guard, c.getReport);
router.post("/renew", ...guard, c.renewPt);
router.put("/check-in", ...guard, c.saveCheckIn);
router.get("/clips", ...guard, c.listClips);
router.post("/clips", ...guard, uploadLimiter, c.startClip);
router.post("/clips/:id/done", ...guard, c.finishClip);
router.delete("/clips/:id", ...guard, c.deleteClip);
// Idempotent upserts (one log per member, plan and date) so the app can replay queued offline ticks.
router.put("/workout-log", ...guard, c.putWorkoutLog);
router.put("/nutrition-log", ...guard, c.putNutritionLog);
router.get("/measurements", ...guard, c.listMeasurements);
router.post("/measurements", ...guard, c.createMeasurement);
// InBody printout: read it into a draft the member checks, then keep it with the saved entry.
router.post("/measurements/scan", ...guard, uploadLimiter, c.uploadScanFile, c.scanMeasurement);
router.post("/measurements/:id/scan", ...guard, uploadLimiter, c.uploadScanFile, c.attachMeasurementScan);
router.delete("/measurements/:id", ...guard, c.deleteMeasurement);

module.exports = router;
module.exports.guard = guard;

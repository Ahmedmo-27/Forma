const express = require("express");
const router = express.Router();
const measurements = require("../controllers/bodyMeasurementController");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const validate = require("../middleware/validate");
const uploadLimiter = require("../middleware/uploadLimiter");
const { createBodyMeasurementSchema, updateBodyMeasurementSchema } = require("../validation/coachingProgressSchemas");

/**
 * InBody / body measurements recorded by staff, printout photos, progress data (coaching phase C4).
 * Mounted at /api/coaching/measurements in app.js.
 *
 * Reception records InBody too (docs/COACHING_PLANS_PLAN.md §6.3) but has no "coaching" area, so this router is
 * gated on the member profile key instead. Per-member rules (another coach's client, edit/delete rights) live in
 * services/coaching/measurements.js.
 */
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("coaching_progress"));

const staff = allowRoles("member_profile", "Receptionist", "Coach", "Head Coach", "Owner", "General Manager");

// Reads a printout (photo or PDF) into a draft the staff member checks before saving; saves nothing.
router.post("/scan", staff, uploadLimiter, measurements.uploadScanFile, measurements.scan);
router.post("/", staff, validate(createBodyMeasurementSchema), measurements.create);
router.get("/member/:memberId", staff, measurements.listForMember);
router.patch("/:id", staff, validate(updateBodyMeasurementSchema), measurements.update);
router.delete("/:id", staff, measurements.remove);
router.post("/:id/photo", staff, measurements.uploadPrintoutPhoto, measurements.addPhoto);
router.get("/:id/photo", staff, measurements.servePhoto);
router.delete("/:id/photo", staff, measurements.removePhoto);

module.exports = router;

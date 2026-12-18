const express = require("express");
const router = express.Router();
const {
    protectMember,
    requireMobileClient,
    requireFullMember,
    requireMemberAppModule,
} = require("../middleware/memberAuth");
const uploadLimiter = require("../middleware/uploadLimiter");
const c = require("../controllers/memberTrainingController");
const coaching = require("../controllers/memberCoachingController");

/**
 * My training in the member app (mobile only), free for every member: no PT needed. Mounted at
 * /api/member-portal/training in routes/memberPortalRoutes.js (which already applies csrfOrigin).
 * Every route needs the gym's "training" app module (granted app_training AND switched on by the owner). The owner
 * can also turn records, measurements, insights and the PT preview off one by one.
 */
const guard = [protectMember, requireMobileClient, requireFullMember, requireMemberAppModule("training")];

const requirePart = (part) => (req, res, next) => {
    if (req.memberAppConfig?.training?.[part] === true) return next();
    return res.status(403).json({ code: "APP_MODULE_DISABLED", module: "training", message: "This is not available at your gym." });
};

router.get("/", ...guard, c.getOverview);
router.get("/exercises", ...guard, c.getExercises);
// Idempotent: the app names each workout, so one saved offline can be sent again.
router.put("/workouts/:clientId", ...guard, c.putWorkout);
router.delete("/workouts/:clientId", ...guard, c.deleteWorkout);

// The same measurement actions PT members have under /coaching.
const measurements = [...guard, requirePart("measurements")];
router.get("/measurements", ...measurements, coaching.listMeasurements);
router.post("/measurements", ...measurements, coaching.createMeasurement);
router.post("/measurements/scan", ...measurements, uploadLimiter, coaching.uploadScanFile, coaching.scanMeasurement);
router.post("/measurements/:id/scan", ...measurements, uploadLimiter, coaching.uploadScanFile, coaching.attachMeasurementScan);
router.delete("/measurements/:id", ...measurements, coaching.deleteMeasurement);

router.get("/pt", ...guard, requirePart("ptPreview"), c.getPtPreview);
router.post("/pt/interest", ...guard, requirePart("ptPreview"), c.postPtInterest);

module.exports = router;

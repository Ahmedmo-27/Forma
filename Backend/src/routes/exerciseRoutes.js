const express = require("express");
const router = express.Router();
const exercises = require("../controllers/exerciseController");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const validate = require("../middleware/validate");
const uploadLimiter = require("../middleware/uploadLimiter");
const { uploadExerciseImage } = require("../config/multer");
const {
    createCustomExerciseSchema, updateCustomExerciseSchema, exerciseDevicesSchema, exerciseImageSchema,
} = require("../validation/schemas");

// Exercise library for coaching workout plans: shared reference exercises plus the gym's own.
router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("pt_tracking"));
router.use(requireAccess("coaching"));

const coaches = allowRoles("coach_exercises", "Coach", "Head Coach", "Owner", "General Manager");

router.get("/search", coaches, exercises.search);
router.get("/options", coaches, exercises.options);
router.get("/devices", coaches, exercises.listDevices);
router.get("/equipment", coaches, exercises.listEquipment);
router.get("/custom", coaches, exercises.listCustom);
router.post("/custom", coaches, validate(createCustomExerciseSchema), exercises.createCustom);
router.patch("/custom/:id", coaches, validate(updateCustomExerciseSchema), exercises.updateCustom);
router.delete("/custom/:id", coaches, exercises.archiveCustom);
router.post("/custom/:id/images", coaches, uploadLimiter, uploadExerciseImage, validate(exerciseImageSchema), exercises.addImage);
router.get("/custom/:id/images/:file", coaches, exercises.serveImage);
router.delete("/custom/:id/images/:file", coaches, exercises.removeImage);
router.get("/:kind/:id", coaches, exercises.getOne);
router.put("/:kind/:id/devices", coaches, validate(exerciseDevicesSchema), exercises.setDevices);

module.exports = router;

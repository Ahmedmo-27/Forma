const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, allowAnyFeature, requireAccess } = require("../middleware/accessMiddleware");
const validate = require("../middleware/validate");
const { requireFeature } = require("../middleware/featureGating");
const { cacheResponse } = require("../middleware/apiCache");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const { createSessionSchema, updateSessionSchema } = require("../validation/schemas");
const {
    createSession,
    getAllSessions,
    updateSession,
    deleteSession,
    setSessionImage,
    removeSessionImage,
} = require("../controllers/sessionController");
const { uploadClassImage } = require("../config/multer");
const uploadLimiter = require("../middleware/uploadLimiter");
const { locationScopeOptional } = require("../middleware/locationScope");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("packages"));
router.use(locationScopeOptional);

// Catalog for package forms and desk session attendance.
router.get(
    "/",
    allowAnyFeature(
        ["packages", "request_package", "package_approvals", "bypass_package_approval", "check_in"],
        "Sales",
        "Sales Manager",
        "Owner",
        "Accountant",
        "General Manager",
        "Receptionist"
    ),
    cacheResponse({ ttlSeconds: 120, tags: ["sessions"] }),
    getAllSessions
);

router.use(requireAccess("packages"));
router.post("/", allowRoles("packages", "Owner", "Sales Manager", "General Manager"), validate(createSessionSchema), autoInvalidate(["sessions", "packages"]), createSession);
router.patch("/:id", allowRoles("packages", "Owner", "Sales Manager", "General Manager"), validate(updateSessionSchema), autoInvalidate(["sessions", "packages"]), updateSession);
router.delete("/:id", allowRoles("packages", "Owner", "Sales Manager", "General Manager"), autoInvalidate(["sessions", "packages"]), deleteSession);
// The class picture in the member app schedule.
const editors = allowRoles("packages", "Owner", "Sales Manager", "General Manager");
router.post("/:id/image", editors, uploadLimiter, uploadClassImage, autoInvalidate(["sessions"]), setSessionImage);
router.delete("/:id/image", editors, autoInvalidate(["sessions"]), removeSessionImage);

module.exports = router;

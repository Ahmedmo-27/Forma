const express = require("express");
const router = express.Router();
const { protect, authorizeRoles } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { requireFeature } = require("../middleware/featureGating");
const validate = require("../middleware/validate");
const { uploadWhatsAppImage } = require("../config/whatsappUpload");
const {
    sendWhatsAppMessageSchema,
    sendWhatsAppImageSchema,
} = require("../validation/schemas");
const {
    getSession,
    start,
    logout,
    listSendAsUsers,
    sendMessage,
    sendImageMessage,
} = require("../controllers/whatsappSessionController");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("whatsapp"));

router.get("/session", getSession);
router.post("/session/start", start);
router.post("/session/logout", logout);
router.get("/send-as-users", authorizeRoles("Sales Manager"), listSendAsUsers);
router.post("/messages", validate(sendWhatsAppMessageSchema), sendMessage);
router.post(
    "/messages/image",
    uploadWhatsAppImage,
    validate(sendWhatsAppImageSchema),
    sendImageMessage
);

module.exports = router;

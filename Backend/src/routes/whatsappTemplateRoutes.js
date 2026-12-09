const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { allowRoles, requireAccess } = require("../middleware/accessMiddleware");
const validate = require("../middleware/validate");
const { requireFeature } = require("../middleware/featureGating");
const { cacheResponse } = require("../middleware/apiCache");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const {
    createWhatsAppTemplateSchema,
    updateWhatsAppTemplateSchema,
    logWhatsAppTemplateSendSchema,
} = require("../validation/schemas");
const {
    createTemplate,
    getTemplates,
    updateTemplate,
    deleteTemplate,
    logTemplateSend,
} = require("../controllers/whatsappTemplateController");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("whatsapp"));
router.use(requireAccess("whatsapp"));

router.get("/", cacheResponse({ ttlSeconds: 300, tags: ["whatsapp"], scope: "user" }), getTemplates);

router.post(
    "/log-send",
    validate(logWhatsAppTemplateSendSchema),
    logTemplateSend
);

router.post(
    "/",
    allowRoles("whatsapp_templates", "Owner", "Sales Manager", "Accountant", "Head Coach", "General Manager"),
    validate(createWhatsAppTemplateSchema),
    autoInvalidate(["whatsapp"]),
    createTemplate
);
router.patch(
    "/:id",
    allowRoles("whatsapp_templates", "Owner", "Sales Manager", "Accountant", "Head Coach", "General Manager"),
    validate(updateWhatsAppTemplateSchema),
    autoInvalidate(["whatsapp"]),
    updateTemplate
);
router.delete(
    "/:id",
    allowRoles("whatsapp_templates", "Owner", "Sales Manager", "Accountant", "Head Coach", "General Manager"),
    autoInvalidate(["whatsapp"]),
    deleteTemplate
);

module.exports = router;

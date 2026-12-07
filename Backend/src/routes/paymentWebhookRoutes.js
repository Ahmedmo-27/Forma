const express = require("express");
const { receiveCallback, returnPage } = require("../controllers/paymentWebhookController");

// Card payment providers call these (no login; each request is HMAC-checked
// with the gym's own secret). Allowed through maintenance mode.
const router = express.Router();
router.post("/:provider/:tenantSlug", receiveCallback);
router.get("/:provider/:tenantSlug/return", returnPage);

module.exports = router;

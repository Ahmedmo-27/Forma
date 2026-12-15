const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { requireFeature } = require("../middleware/featureGating");
const botLimiters = require("../middleware/botLimiter");
const validate = require("../middleware/validate");
const { chat } = require("../services/botChat");
const { tablesFor, answer, timeZoneOf } = require("../services/botData");
const { dataBody } = require("../services/botQuery");
const analyticsLimiter = require("../middleware/analyticsLimiter");
const { locationScopeOptional } = require("../middleware/locationScope");
const { dayKey } = require("../utils/revenueUtils");
const logger = require("../utils/logger");
const { chatBody } = require("../validation/botSchemas");

const router = express.Router();

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(locationScopeOptional);

router.post("/chat", requireFeature("forma_bot"), validate(chatBody), botLimiters, async (req, res) => {
    res.json(await chat({ ...req.body, tables: tablesFor(req), today: dayKey(new Date(), timeZoneOf(req)) }));
});

/** The numbers for a spec from /chat. They go to the dashboard only, never to the AI model. */
router.post("/data", requireFeature("forma_bot"), analyticsLimiter, validate(dataBody), async (req, res) => {
    try {
        const result = await answer(req, req.body);
        if (!result) return res.status(403).json({ message: "You do not have access to this data" });
        return res.json(result);
    } catch (error) {
        // Not a 5xx: those put the request, and the names typed in it, in the log.
        logger.error("bot", "Forma Bot could not count an answer", { table: req.body.table, error: error.message });
        return res.json({ failed: true });
    }
});

module.exports = router;

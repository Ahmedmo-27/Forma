const rateLimit = require("express-rate-limit");
const { BOT_GYM_MAX, BOT_GYM_WINDOW_MS, BOT_USER_MAX, BOT_USER_WINDOW_MS } = require("./rateLimitBudgets");
const { withRateLimitStore } = require("./rateLimitStore");

/**
 * Runs after protect. Over the limit is an empty answer, not a 429: the bot falls back to its built-in reply,
 * and securityMonitor would record staff chatting as an attack, with the typed message.
 */
const limiter = (windowMs, max, keyGenerator) => rateLimit(withRateLimitStore({
    windowMs,
    max,
    keyGenerator,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => res.status(200).json({}),
}));

/** The Groq quota is shared by every gym, so each person and each gym gets a part of it. */
const botLimiters = [
    limiter(BOT_USER_WINDOW_MS, BOT_USER_MAX, (req) => `bot-user:${req.user.id}`),
    limiter(BOT_GYM_WINDOW_MS, BOT_GYM_MAX, (req) => `bot-gym:${req.user.tenantId}`),
];

module.exports = botLimiters;

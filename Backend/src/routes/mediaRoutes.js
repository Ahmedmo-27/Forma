const express = require("express");
const rateLimit = require("express-rate-limit");
const { withRateLimitStore } = require("../middleware/rateLimitStore");
const storageService = require("../services/storageService");
const { isPlatformMediaKey, platformStorageKey } = require("../utils/exerciseMedia");

/**
 * Public, read-only exercise library photos: GET /media/exercises/<folder>/<id>/<n>.webp.
 *
 * They are the same for every gym and hold nothing private, so <img> tags load them without a session.
 * Mounted outside /api so a page of thumbnails doesn't use up the API's rate limit; it has its own, looser
 * one. Files never change once uploaded (a new photo gets a new key), so browsers keep them for a year, and
 * the most recent ones stay in memory here so R2 isn't read for every request.
 */
const router = express.Router();

const CACHE_MAX_ENTRIES = 600;
const cache = new Map();

function remember(key, buffer) {
    cache.set(key, buffer);
    if (cache.size > CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
}

const mediaLimiter = rateLimit(withRateLimitStore({
    windowMs: 15 * 60 * 1000,
    max: 5000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { code: "RATE_LIMITED", message: "Too many requests, try again later" },
}));

// Express 5 wildcard: req.params.rest is the path's segments after /exercises/.
router.get("/exercises/*rest", mediaLimiter, async (req, res, next) => {
    const rest = Array.isArray(req.params.rest) ? req.params.rest.join("/") : String(req.params.rest || "");
    const key = `exercises/${rest}`;
    if (!isPlatformMediaKey(key)) return res.status(404).json({ message: "Not found" });
    try {
        let buffer = cache.get(key);
        if (buffer) {
            cache.delete(key);
            cache.set(key, buffer);
        } else {
            const obj = await storageService.readPlatformObject(platformStorageKey(key));
            if (!obj) return res.status(404).json({ message: "Not found" });
            buffer = obj.buffer;
            remember(key, buffer);
        }
        res.setHeader("Content-Type", "image/webp");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        return res.send(buffer);
    } catch (err) {
        return next(err);
    }
});

router._cache = cache;
module.exports = router;

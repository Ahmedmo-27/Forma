const jwt = require("jsonwebtoken");
const { ipKeyGenerator } = require("express-rate-limit");
const { readTenantToken, readPlatformToken } = require("../utils/authCookies");

/**
 * Derive a rate-limit bucket key for /api requests.
 * Authenticated callers get a per-user bucket so staff sharing one branch Wi-Fi
 * IP do not exhaust each other's quota; anonymous or invalid tokens fall back to
 * the IPv6-normalized client IP.
 */
function rateLimitKey(req) {
    const isPlatformPath = String(req?.originalUrl || req?.path || "").startsWith("/api/platform");
    const checks = isPlatformPath
        ? [
            { token: readPlatformToken(req), secret: process.env.PLATFORM_JWT_SECRET, prefix: "platform" },
            { token: readTenantToken(req), secret: process.env.JWT_SECRET, prefix: "user" },
        ]
        : [
            { token: readTenantToken(req), secret: process.env.JWT_SECRET, prefix: "user" },
            { token: readPlatformToken(req), secret: process.env.PLATFORM_JWT_SECRET, prefix: "platform" },
        ];

    for (const { token, secret, prefix } of checks) {
        if (!token || !secret) continue;
        try {
            const decoded = jwt.verify(token, secret);
            if (decoded?.id) return `${prefix}:${String(decoded.id)}`;
        } catch {
            // Fall through to next token or IP fallback
        }
    }

    return ipKeyGenerator(req?.ip || "127.0.0.1");
}

module.exports = { rateLimitKey };

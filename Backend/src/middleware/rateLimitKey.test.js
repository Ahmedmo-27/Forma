import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const express = require("express");
const cookieParser = require("cookie-parser");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const { rateLimitKey } = require("./rateLimitKey");

describe("rateLimitKey", () => {
    const prevTenantSecret = process.env.JWT_SECRET;
    const prevPlatformSecret = process.env.PLATFORM_JWT_SECRET;

    beforeEach(() => {
        process.env.JWT_SECRET = "test-tenant-secret-32-chars-minimum-len";
        process.env.PLATFORM_JWT_SECRET = "test-platform-secret-32-chars-min-len";
    });

    afterEach(() => {
        if (prevTenantSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = prevTenantSecret;
        if (prevPlatformSecret === undefined) delete process.env.PLATFORM_JWT_SECRET;
        else process.env.PLATFORM_JWT_SECRET = prevPlatformSecret;
    });

    it("keys verified tenant Bearer tokens by user:<id>", () => {
        const token = jwt.sign({ id: "u-123" }, process.env.JWT_SECRET);
        const key = rateLimitKey({
            headers: { authorization: `Bearer ${token}` },
            cookies: {},
            ip: "198.51.100.10",
            originalUrl: "/api/members",
        });
        expect(key).toBe("user:u-123");
    });

    it("keys verified tenant cookie tokens by user:<id>", () => {
        const token = jwt.sign({ id: "u-cookie" }, process.env.JWT_SECRET);
        const key = rateLimitKey({
            headers: {},
            cookies: { forma_tenant: token },
            ip: "198.51.100.10",
            originalUrl: "/api/members",
        });
        expect(key).toBe("user:u-cookie");
    });

    it("keys platform tokens on /api/platform by platform:<id>", () => {
        const token = jwt.sign({ id: "plat-1" }, process.env.PLATFORM_JWT_SECRET);
        const key = rateLimitKey({
            headers: { authorization: `Bearer ${token}` },
            cookies: {},
            ip: "198.51.100.10",
            originalUrl: "/api/platform/tenants",
        });
        expect(key).toBe("platform:plat-1");
    });

    it("falls back to normalized IP when token is missing or invalid", () => {
        const keyMissing = rateLimitKey({
            headers: {},
            cookies: {},
            ip: "198.51.100.10",
            originalUrl: "/api/members",
        });
        const keyBad = rateLimitKey({
            headers: { authorization: "Bearer not-a-real-jwt" },
            cookies: {},
            ip: "198.51.100.10",
            originalUrl: "/api/members",
        });
        expect(keyMissing).toBe("198.51.100.10");
        expect(keyBad).toBe("198.51.100.10");
    });

    it("isolates buckets for multiple authenticated users behind one IP", async () => {
        const app = express();
        app.use(cookieParser());
        app.use(
            rateLimit({
                windowMs: 60_000,
                max: 2,
                keyGenerator: rateLimitKey,
                standardHeaders: true,
                legacyHeaders: false,
            })
        );
        app.get("/api/ping", (_req, res) => res.json({ ok: true }));

        const server = await new Promise((resolve) => {
            const s = app.listen(0, "127.0.0.1", () => resolve(s));
        });
        try {
            const { port } = server.address();
            const baseUrl = `http://127.0.0.1:${port}/api/ping`;
            const t1 = jwt.sign({ id: "staff-1" }, process.env.JWT_SECRET);
            const t2 = jwt.sign({ id: "staff-2" }, process.env.JWT_SECRET);

            expect((await fetch(baseUrl, { headers: { Authorization: `Bearer ${t1}` } })).status).toBe(200);
            expect((await fetch(baseUrl, { headers: { Authorization: `Bearer ${t1}` } })).status).toBe(200);
            expect((await fetch(baseUrl, { headers: { Authorization: `Bearer ${t1}` } })).status).toBe(429);

            // Second user on the exact same IP still has their full budget
            expect((await fetch(baseUrl, { headers: { Authorization: `Bearer ${t2}` } })).status).toBe(200);
            expect((await fetch(baseUrl, { headers: { Authorization: `Bearer ${t2}` } })).status).toBe(200);
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    });
});

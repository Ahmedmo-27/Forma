import { createRequire } from "node:module";
import express from "express";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);

function mockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
    };
}

function stubModule(resolvedPath, exports) {
    require.cache[resolvedPath] = {
        id: resolvedPath,
        filename: resolvedPath,
        loaded: true,
        exports,
    };
}

describe("WhatsApp template send & listing honors featureAccess.revokes for General Manager", () => {
    const savedCache = new Map();
    const cacheTargets = [
        "../../services/whatsapp/sessionManager",
        "../../utils/whatsappTracking",
        "../../utils/audit",
        "../../utils/cacheInvalidator",
        "../../models/User",
        "../../models/WhatsAppSession",
        "../../models/WhatsAppTemplate",
        "../../utils/memberLookup",
        "../../utils/fileMagic",
        "../../controllers/whatsappSessionController",
        "../../controllers/whatsappTemplateController",
        "../../routes/whatsappTemplateRoutes",
        "../../middleware/authMiddleware",
        "../../middleware/tenantStatus",
        "../../middleware/featureGating",
    ];

    let sendText;
    let sessionController;
    let templateController;
    let ForbiddenError;

    beforeEach(() => {
        for (const spec of cacheTargets) {
            const resolved = require.resolve(spec);
            if (!savedCache.has(resolved)) {
                savedCache.set(resolved, require.cache[resolved] || null);
            }
        }
        vi.resetModules();

        ({ ForbiddenError } = require("../../utils/errors"));
        sendText = vi.fn().mockResolvedValue({ status: "sent", messageId: "M_REVOKED" });

        stubModule(require.resolve("../../services/whatsapp/sessionManager"), {
            WhatsAppSessionError: class WhatsAppSessionError extends Error {
                constructor(code, message) {
                    super(message);
                    this.code = code;
                }
            },
            getSessionStatus: vi.fn().mockResolvedValue({ status: "connected", phone: "201001111111" }),
            startSession: vi.fn().mockResolvedValue({ status: "qr", qr: "QR1" }),
            logoutSession: vi.fn().mockResolvedValue({ status: "disconnected", phone: null, qr: null }),
            sendText,
            sendImage: vi.fn().mockResolvedValue({ status: "sent", messageId: "IMG1" }),
        });
        stubModule(require.resolve("../../utils/whatsappTracking"), {
            assertMonthlyAllowance: vi.fn().mockResolvedValue(undefined),
            assertDailySessionAllowance: vi.fn().mockResolvedValue(undefined),
            getDailySessionStatus: vi.fn().mockResolvedValue({}),
            incrementCachedAllowance: vi.fn(),
        });
        stubModule(require.resolve("../../utils/audit"), {
            writeAudit: vi.fn().mockResolvedValue(undefined),
        });
        stubModule(require.resolve("../../utils/cacheInvalidator"), {
            invalidateTenantCache: vi.fn(),
        });
        stubModule(require.resolve("../../models/User"), {
            findOne: vi.fn(),
            find: vi.fn(),
        });
        stubModule(require.resolve("../../models/WhatsAppSession"), {
            find: vi.fn(),
        });
        stubModule(require.resolve("../../models/WhatsAppTemplate"), {
            findById: vi.fn(() => ({ select: vi.fn().mockResolvedValue(null) })),
            exists: vi.fn().mockResolvedValue({ _id: "tpl1" }),
            countDocuments: vi.fn().mockResolvedValue(1),
            aggregate: vi.fn().mockResolvedValue([{ _id: "tpl1", name: "Our packages", type: "packages" }]),
        });
        stubModule(require.resolve("../../utils/memberLookup"), {
            findMemberByIdentifier: vi.fn().mockResolvedValue(null),
        });
        stubModule(require.resolve("../../utils/fileMagic"), {
            detectMimeFromBuffer: vi.fn(() => "image/png"),
            IMAGE_ONLY: new Set(["image/png", "image/jpeg", "image/webp"]),
        });

        delete require.cache[require.resolve("../../controllers/whatsappSessionController")];
        delete require.cache[require.resolve("../../controllers/whatsappTemplateController")];
        sessionController = require("../../controllers/whatsappSessionController");
        templateController = require("../../controllers/whatsappTemplateController");
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const [resolved, original] of savedCache.entries()) {
            if (original) require.cache[resolved] = original;
            else delete require.cache[resolved];
        }
    });

    afterAll(() => {
        for (const [resolved, original] of savedCache.entries()) {
            if (original) require.cache[resolved] = original;
            else delete require.cache[resolved];
        }
    });

    it("denies General Manager with featureAccess.revokes=['whatsapp_send'] on sendMessage, getTemplates, and logTemplateSend", async () => {
        const gmRevoked = {
            id: "gm-revoked",
            tenantId: "t1",
            role: "General Manager",
            featureAccess: { grants: [], revokes: ["whatsapp_send"] },
            accessOverrides: { add: [], remove: [] },
        };

        // 1. POST /api/whatsapp/messages must reject with ForbiddenError (AUTH_FORBIDDEN)
        const nextSend = vi.fn();
        await sessionController.sendMessage({
            user: gmRevoked,
            tenant: { _id: "t1", roleAccess: null },
            body: { phone: "201000000000", text: "Blocked template" },
        }, mockRes(), nextSend);
        expect(nextSend).toHaveBeenCalledTimes(1);
        expect(nextSend.mock.calls[0][0]).toBeInstanceOf(ForbiddenError);
        expect(nextSend.mock.calls[0][0]).toMatchObject({ status: 403, code: "AUTH_FORBIDDEN" });
        expect(sendText).not.toHaveBeenCalled();

        // 2. GET /api/whatsapp-templates must return empty templates when whatsapp_send is revoked
        const tplRes = mockRes();
        await templateController.getTemplates({
            user: gmRevoked,
            tenant: { _id: "t1", roleAccess: null },
            query: {},
        }, tplRes);
        expect(tplRes.statusCode).toBe(200);
        expect(tplRes.body.count).toBe(0);
        expect(tplRes.body.templates).toEqual([]);

        // 3. POST /api/whatsapp-templates/log-send must reject with ForbiddenError (AUTH_FORBIDDEN)
        const nextLog = vi.fn();
        await templateController.logTemplateSend({
            user: gmRevoked,
            tenant: { _id: "t1", roleAccess: null },
            body: { memberName: "Member" },
        }, mockRes(), nextLog);
        expect(nextLog).toHaveBeenCalledTimes(1);
        expect(nextLog.mock.calls[0][0]).toBeInstanceOf(ForbiddenError);
        expect(nextLog.mock.calls[0][0]).toMatchObject({ status: 403, code: "AUTH_FORBIDDEN" });
    });
});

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

function createSessionHarness() {
    const sockets = new Map();
    const makeWASocket = vi.fn((opts) => {
        const handlers = {};
        const sock = {
            user: { id: "201001234567:1@s.whatsapp.net" },
            ev: {
                on: (event, fn) => {
                    handlers[event] = fn;
                },
                removeAllListeners: vi.fn(),
            },
            end: vi.fn(),
            logout: vi.fn(async () => {}),
            sendMessage: vi.fn(async () => ({ key: { id: "MID1" } })),
            onWhatsApp: vi.fn(async (jid) => [{ jid, exists: true }]),
            fetchMessageHistory: vi.fn(async () => {}),
            _handlers: handlers,
            _opts: opts,
        };
        sockets.set(makeWASocket.mock.calls.length - 1, sock);
        return sock;
    });

    const manager = require("../../services/whatsapp/sessionManager").createSessionManager({
        loadBaileys: async () => ({
            makeWASocket,
            DisconnectReason: {
                loggedOut: 401,
                badSession: 500,
                forbidden: 403,
                connectionReplaced: 440,
                restartRequired: 515,
            },
            fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1056491763] }),
            makeCacheableSignalKeyStore: (keys) => keys,
            Browsers: { macOS: (name) => ["Mac OS", name, "14.4.1"] },
            logger: { level: "silent", child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {} },
        }),
        useAuthState: async () => ({
            state: { creds: { me: { id: "201001234567:1@s.whatsapp.net" } }, keys: { get: async () => ({}), set: async () => {} } },
            saveCreds: async () => {},
        }),
        persistStatus: async () => {},
        clearAuth: async () => {},
        hasCreds: async () => true,
        sleep: async () => {},
        minGapMs: 0,
        cachedWaVersion: [2, 3000, 1056491763],
    });

    return { manager, makeWASocket, sockets };
}

describe("WhatsApp session history isolation & permission enforcement", () => {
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
        "../../middleware/authMiddleware",
        "../../middleware/tenantStatus",
        "../../middleware/featureGating",
        "../../routes/whatsappTemplateRoutes",
        "../../controllers/whatsappTemplateController",
    ];

    beforeEach(() => {
        for (const spec of cacheTargets) {
            const resolved = require.resolve(spec);
            if (!savedCache.has(resolved)) {
                savedCache.set(resolved, require.cache[resolved] || null);
            }
        }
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

    describe("shouldSyncHistoryMessage per-socket isolation", () => {
        it("isolates allowOnDemandUntil strictly per socket entry across users and tenants", async () => {
            const { manager, makeWASocket } = createSessionHarness();

            await manager.start({ tenantId: "t1", userId: "userA" });
            const sockA = makeWASocket.mock.results[0].value;
            await sockA._handlers["connection.update"]({ connection: "open" });

            await manager.start({ tenantId: "t1", userId: "userB" });
            const sockB = makeWASocket.mock.results[1].value;
            await sockB._handlers["connection.update"]({ connection: "open" });

            await manager.start({ tenantId: "t2", userId: "userC" });
            const sockC = makeWASocket.mock.results[2].value;
            await sockC._handlers["connection.update"]({ connection: "open" });

            const shouldSyncB = sockB._opts.shouldSyncHistoryMessage;
            const shouldSyncC = sockC._opts.shouldSyncHistoryMessage;

            // Before resync: ON_DEMAND (syncType 6) is false on all sockets.
            expect(sockA._opts.shouldSyncHistoryMessage({ syncType: 6 })).toBe(false);
            expect(shouldSyncB({ syncType: 6 })).toBe(false);
            expect(shouldSyncC({ syncType: 6 })).toBe(false);

            // Trigger resyncHistory ONLY for (t1, userA).
            const resyncPromise = manager.resyncHistory({ tenantId: "t1", userId: "userA" });
            await vi.waitFor(() => expect(makeWASocket).toHaveBeenCalledTimes(4));
            const sockAReconnected = makeWASocket.mock.results[3].value;
            await sockAReconnected._handlers["connection.update"]({ connection: "open" });
            await resyncPromise;

            const shouldSyncAReconnected = sockAReconnected._opts.shouldSyncHistoryMessage;

            // User A's socket allows ON_DEMAND during the resync window.
            expect(shouldSyncAReconnected({ syncType: 6 })).toBe(true);
            expect(shouldSyncAReconnected({ syncType: 2 })).toBe(false); // FULL always refused
            expect(shouldSyncAReconnected({ syncType: 0 })).toBe(true);  // INITIAL_BOOTSTRAP
            expect(shouldSyncAReconnected({ syncType: 3 })).toBe(true);  // RECENT

            // Same-tenant User B and cross-tenant User C MUST NOT inherit ON_DEMAND!
            expect(shouldSyncB({ syncType: 6 })).toBe(false);
            expect(shouldSyncC({ syncType: 6 })).toBe(false);
        });
    });

    describe("WhatsApp session & template send permission enforcement", () => {
        let sendText;
        let sendImage;
        let getSessionStatus;
        let startSession;
        let logoutSession;
        let controller;
        let ForbiddenError;

        beforeEach(() => {
            vi.resetModules();

            sendText = vi.fn().mockResolvedValue({ status: "sent", messageId: "m1" });
            sendImage = vi.fn().mockResolvedValue({ status: "sent", messageId: "img1" });
            getSessionStatus = vi.fn().mockResolvedValue({ status: "connected", phone: "201001111111" });
            startSession = vi.fn().mockResolvedValue({ status: "qr", qr: "QR1" });
            logoutSession = vi.fn().mockResolvedValue({ status: "disconnected", phone: null, qr: null });

            ({ ForbiddenError } = require("../../utils/errors"));

            stubModule(require.resolve("../../services/whatsapp/sessionManager"), {
                WhatsAppSessionError: class WhatsAppSessionError extends Error {
                    constructor(code, message) {
                        super(message);
                        this.code = code;
                    }
                },
                getSessionStatus,
                startSession,
                logoutSession,
                sendText,
                sendImage,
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
                findOne: vi.fn(() => ({
                    select: vi.fn().mockResolvedValue({ _id: "sales1", name: "Alex Sales", role: "Sales" }),
                })),
                find: vi.fn(),
            });
            stubModule(require.resolve("../../models/WhatsAppSession"), {
                find: vi.fn(),
            });
            stubModule(require.resolve("../../models/WhatsAppTemplate"), {
                findById: vi.fn(() => ({ select: vi.fn().mockResolvedValue(null) })),
            });
            stubModule(require.resolve("../../utils/memberLookup"), {
                findMemberByIdentifier: vi.fn().mockResolvedValue(null),
            });
            stubModule(require.resolve("../../utils/fileMagic"), {
                detectMimeFromBuffer: vi.fn(() => "image/png"),
                IMAGE_ONLY: new Set(["image/png", "image/jpeg", "image/webp"]),
            });

            delete require.cache[require.resolve("../../controllers/whatsappSessionController")];
            controller = require("../../controllers/whatsappSessionController");
        });

        it("preserves Sales Manager self-send and sendAsUserId", async () => {
            const managerUser = { id: "mgr1", tenantId: "t1", role: "Sales Manager" };

            // Self-send
            {
                const res = mockRes();
                const next = vi.fn();
                await controller.sendMessage({
                    user: managerUser,
                    tenant: { _id: "t1" },
                    body: { phone: "201000000000", text: "Self msg" },
                }, res, next);
                expect(next).not.toHaveBeenCalled();
                expect(res.statusCode).toBe(200);
                expect(sendText).toHaveBeenCalledWith(expect.objectContaining({ userId: "mgr1" }));
            }

            // Send-as Sales rep
            {
                const res = mockRes();
                const next = vi.fn();
                await controller.sendMessage({
                    user: managerUser,
                    tenant: { _id: "t1" },
                    body: { phone: "201000000000", text: "Rep msg", sendAsUserId: "sales1" },
                }, res, next);
                expect(next).not.toHaveBeenCalled();
                expect(res.statusCode).toBe(200);
                expect(sendText).toHaveBeenCalledWith(expect.objectContaining({ userId: "sales1" }));
            }
        });

        it("keeps MemberQrButton sendImageMessage and /session* working for Receptionist even when Tenant.roleAccess is saved without 'whatsapp'", async () => {
            const reqBase = {
                user: { id: "rec1", tenantId: "t1", role: "Receptionist" },
                tenant: { _id: "t1", roleAccess: { Receptionist: ["members", "checkin"] } },
            };

            // sendImageMessage (MemberQrButton)
            {
                const res = mockRes();
                const next = vi.fn();
                await controller.sendImageMessage({
                    ...reqBase,
                    file: { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
                    body: { phone: "201000000000", caption: "QR", kind: "qr_checkin", code: "1001" },
                }, res, next);
                expect(next).not.toHaveBeenCalled();
                expect(res.statusCode).toBe(200);
                expect(sendImage).toHaveBeenCalledWith(expect.objectContaining({ userId: "rec1" }));
            }

            // /session, /session/start, /session/logout
            for (const fn of [controller.getSession, controller.start, controller.logout]) {
                const res = mockRes();
                const next = vi.fn();
                await fn({ ...reqBase }, res, next);
                expect(next).not.toHaveBeenCalled();
                expect(res.statusCode).toBe(200);
            }
        });

        it("returns 403 AUTH_FORBIDDEN on template send, sendImageMessage, and /session* when 'whatsapp' is explicitly removed via User.accessOverrides.remove", async () => {
            for (const role of ["Sales", "General Manager", "Sales Manager", "Receptionist"]) {
                const reqBase = {
                    user: {
                        id: `u-${role}`,
                        tenantId: "t1",
                        role,
                        accessOverrides: { remove: ["whatsapp"] },
                    },
                    tenant: { _id: "t1" },
                };

                // sendMessage
                {
                    const next = vi.fn();
                    await controller.sendMessage({
                        ...reqBase,
                        body: { phone: "201000000000", text: "Blocked" },
                    }, mockRes(), next);
                    expect(next).toHaveBeenCalledTimes(1);
                    expect(next.mock.calls[0][0]).toBeInstanceOf(ForbiddenError);
                    expect(next.mock.calls[0][0]).toMatchObject({ status: 403, code: "AUTH_FORBIDDEN" });
                }

                // sendImageMessage
                {
                    const next = vi.fn();
                    await controller.sendImageMessage({
                        ...reqBase,
                        file: { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
                        body: { phone: "201000000000" },
                    }, mockRes(), next);
                    expect(next).toHaveBeenCalledTimes(1);
                    expect(next.mock.calls[0][0]).toMatchObject({ status: 403, code: "AUTH_FORBIDDEN" });
                }

                // /session*
                for (const fn of [controller.getSession, controller.start, controller.logout]) {
                    const next = vi.fn();
                    await fn({ ...reqBase }, mockRes(), next);
                    expect(next).toHaveBeenCalledTimes(1);
                    expect(next.mock.calls[0][0]).toMatchObject({ status: 403, code: "AUTH_FORBIDDEN" });
                }
            }

            expect(sendText).not.toHaveBeenCalled();
            expect(sendImage).not.toHaveBeenCalled();
            expect(getSessionStatus).not.toHaveBeenCalled();
            expect(startSession).not.toHaveBeenCalled();
            expect(logoutSession).not.toHaveBeenCalled();
        });

        it("returns 403 AUTH_FORBIDDEN on template send and /session* when Tenant.roleAccess denies 'whatsapp' for a whatsapp-default role (Sales, General Manager)", async () => {
            for (const role of ["Sales", "General Manager"]) {
                const reqBase = {
                    user: { id: `u-${role}`, tenantId: "t1", role },
                    tenant: { _id: "t1", roleAccess: { [role]: ["sales", "members"] } },
                };

                const nextSend = vi.fn();
                await controller.sendMessage({
                    ...reqBase,
                    body: { phone: "201000000000", text: "Blocked by checklist" },
                }, mockRes(), nextSend);
                expect(nextSend.mock.calls[0][0]).toMatchObject({ status: 403, code: "AUTH_FORBIDDEN" });

                for (const fn of [controller.getSession, controller.start, controller.logout]) {
                    const nextSess = vi.fn();
                    await fn({ ...reqBase }, mockRes(), nextSess);
                    expect(nextSess.mock.calls[0][0]).toMatchObject({ status: 403, code: "AUTH_FORBIDDEN" });
                }
            }

            expect(sendText).not.toHaveBeenCalled();
            expect(getSessionStatus).not.toHaveBeenCalled();
        });
    });

    describe("GET /api/whatsapp-templates per-user route cache isolation", () => {
        it("uses scope: 'user' so two users of the same role with different whatsapp_send permissions never share cached responses", async () => {
            vi.resetModules();

            const cacheService = require("../../services/cacheService");
            cacheService.clear();

            const usersById = {
                gmRevoked: {
                    id: "gmRevoked",
                    tenantId: "t1",
                    role: "General Manager",
                    featureAccess: { grants: [], revokes: ["whatsapp_send"] },
                },
                gmAllowed: {
                    id: "gmAllowed",
                    tenantId: "t1",
                    role: "General Manager",
                    featureAccess: { grants: [], revokes: [] },
                },
                recNoGrant: {
                    id: "recNoGrant",
                    tenantId: "t1",
                    role: "Receptionist",
                    featureAccess: { grants: [], revokes: [] },
                    accessOverrides: { add: ["whatsapp"], remove: [] },
                },
                recGranted: {
                    id: "recGranted",
                    tenantId: "t1",
                    role: "Receptionist",
                    featureAccess: { grants: ["whatsapp_send"], revokes: [] },
                    accessOverrides: { add: ["whatsapp"], remove: [] },
                },
            };

            stubModule(require.resolve("../../middleware/authMiddleware"), {
                protect: (req, _res, next) => {
                    const key = req.header("x-test-user");
                    req.user = usersById[key];
                    req.tenant = { _id: "t1", roleAccess: null };
                    req.plan = { key: "platinum", features: ["whatsapp"] };
                    next();
                },
                authorizeRoles: () => (_req, _res, next) => next(),
            });
            stubModule(require.resolve("../../middleware/tenantStatus"), {
                enforceSubscriptionStatus: (_req, _res, next) => next(),
            });
            stubModule(require.resolve("../../middleware/featureGating"), {
                requireFeature: () => (_req, _res, next) => next(),
            });
            stubModule(require.resolve("../../models/WhatsAppTemplate"), {
                exists: vi.fn().mockResolvedValue({ _id: "tpl1" }),
                countDocuments: vi.fn().mockResolvedValue(1),
                aggregate: vi.fn().mockResolvedValue([{ _id: "tpl1", name: "Our packages", type: "packages" }]),
            });

            delete require.cache[require.resolve("../../controllers/whatsappTemplateController")];
            delete require.cache[require.resolve("../../routes/whatsappTemplateRoutes")];
            const templateRoutes = require("../../routes/whatsappTemplateRoutes");

            const app = express();
            app.use("/api/whatsapp-templates", templateRoutes);

            const server = await new Promise((resolve) => {
                const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
            });

            try {
                const { port } = server.address();
                const fetchFor = async (userKey) => {
                    const res = await fetch(`http://127.0.0.1:${port}/api/whatsapp-templates`, {
                        headers: { "x-test-user": userKey },
                    });
                    return {
                        status: res.status,
                        xCache: res.headers.get("x-cache"),
                        body: await res.json(),
                    };
                };

                // 1. User 1 (General Manager with whatsapp_send revoked) -> MISS, cached under User 1 only.
                const gm1First = await fetchFor("gmRevoked");
                expect(gm1First.status).toBe(200);
                expect(gm1First.xCache).toBe("MISS");

                // Repeat for User 1 -> HIT
                const gm1Second = await fetchFor("gmRevoked");
                expect(gm1Second.xCache).toBe("HIT");

                // 2. User 2 (General Manager WITHOUT revoke) -> MUST be MISS (never served User 1's cached response!).
                const gm2First = await fetchFor("gmAllowed");
                expect(gm2First.status).toBe(200);
                expect(gm2First.xCache).toBe("MISS");
                if ("canSend" in gm1First.body || "canSend" in gm2First.body) {
                    expect(gm1First.body.canSend).toBe(false);
                    expect(gm2First.body.canSend).toBe(true);
                }

                // 3. Same check for two Receptionists (one without whatsapp_send grant, one with grant).
                const rec1 = await fetchFor("recNoGrant");
                expect(rec1.status).toBe(200);
                expect(rec1.xCache).toBe("MISS");

                const rec2 = await fetchFor("recGranted");
                expect(rec2.status).toBe(200);
                expect(rec2.xCache).toBe("MISS");
                if ("canSend" in rec1.body || "canSend" in rec2.body) {
                    expect(rec1.body.canSend).toBe(false);
                    expect(rec2.body.canSend).toBe(true);
                }
            } finally {
                cacheService.clear();
                await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
            }
        });
    });
});

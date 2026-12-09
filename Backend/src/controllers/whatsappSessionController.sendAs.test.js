import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);

function mockRes() {
    const res = {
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
    return res;
}

function stubModule(resolvedPath, exports) {
    require.cache[resolvedPath] = {
        id: resolvedPath,
        filename: resolvedPath,
        loaded: true,
        exports,
    };
}

describe("WhatsApp send-as sales rep", () => {
    let sendText;
    let sendImage;
    let getSessionStatus;
    let startSession;
    let logoutSession;
    let assertMonthlyAllowance;
    let assertDailySessionAllowance;
    let incrementCachedAllowance;
    let writeAudit;
    let User;
    let WhatsAppSession;
    let WhatsAppTemplate;
    let getSession;
    let start;
    let logout;
    let sendMessage;
    let sendImageMessage;
    let listSendAsUsers;
    let resolveSendSession;
    let ForbiddenError;
    let AppError;

    beforeEach(() => {
        vi.resetModules();

        sendText = vi.fn().mockResolvedValue({});
        sendImage = vi.fn().mockResolvedValue({ messageId: "IMG1" });
        getSessionStatus = vi.fn().mockResolvedValue({ status: "connected", phone: "201001234567", qr: null });
        startSession = vi.fn().mockResolvedValue({ status: "qr", phone: null, qr: "qr-data" });
        logoutSession = vi.fn().mockResolvedValue({ status: "disconnected", phone: null, qr: null });
        assertMonthlyAllowance = vi.fn().mockResolvedValue(undefined);
        assertDailySessionAllowance = vi.fn().mockResolvedValue(undefined);
        incrementCachedAllowance = vi.fn();
        writeAudit = vi.fn().mockResolvedValue(undefined);

        User = {
            findOne: vi.fn(),
            find: vi.fn(),
        };
        WhatsAppSession = {
            find: vi.fn(),
        };
        WhatsAppTemplate = {
            findById: vi.fn(() => ({
                select: vi.fn().mockResolvedValue(null),
            })),
        };

        ({ ForbiddenError, AppError } = require("../utils/errors"));

        stubModule(require.resolve("../services/whatsapp/sessionManager"), {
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

        stubModule(require.resolve("../utils/whatsappTracking"), {
            assertMonthlyAllowance,
            assertDailySessionAllowance,
            getDailySessionStatus: vi.fn().mockResolvedValue(null),
            incrementCachedAllowance,
        });

        stubModule(require.resolve("../utils/audit"), { writeAudit });
        stubModule(require.resolve("../utils/cacheInvalidator"), {
            invalidateTenantCache: vi.fn(),
        });
        stubModule(require.resolve("../models/User"), User);
        stubModule(require.resolve("../models/WhatsAppSession"), WhatsAppSession);
        stubModule(require.resolve("../models/WhatsAppTemplate"), WhatsAppTemplate);
        stubModule(require.resolve("../utils/memberLookup"), {
            findMemberByIdentifier: vi.fn(),
        });
        stubModule(require.resolve("../utils/fileMagic"), {
            detectMimeFromBuffer: vi.fn().mockReturnValue("image/png"),
            IMAGE_ONLY: new Set(["image/png", "image/jpeg", "image/webp"]),
        });
        // Use real accessControl so roleAreaDecision + grants/revokes work faithfully.
        delete require.cache[require.resolve("../utils/accessControl")];
        delete require.cache[require.resolve("../middleware/accessMiddleware")];

        const controllerPath = require.resolve("./whatsappSessionController");
        delete require.cache[controllerPath];
        ({
            getSession,
            start,
            logout,
            sendMessage,
            sendImageMessage,
            listSendAsUsers,
            resolveSendSession,
        } = require("./whatsappSessionController"));
    });

    it("resolveSendSession returns caller when sendAsUserId is omitted", async () => {
        const req = {
            user: { id: "manager1", tenantId: "tenant1", role: "Sales Manager" },
            body: {},
        };
        const result = await resolveSendSession(req);
        expect(result).toEqual({ sessionUserId: "manager1", sendAsUser: null });
        expect(User.findOne).not.toHaveBeenCalled();
    });

    it("resolveSendSession rejects non–Sales Manager send-as", async () => {
        const req = {
            user: { id: "sales1", tenantId: "tenant1", role: "Sales" },
            body: { sendAsUserId: "sales2" },
        };
        await expect(resolveSendSession(req)).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("resolveSendSession rejects missing or non-Sales targets", async () => {
        User.findOne.mockReturnValue({
            select: vi.fn().mockResolvedValue(null),
        });
        const req = {
            user: { id: "manager1", tenantId: "tenant1", role: "Sales Manager" },
            body: { sendAsUserId: "deadbeefdeadbeefdeadbeef" },
        };
        await expect(resolveSendSession(req)).rejects.toBeInstanceOf(AppError);
    });

    it("sendMessage uses the sales rep session when sendAsUserId is valid", async () => {
        const salesId = "aaaaaaaaaaaaaaaaaaaaaaaa";
        User.findOne.mockReturnValue({
            select: vi.fn().mockResolvedValue({ _id: salesId, name: "Alex Sales", role: "Sales" }),
        });

        const req = {
            user: {
                id: "manager1",
                tenantId: "tenant1",
                role: "Sales Manager",
            },
            tenant: { _id: "tenant1", settings: { locale: { timezone: "Africa/Cairo" } } },
            body: {
                phone: "201000000000",
                text: "Hello",
                memberId: null,
                memberName: "Member",
                sendAsUserId: salesId,
            },
        };
        const res = mockRes();
        const next = vi.fn();

        await sendMessage(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(assertDailySessionAllowance).toHaveBeenCalledWith(req, salesId);
        expect(sendText).toHaveBeenCalledWith({
            tenantId: "tenant1",
            userId: salesId,
            phone: "201000000000",
            text: "Hello",
        });
        expect(incrementCachedAllowance).toHaveBeenCalledWith("tenant1", salesId);
        expect(writeAudit).toHaveBeenCalledWith(expect.objectContaining({
            actor: "manager1",
            meta: expect.objectContaining({
                sentAsUserId: salesId,
                sentAsName: "Alex Sales",
            }),
        }));
        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({ message: "Sent" });
    });

    it("sendMessage without sendAsUserId keeps the caller session", async () => {
        const req = {
            user: {
                id: "manager1",
                tenantId: "tenant1",
                role: "Sales Manager",
            },
            tenant: { _id: "tenant1" },
            body: {
                phone: "201000000000",
                text: "Hello",
            },
        };
        const res = mockRes();
        const next = vi.fn();

        await sendMessage(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(assertDailySessionAllowance).toHaveBeenCalledWith(req, "manager1");
        expect(sendText).toHaveBeenCalledWith({
            tenantId: "tenant1",
            userId: "manager1",
            phone: "201000000000",
            text: "Hello",
        });
        const auditArg = writeAudit.mock.calls[0][0];
        expect(auditArg.actor).toBe("manager1");
        expect(auditArg.meta.sentAsUserId).toBeUndefined();
    });

    it("listSendAsUsers returns Sales users with WhatsApp session status", async () => {
        const salesId = "bbbbbbbbbbbbbbbbbbbbbbbb";
        User.find.mockReturnValue({
            select: vi.fn().mockReturnValue({
                sort: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue([{ _id: salesId, name: "Sam" }]),
                }),
            }),
        });
        WhatsAppSession.find.mockReturnValue({
            select: vi.fn().mockReturnValue({
                lean: vi.fn().mockResolvedValue([{
                    userId: salesId,
                    status: "connected",
                    phone: "201111111111",
                }]),
            }),
        });

        const req = { user: { id: "manager1", role: "Sales Manager", tenantId: "tenant1" } };
        const res = mockRes();
        const next = vi.fn();

        await listSendAsUsers(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(res.body).toEqual({
            users: [{
                id: salesId,
                name: "Sam",
                phone: "201111111111",
                whatsappStatus: "connected",
            }],
        });
    });

    it("listSendAsUsers forbids non–Sales Manager", async () => {
        const req = { user: { id: "sales1", role: "Sales", tenantId: "tenant1" } };
        const res = mockRes();
        const next = vi.fn();

        await listSendAsUsers(req, res, next);

        expect(next).toHaveBeenCalled();
        expect(next.mock.calls[0][0]).toBeInstanceOf(ForbiddenError);
    });

    it("sendMessage blocks Sales Manager when whatsapp area is removed via accessOverrides or Tenant.roleAccess", async () => {
        const res = mockRes();
        const next1 = vi.fn();
        await sendMessage({
            user: {
                id: "manager1",
                tenantId: "tenant1",
                role: "Sales Manager",
                accessOverrides: { add: [], remove: ["whatsapp"] },
            },
            tenant: { _id: "tenant1" },
            body: { phone: "201000000000", text: "Hello" },
        }, res, next1);
        expect(next1.mock.calls[0][0]).toBeInstanceOf(ForbiddenError);
        expect(next1.mock.calls[0][0].code).toBe("AUTH_FORBIDDEN");
        expect(sendText).not.toHaveBeenCalled();

        const next2 = vi.fn();
        await sendMessage({
            user: {
                id: "manager1",
                tenantId: "tenant1",
                role: "Sales Manager",
            },
            tenant: { _id: "tenant1", roleAccess: { "Sales Manager": ["sales", "members"] } },
            body: { phone: "201000000000", text: "Hello" },
        }, res, next2);
        expect(next2.mock.calls[0][0]).toBeInstanceOf(ForbiddenError);
        expect(next2.mock.calls[0][0].code).toBe("AUTH_FORBIDDEN");
        expect(sendText).not.toHaveBeenCalled();
    });

    it("sendImageMessage preserves MemberQrButton for Receptionist/Coach with customized roleAccess, while enforcing explicit whatsapp denial", async () => {
        for (const role of ["Receptionist", "Coach", "Head Coach", "Accountant", "Sales Manager"]) {
            const req = {
                user: { id: `u_${role}`, tenantId: "tenant1", role },
                tenant: { _id: "tenant1", roleAccess: { Receptionist: ["members", "checkin"], Coach: ["coaching"] } },
                file: { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
                body: { phone: "201000000000", caption: "QR" },
            };
            const res = mockRes();
            const next = vi.fn();
            await sendImageMessage(req, res, next);
            expect(next, role).not.toHaveBeenCalled();
            expect(res.statusCode, role).toBe(200);
        }

        // Explicit removal blocks sendImageMessage with AUTH_FORBIDDEN
        const deniedRes = mockRes();
        const deniedNext = vi.fn();
        await sendImageMessage({
            user: {
                id: "rec1",
                tenantId: "tenant1",
                role: "Receptionist",
                accessOverrides: { add: [], remove: ["whatsapp"] },
            },
            tenant: { _id: "tenant1" },
            file: { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
            body: { phone: "201000000000", caption: "QR" },
        }, deniedRes, deniedNext);
        expect(deniedNext.mock.calls[0][0]).toBeInstanceOf(ForbiddenError);
        expect(deniedNext.mock.calls[0][0].code).toBe("AUTH_FORBIDDEN");
    });

    it("session endpoints enforce explicit whatsapp area denial and preserve Receptionist access", async () => {
        for (const handler of [getSession, start, logout]) {
            const nextDenied = vi.fn();
            await handler({
                user: {
                    id: "sales1",
                    tenantId: "tenant1",
                    role: "Sales",
                    accessOverrides: { add: [], remove: ["whatsapp"] },
                },
                tenant: { _id: "tenant1" },
            }, mockRes(), nextDenied);
            expect(nextDenied.mock.calls[0][0]).toBeInstanceOf(ForbiddenError);
            expect(nextDenied.mock.calls[0][0].code).toBe("AUTH_FORBIDDEN");

            const nextAllowed = vi.fn();
            const resAllowed = mockRes();
            await handler({
                user: { id: "rec1", tenantId: "tenant1", role: "Receptionist" },
                tenant: { _id: "tenant1", roleAccess: { Receptionist: ["members", "checkin"] } },
            }, resAllowed, nextAllowed);
            expect(nextAllowed).not.toHaveBeenCalled();
            expect(resAllowed.statusCode).toBe(200);
        }
    });
});

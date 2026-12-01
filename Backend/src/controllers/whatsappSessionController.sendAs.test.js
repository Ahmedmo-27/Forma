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
    let assertMonthlyAllowance;
    let assertDailySessionAllowance;
    let incrementCachedAllowance;
    let writeAudit;
    let User;
    let WhatsAppSession;
    let WhatsAppTemplate;
    let sendMessage;
    let listSendAsUsers;
    let resolveSendSession;
    let ForbiddenError;
    let AppError;

    beforeEach(() => {
        vi.resetModules();

        sendText = vi.fn().mockResolvedValue({});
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
            getSessionStatus: vi.fn(),
            startSession: vi.fn(),
            logoutSession: vi.fn(),
            sendText,
            sendImage: vi.fn(),
        });

        stubModule(require.resolve("../utils/whatsappTracking"), {
            assertMonthlyAllowance,
            assertDailySessionAllowance,
            getDailySessionStatus: vi.fn(),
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
            detectMimeFromBuffer: vi.fn(),
            IMAGE_ONLY: new Set(["image/png", "image/jpeg", "image/webp"]),
        });
        stubModule(require.resolve("../utils/accessControl"), {
            hasAccess: () => true,
            hasExplicitGrant: () => false,
        });

        const controllerPath = require.resolve("./whatsappSessionController");
        delete require.cache[controllerPath];
        ({
            sendMessage,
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
});

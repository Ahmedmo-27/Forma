import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { createSessionManager } = require("../../services/whatsapp/sessionManager");
const { extractInboundMessage } = require("../../services/whatsapp/inboundMessage");

const msg = (overrides = {}) => ({
    key: { remoteJid: "201001234567@s.whatsapp.net", fromMe: false, id: "ABC" },
    message: { conversation: "Hello" },
    messageTimestamp: 1700000000,
    pushName: "Sara",
    ...overrides,
});

describe("extractInboundMessage", () => {
    it("reads a plain text message", () => {
        expect(extractInboundMessage(msg())).toMatchObject({
            contactPhone: "201001234567",
            contactExternalId: "201001234567",
            fromMe: false,
            text: "Hello",
            messageId: "ABC",
            timestamp: 1700000000 * 1000,
            pushName: "Sara",
        });
    });

    it("reads extended text, captions, and unwraps ephemeral and view-once content", () => {
        expect(extractInboundMessage(msg({ message: { extendedTextMessage: { text: "Link" } } })).text).toBe("Link");
        const image = extractInboundMessage(msg({ message: { imageMessage: { caption: "Look", mimetype: "image/jpeg" } } }));
        expect(image.text).toBe("Look");
        expect(image.attachments).toEqual([{ type: "image", mimeType: "image/jpeg", thumbnail: null }]);
        expect(extractInboundMessage(msg({
            message: { ephemeralMessage: { message: { conversation: "Disappearing" } } },
        })).text).toBe("Disappearing");
        expect(extractInboundMessage(msg({
            message: { viewOnceMessageV2: { message: { imageMessage: { mimetype: "image/png" } } } },
        })).attachments[0].type).toBe("image");
        expect(extractInboundMessage(msg({
            message: { audioStickerMessage: { message: { stickerMessage: { mimetype: "image/webp" } } } },
        })).attachments[0].type).toBe("sticker");
        const voice = extractInboundMessage(msg({
            message: { audioMessage: { ptt: true, mimetype: "audio/ogg; codecs=opus" } },
        }));
        expect(voice.attachments).toEqual([{ type: "voice", mimeType: "audio/ogg; codecs=opus" }]);
        const audio = extractInboundMessage(msg({
            message: { audioMessage: { ptt: false, mimetype: "audio/mpeg" } },
        }));
        expect(audio.attachments[0].type).toBe("audio");
    });

    it("ignores groups, status, channels, reactions, protocol updates, and empty content", () => {
        for (const remoteJid of ["1203@g.us", "status@broadcast", "123@newsletter"]) {
            expect(extractInboundMessage(msg({ key: { remoteJid, id: "x" } }))).toBeNull();
        }
        expect(extractInboundMessage(msg({ message: { reactionMessage: { text: "x" } } }))).toBeNull();
        expect(extractInboundMessage(msg({ message: { protocolMessage: { type: 0 } } }))).toBeNull();
        expect(extractInboundMessage(msg({ message: {} }))).toBeNull();
        expect(extractInboundMessage(msg({ message: null }))).toBeNull();
        expect(extractInboundMessage(null)).toBeNull();
    });

    it("keeps the raw JID for a LID contact, and prefers the phone when Baileys exposes it", () => {
        const lid = extractInboundMessage(msg({ key: { remoteJid: "98765@lid", id: "L1" } }));
        expect(lid.contactPhone).toBeNull();
        expect(lid.contactExternalId).toBe("98765@lid");

        // Long numeric LID local-parts must not be mistaken for E.164 phones.
        const longLid = extractInboundMessage(msg({
            key: { remoteJid: "213756462260396@lid", id: "L1b" },
        }));
        expect(longLid.contactPhone).toBeNull();
        expect(longLid.contactExternalId).toBe("213756462260396@lid");

        const withPhone = extractInboundMessage(msg({
            key: { remoteJid: "98765@lid", remoteJidAlt: "201001234567@s.whatsapp.net", id: "L2" },
        }));
        expect(withPhone.contactExternalId).toBe("201001234567");
    });

    it("marks our own sends as fromMe", () => {
        const own = extractInboundMessage(msg({ key: { remoteJid: "201001234567@s.whatsapp.net", fromMe: true, id: "O1" } }));
        expect(own.fromMe).toBe(true);
        expect(own.pushName).toBeNull();
    });
});

function harness(extra = {}) {
    const handlers = {};
    const sock = {
        user: { id: "201001234567:17@s.whatsapp.net" },
        ev: { on: (event, fn) => { handlers[event] = fn; } },
        logout: vi.fn(async () => {}),
        end: vi.fn(),
        sendMessage: vi.fn(async () => ({ key: { id: "WAID1" } })),
        onWhatsApp: vi.fn(async (jid) => [{ jid, exists: true }]),
    };
    let stored = false;
    const { downloadMediaMessage, BufferJSON, loadBaileys: customLoad, ...rest } = extra;
    const manager = createSessionManager({
        loadBaileys: customLoad || (async () => ({
            makeWASocket: () => sock,
            DisconnectReason: { loggedOut: 401, badSession: 500, forbidden: 403, connectionReplaced: 440, restartRequired: 515 },
            fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1056491763] }),
            makeCacheableSignalKeyStore: (keys) => keys,
            Browsers: { macOS: (name) => ["Mac OS", name, "14.4.1"] },
            downloadMediaMessage,
            BufferJSON,
            logger: { level: "silent", child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {} },
        })),
        useAuthState: async () => ({
            state: { creds: {}, keys: { get: async () => ({}), set: async () => {} } },
            saveCreds: async () => { stored = true; },
        }),
        persistStatus: async () => {},
        clearAuth: async () => { stored = false; },
        hasCreds: async () => stored,
        sleep: async () => {},
        minGapMs: 0,
        replyGapMs: 0,
        ...rest,
    });
    return { manager, sock, handlers };
}

describe("session manager inbox hooks", () => {
    it("forwards live (notify) messages with the owning gym and user", async () => {
        const onInbound = vi.fn(async () => {});
        const { manager, handlers } = harness({ onInbound });
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        await handlers["messages.upsert"]({ type: "notify", messages: [msg()] });

        expect(onInbound).toHaveBeenCalledTimes(1);
        expect(onInbound).toHaveBeenCalledWith(expect.objectContaining({
            tenantId: "t1",
            userId: "u1",
            phone: "201001234567",
            message: expect.objectContaining({ text: "Hello", contactExternalId: "201001234567" }),
        }));
    });

    it("stores a waMedia ref for voice notes without downloading or uploading to cloud storage", async () => {
        const onInbound = vi.fn(async () => {});
        const downloadMediaMessage = vi.fn(async () => {
            throw new Error("should not download on ingest");
        });
        const BufferJSON = {
            replacer(_k, value) {
                if (Buffer.isBuffer(value) || value instanceof Uint8Array || value?.type === "Buffer") {
                    return { type: "Buffer", data: Buffer.from(value?.data || value).toString("base64") };
                }
                return value;
            },
            reviver(_k, value) {
                if (value?.type === "Buffer" && typeof value.data === "string") {
                    return Buffer.from(value.data, "base64");
                }
                return value;
            },
        };

        const { manager, handlers } = harness({ onInbound, downloadMediaMessage, BufferJSON });
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        await handlers["messages.upsert"]({
            type: "notify",
            messages: [msg({
                message: {
                    audioMessage: {
                        ptt: true,
                        mimetype: "audio/ogg; codecs=opus",
                        mediaKey: Buffer.from("0123456789abcdef0123456789abcdef"),
                        directPath: "/v/t62/voice",
                        url: "https://mmg.whatsapp.net/v/t62/voice",
                    },
                },
            })],
        });

        expect(downloadMediaMessage).not.toHaveBeenCalled();
        expect(onInbound).toHaveBeenCalledWith(expect.objectContaining({
            message: expect.objectContaining({
                attachments: [expect.objectContaining({
                    type: "voice",
                    mimeType: "audio/ogg; codecs=opus",
                    waMedia: expect.stringContaining("audioMessage"),
                })],
            }),
        }));
    });

    it("ignores plain text append echoes but merges own-send media for waMedia keys", async () => {
        const onInbound = vi.fn(async () => {});
        const BufferJSON = {
            replacer(_k, value) {
                if (Buffer.isBuffer(value) || value instanceof Uint8Array || value?.type === "Buffer") {
                    return { type: "Buffer", data: Buffer.from(value?.data || value).toString("base64") };
                }
                return value;
            },
            reviver(_k, value) {
                if (value?.type === "Buffer" && typeof value.data === "string") {
                    return Buffer.from(value.data, "base64");
                }
                return value;
            },
        };
        const { manager, handlers } = harness({ onInbound, BufferJSON });
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        await handlers["messages.upsert"]({ type: "append", messages: [msg()] });
        expect(onInbound).not.toHaveBeenCalled();

        await handlers["messages.upsert"]({
            type: "append",
            messages: [msg({
                key: { remoteJid: "201001234567@s.whatsapp.net", fromMe: true, id: "OUTIMG" },
                message: {
                    imageMessage: {
                        mimetype: "image/jpeg",
                        mediaKey: Buffer.from("0123456789abcdef0123456789abcdef"),
                        directPath: "/v/t62/img",
                        url: "https://mmg.whatsapp.net/v/t62/img",
                    },
                },
            })],
        });
        expect(onInbound).toHaveBeenCalledWith(expect.objectContaining({
            history: true,
            message: expect.objectContaining({
                fromMe: true,
                attachments: [expect.objectContaining({
                    type: "image",
                    waMedia: expect.stringContaining("imageMessage"),
                })],
            }),
        }));

        onInbound.mockClear();
        await handlers["messages.upsert"]({ type: "notify", messages: [msg({ message: { reactionMessage: {} } })] });
        expect(onInbound).not.toHaveBeenCalled();
    });

    it("keeps working when the inbox hook throws", async () => {
        const onInbound = vi.fn(async () => { throw new Error("db down"); });
        const { manager, handlers } = harness({ onInbound });
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        await expect(handlers["messages.upsert"]({
            type: "notify",
            messages: [msg(), msg({ key: { remoteJid: "201001234568@s.whatsapp.net", id: "B" } })],
        })).resolves.toBeUndefined();
        expect(onInbound).toHaveBeenCalledTimes(2);
    });

    it("reports connect and disconnect so the channel row follows the session", async () => {
        const onSessionChange = vi.fn(async () => {});
        const { manager, handlers } = harness({ onSessionChange });
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });
        await vi.waitFor(() => expect(onSessionChange).toHaveBeenCalledWith(expect.objectContaining({
            tenantId: "t1", userId: "u1", status: "connected", phone: "201001234567",
        })));

        await manager.logout({ tenantId: "t1", userId: "u1" });
        await vi.waitFor(() => expect(onSessionChange).toHaveBeenCalledWith(expect.objectContaining({ status: "disconnected" })));
    });

    it("sends inbox replies without onWhatsApp (avoids USync false negatives)", async () => {
        const { manager, sock, handlers } = harness();
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        const phoneReply = await manager.sendReply({ tenantId: "t1", userId: "u1", to: "201001234567", text: "Welcome" });
        expect(sock.onWhatsApp).not.toHaveBeenCalled();
        expect(sock.sendMessage).toHaveBeenCalledWith("201001234567@s.whatsapp.net", { text: "Welcome" });
        expect(phoneReply).toEqual({ status: "sent", messageId: "WAID1" });

        await manager.sendReply({ tenantId: "t1", userId: "u1", to: "98765@lid", text: "Hi" });
        expect(sock.sendMessage).toHaveBeenLastCalledWith("98765@lid", { text: "Hi" });
        expect(sock.onWhatsApp).not.toHaveBeenCalled();
    });

    it("addresses long bare digit ids as LID jids instead of fake PN numbers", async () => {
        const { manager, sock, handlers } = harness();
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        await manager.sendReply({
            tenantId: "t1",
            userId: "u1",
            to: "213756462260396",
            text: "ghost-fix",
        });
        expect(sock.onWhatsApp).not.toHaveBeenCalled();
        expect(sock.sendMessage).toHaveBeenCalledWith("213756462260396@lid", { text: "ghost-fix" });
    });

    it("rejects a reply when WhatsApp is not linked", async () => {
        const { manager } = harness();
        await expect(manager.sendReply({ tenantId: "t1", userId: "u1", to: "201001234567", text: "x" }))
            .rejects.toMatchObject({ code: "WHATSAPP_NOT_CONNECTED" });
    });

    it("maps messages.update ACK codes to inbox status hooks", async () => {
        const onMessageStatus = vi.fn(async () => {});
        const InboxChannel = require("../../models/InboxChannel");
        const lean = vi.fn().mockResolvedValue({ _id: "ch1" });
        const select = vi.fn().mockReturnValue({ lean });
        const findOne = vi.spyOn(InboxChannel, "findOne").mockReturnValue({ select });

        const { manager, handlers } = harness({ onMessageStatus });
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        await handlers["messages.update"]([
            { key: { id: "OUT1", fromMe: true, remoteJid: "201001234567@s.whatsapp.net" }, update: { status: 3 } },
            { key: { id: "OUT1", fromMe: true, remoteJid: "201001234567@s.whatsapp.net" }, update: { status: 4 } },
            { key: { id: "IN1", fromMe: false, remoteJid: "201001234567@s.whatsapp.net" }, update: { status: 4 } },
        ]);

        expect(onMessageStatus).toHaveBeenCalledTimes(2);
        expect(onMessageStatus).toHaveBeenNthCalledWith(1, expect.objectContaining({
            externalMessageId: "OUT1",
            status: "delivered",
        }));
        expect(onMessageStatus).toHaveBeenNthCalledWith(2, expect.objectContaining({
            externalMessageId: "OUT1",
            status: "read",
        }));
        findOne.mockRestore();
    });

    it("sends document and voice replies with inbox JID rules", async () => {
        const { manager, sock, handlers } = harness();
        sock.readMessages = vi.fn(async () => {});
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        const pdf = Buffer.from("%PDF-1.4");
        await manager.sendReplyDocument({
            tenantId: "t1",
            userId: "u1",
            to: "201001234567",
            document: pdf,
            mimetype: "application/pdf",
            fileName: "plan.pdf",
        });
        expect(sock.sendMessage).toHaveBeenCalledWith(
            "201001234567@s.whatsapp.net",
            expect.objectContaining({ document: pdf, mimetype: "application/pdf", fileName: "plan.pdf" })
        );

        const audio = Buffer.from("OggS");
        await manager.sendReplyAudio({
            tenantId: "t1",
            userId: "u1",
            to: "98765@lid",
            audio,
            mimetype: "audio/ogg; codecs=opus",
            ptt: true,
        });
        expect(sock.sendMessage).toHaveBeenLastCalledWith(
            "98765@lid",
            expect.objectContaining({ audio, ptt: true })
        );

        await manager.readMessages({
            tenantId: "t1",
            userId: "u1",
            keys: [{ remoteJid: "201001234567@s.whatsapp.net", id: "IN99", fromMe: false }],
        });
        expect(sock.readMessages).toHaveBeenCalledWith([
            { remoteJid: "201001234567@s.whatsapp.net", id: "IN99", fromMe: false },
        ]);
    });

    it("seeds inbox from recent history sync without treating append upserts as live", async () => {
        const onInbound = vi.fn(async () => {});
        const { manager, handlers } = harness({ onInbound });
        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        await handlers["messaging-history.set"]({
            messages: [msg({ key: { remoteJid: "201009998887@s.whatsapp.net", id: "H1" }, messageTimestamp: 1700000001 })],
        });
        expect(onInbound).toHaveBeenCalledWith(expect.objectContaining({
            history: true,
            message: expect.objectContaining({ contactExternalId: "201009998887", messageId: "H1" }),
        }));

        onInbound.mockClear();
        await handlers["messages.upsert"]({ type: "append", messages: [msg()] });
        expect(onInbound).not.toHaveBeenCalled();
    });
});

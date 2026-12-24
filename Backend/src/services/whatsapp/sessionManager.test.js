const { createSessionManager } = require("./sessionManager");
const logger = require("../../utils/logger");
const { getCachedMedia, clearCachedMedia } = require("../inbox/mediaProxy");

function harness(extra = {}) {
    const handlers = {};
    const sock = {
        user: { id: "201001234567:17@s.whatsapp.net" },
        ev: {
            on: (event, fn) => {
                handlers[event] = fn;
            },
        },
        logout: vi.fn(async () => {}),
        end: vi.fn(),
        sendMessage: vi.fn(async () => ({ key: { id: "MID1" } })),
        onWhatsApp: vi.fn(async (jid) => [{ jid, exists: true }]),
    };
    let stored = false;
    const clearAuth = vi.fn(async () => {
        stored = false;
    });
    const persistStatus = vi.fn(async () => {});
    const macOS = vi.fn((name) => ["Mac OS", name, "14.4.1"]);
    const makeWASocket = vi.fn(() => sock);
    const fetchLatestWaWebVersion = vi.fn(async () => ({ version: [2, 3000, 1056491763] }));
    let authLoads = 0;
    const manager = createSessionManager({
        loadBaileys: async () => ({
            makeWASocket,
            DisconnectReason: {
                loggedOut: 401,
                badSession: 500,
                forbidden: 403,
                connectionReplaced: 440,
                restartRequired: 515,
            },
            fetchLatestWaWebVersion,
            makeCacheableSignalKeyStore: (keys) => keys,
            Browsers: { macOS },
            logger: {
                level: "silent",
                child() { return this; },
                trace() {},
                debug() {},
                info() {},
                warn() {},
                error() {},
            },
        }),
        useAuthState: async () => {
            authLoads += 1;
            return {
                state: { creds: {}, keys: { get: async () => ({}), set: async () => {} } },
                saveCreds: async () => {
                    stored = true;
                },
            };
        },
        persistStatus,
        clearAuth,
        hasCreds: async () => stored,
        sleep: async () => {},
        minGapMs: 0,
        ...extra,
    });
    return {
        manager,
        sock,
        handlers,
        clearAuth,
        persistStatus,
        macOS,
        makeWASocket,
        fetchLatestWaWebVersion,
        authLoads: () => authLoads,
        markStored: () => { stored = true; },
    };
}

async function connect(handlers) {
    await handlers["connection.update"]({ connection: "open" });
}

describe("WhatsApp session manager", () => {
    it("rejects a send when this user has not linked WhatsApp", async () => {
        const { manager } = harness();
        await expect(manager.sendText({
            tenantId: "t1",
            userId: "u1",
            phone: "01001234567",
            text: "Hello",
        })).rejects.toMatchObject({ code: "WHATSAPP_NOT_CONNECTED" });
    });

    it("sends text from the connected socket", async () => {
        const { manager, sock, handlers, persistStatus } = harness();
        await manager.start({ tenantId: "t1", userId: "u1" });
        await connect(handlers);

        await manager.sendText({
            tenantId: "t1",
            userId: "u1",
            phone: "01001234567",
            text: "Hello",
        });

        expect(persistStatus).toHaveBeenCalledWith(expect.objectContaining({
            status: "connected",
            phone: "201001234567",
        }));
        expect(sock.onWhatsApp).toHaveBeenCalledWith("201001234567@s.whatsapp.net");
        expect(sock.sendMessage).toHaveBeenCalledWith(
            "201001234567@s.whatsapp.net",
            { text: "Hello" }
        );
    });

    it.each([
        [500, false],
        [401, true],
    ])("on close code %i, wipes the saved login: %s", async (statusCode, wiped) => {
        const { manager, handlers, clearAuth, persistStatus } = harness();
        await manager.start({ tenantId: "t1", userId: "u1" });
        await connect(handlers);
        clearAuth.mockClear();

        await handlers["connection.update"]({
            connection: "close",
            lastDisconnect: { error: { output: { statusCode } } },
        });

        expect(clearAuth).toHaveBeenCalledTimes(wiped ? 1 : 0);
        expect(persistStatus.mock.calls.some(([row]) => row.status === "disconnected")).toBe(wiped);
        await manager.logout({ tenantId: "t1", userId: "u1" });
    });

    it("rejects a number that is not registered on WhatsApp", async () => {
        const { manager, sock, handlers } = harness();
        sock.onWhatsApp.mockResolvedValue([{ jid: "201001234567@s.whatsapp.net", exists: false }]);
        await manager.start({ tenantId: "t1", userId: "u1" });
        await connect(handlers);

        await expect(manager.sendText({
            tenantId: "t1",
            userId: "u1",
            phone: "01001234567",
            text: "Hello",
        })).rejects.toMatchObject({ code: "WHATSAPP_NOT_ON_WHATSAPP" });
        expect(sock.sendMessage).not.toHaveBeenCalled();
    });

    it("sends an image with explicit mimetype and caption", async () => {
        const { manager, sock, handlers } = harness();
        sock.sendMessage.mockResolvedValue({ key: { id: "IMG1" } });
        await manager.start({ tenantId: "t1", userId: "u1" });
        await connect(handlers);

        const image = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
        const result = await manager.sendImage({
            tenantId: "t1",
            userId: "u1",
            phone: "01001234567",
            image,
            mimetype: "image/jpeg",
            caption: "Check-in QR",
        });

        expect(result).toMatchObject({ status: "sent", messageId: "IMG1" });
        expect(sock.sendMessage).toHaveBeenCalledWith(
            "201001234567@s.whatsapp.net",
            {
                image,
                mimetype: "image/jpeg",
                caption: "Check-in QR",
            }
        );
    });

    it("says a stalled send is unconfirmed and logs how it ended", async () => {
        const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
        const { manager, sock, handlers } = harness({ sendTimeoutMs: 10 });
        let finish;
        sock.sendMessage.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
        await manager.start({ tenantId: "t1", userId: "u1" });
        await connect(handlers);

        await expect(manager.sendImage({
            tenantId: "t1",
            userId: "u1",
            phone: "01001234567",
            image: Buffer.from([0xff, 0xd8]),
        })).rejects.toMatchObject({
            code: "WHATSAPP_TIMEOUT",
            message: expect.stringContaining("Check the chat"),
        });

        finish({ key: { id: "LATE1" } });
        await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(
            "whatsapp",
            "Timed-out WhatsApp send finished late",
            expect.objectContaining({ outcome: "sent", userId: "u1" })
        ));
        warn.mockRestore();
    });

    it("sends inbox reply images via LID jid without onWhatsApp", async () => {
        const { manager, sock, handlers } = harness();
        sock.sendMessage.mockResolvedValue({ key: { id: "IMG2" } });
        await manager.start({ tenantId: "t1", userId: "u1" });
        await connect(handlers);

        const image = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
        const result = await manager.sendReplyImage({
            tenantId: "t1",
            userId: "u1",
            to: "213756462260396@lid",
            image,
            mimetype: "image/jpeg",
            caption: "From inbox",
        });

        expect(result).toMatchObject({ status: "sent", messageId: "IMG2" });
        expect(sock.onWhatsApp).not.toHaveBeenCalled();
        expect(sock.sendMessage).toHaveBeenCalledWith(
            "213756462260396@lid",
            {
                image,
                mimetype: "image/jpeg",
                caption: "From inbox",
            }
        );
    });

    it("identifies the linked device as Chrome and reuses that login after a scan", async () => {
        const { manager, handlers, macOS, makeWASocket, fetchLatestWaWebVersion, authLoads } = harness();
        await manager.start({ tenantId: "t1", userId: "u1" });
        expect(macOS).toHaveBeenCalledWith("Chrome");
        expect(fetchLatestWaWebVersion).toHaveBeenCalledTimes(1);
        expect(makeWASocket).toHaveBeenCalledWith(expect.objectContaining({
            syncFullHistory: false,
            shouldSyncHistoryMessage: expect.any(Function),
            version: [2, 3000, 1056491763],
        }));
        const shouldSync = makeWASocket.mock.calls[0][0].shouldSyncHistoryMessage;
        // Baileys passes a HistorySyncNotification-like `{ syncType }`, not a WAMessage.
        expect(shouldSync()).toBe(false);
        expect(shouldSync({ syncType: 0 })).toBe(true); // INITIAL_BOOTSTRAP
        expect(shouldSync({ syncType: 3 })).toBe(true); // RECENT
        expect(shouldSync({ syncType: 2 })).toBe(false); // FULL
        expect(shouldSync({ syncType: 6 })).toBe(false); // ON_DEMAND (only during resync window)
        // Legacy nested shape still accepted.
        expect(shouldSync({
            message: { protocolMessage: { historySyncNotification: { syncType: 0 } } },
        })).toBe(true);

        await handlers["connection.update"]({
            connection: "close",
            lastDisconnect: { error: { output: { statusCode: 515 }, message: "restart required" } },
        });
        await vi.waitFor(() => expect(macOS).toHaveBeenCalledTimes(2));
        expect(authLoads()).toBe(1);
        // Post-scan restart must reuse the cached version — no second network hop.
        expect(fetchLatestWaWebVersion).toHaveBeenCalledTimes(1);
        expect(makeWASocket.mock.calls[1][0].version).toEqual([2, 3000, 1056491763]);
    });

    it("falls back to the bundled WhatsApp version when the live lookup times out", async () => {
        const handlers = {};
        const sock = {
            user: { id: "201001234567:17@s.whatsapp.net" },
            ev: { on: (event, fn) => { handlers[event] = fn; } },
            end: vi.fn(),
        };
        const makeWASocket = vi.fn(() => sock);
        const manager = createSessionManager({
            loadBaileys: async () => ({
                makeWASocket,
                DisconnectReason: { restartRequired: 515 },
                fetchLatestWaWebVersion: async () => new Promise(() => {}),
                makeCacheableSignalKeyStore: (keys) => keys,
                Browsers: { macOS: (name) => ["Mac OS", name, "14.4.1"] },
                logger: { level: "silent", child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            }),
            useAuthState: async () => ({
                state: { creds: {}, keys: { get: async () => ({}), set: async () => {} } },
                saveCreds: async () => {},
            }),
            persistStatus: async () => {},
            clearAuth: async () => {},
            hasCreds: async () => false,
            sleep: async () => {},
            versionLookupTimeoutMs: 5,
            minGapMs: 0,
        });

        await manager.start({ tenantId: "t1", userId: "u1" });
        expect(makeWASocket).toHaveBeenCalledWith(expect.not.objectContaining({
            version: expect.anything(),
        }));
    });

    it("logout unlinks the socket and clears stored auth", async () => {
        const { manager, sock, handlers, clearAuth } = harness();
        await manager.start({ tenantId: "t1", userId: "u1" });
        await connect(handlers);

        const status = await manager.logout({ tenantId: "t1", userId: "u1" });

        expect(sock.logout).toHaveBeenCalled();
        expect(clearAuth).toHaveBeenCalledWith({ tenantId: "t1", userId: "u1" });
        expect(status).toMatchObject({ status: "disconnected", phone: null, qr: null });
        await expect(manager.sendText({
            tenantId: "t1",
            userId: "u1",
            phone: "01001234567",
            text: "Hello",
        })).rejects.toMatchObject({ code: "WHATSAPP_NOT_CONNECTED" });
    });

    it("applies jittered pacing, batch cooldown, and typing presence when enabled", async () => {
        const handlers = {};
        const events = [];
        const sock = {
            user: { id: "201001234567:17@s.whatsapp.net" },
            ev: { on: (event, fn) => { handlers[event] = fn; } },
            sendPresenceUpdate: vi.fn(async (state, jid) => {
                events.push(`presence:${state}:${jid}`);
            }),
            sendMessage: vi.fn(async (_jid, payload) => {
                events.push(`send:${payload.text}`);
                return { key: { id: "M1" } };
            }),
            onWhatsApp: vi.fn(async (jid) => [{ jid, exists: true }]),
        };
        const sleeps = [];
        let clock = 100000;
        const manager = createSessionManager({
            loadBaileys: async () => ({
                makeWASocket: () => sock,
                DisconnectReason: { loggedOut: 401, badSession: 500, forbidden: 403, connectionReplaced: 440, restartRequired: 515 },
                fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1056491763] }),
                makeCacheableSignalKeyStore: (keys) => keys,
                Browsers: { macOS: (name) => ["Mac OS", name, "14.4.1"] },
                logger: { level: "silent", child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            }),
            useAuthState: async () => ({
                state: { creds: {}, keys: { get: async () => ({}), set: async () => {} } },
                saveCreds: async () => {},
            }),
            persistStatus: async () => {},
            clearAuth: async () => {},
            hasCreds: async () => false,
            now: () => clock,
            sleep: async (ms) => {
                sleeps.push(ms);
                clock += ms;
            },
            random: () => 0.5,
            cachedWaVersion: [2, 3000, 1056491763],
            minGapMs: 20000,
            maxGapMs: 40000,
            batchPauseEvery: 2,
            batchPauseMs: 15000,
            typingDelayMs: 1000,
        });

        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        // Message 1: only typing delay (~1000 + floor(0.5 * 1300) = 1650ms)
        await manager.sendText({ tenantId: "t1", userId: "u1", phone: "01001234567", text: "First" });
        // Message 2 (batchPauseEvery=2): jitter mid-point (30000ms) + batchPauseMs (15000ms) = 45000ms + typing delay
        await manager.sendText({ tenantId: "t1", userId: "u1", phone: "01001234567", text: "Second" });

        expect(sleeps).toEqual([1650, 43350, 1650]);
        expect(events.slice(0, 3)).toEqual([
            "presence:composing:201001234567@s.whatsapp.net",
            "send:First",
            "presence:paused:201001234567@s.whatsapp.net",
        ]);
    });

    it("scopes on-demand history sync flag strictly to the resyncing socket entry", async () => {
        let clock = 1_000_000;
        const socketConfigs = [];
        const manager = createSessionManager({
            loadBaileys: async () => ({
                makeWASocket: (opts) => {
                    const handlers = {};
                    const sock = {
                        user: { id: "201001234567:17@s.whatsapp.net" },
                        ev: {
                            on: (event, fn) => {
                                handlers[event] = fn;
                                if (event === "connection.update") {
                                    queueMicrotask(() => fn({ connection: "open" }));
                                }
                            },
                            removeAllListeners: () => {},
                        },
                        end: vi.fn(),
                        logout: vi.fn(async () => {}),
                    };
                    socketConfigs.push({ opts, sock, handlers });
                    return sock;
                },
                DisconnectReason: { loggedOut: 401, badSession: 500, forbidden: 403, connectionReplaced: 440, restartRequired: 515 },
                fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1056491763] }),
                makeCacheableSignalKeyStore: (keys) => keys,
                Browsers: { macOS: (name) => ["Mac OS", name, "14.4.1"] },
                logger: { level: "silent", child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            }),
            useAuthState: async () => ({
                state: { creds: { me: { id: "201001234567:17@s.whatsapp.net" } }, keys: { get: async () => ({}), set: async () => {} } },
                saveCreds: async () => {},
            }),
            persistStatus: async () => {},
            clearAuth: async () => {},
            hasCreds: async () => true,
            now: () => clock,
            sleep: async () => {},
            cachedWaVersion: [2, 3000, 1056491763],
            minGapMs: 0,
        });

        await manager.start({ tenantId: "t1", userId: "u1" });
        await manager.start({ tenantId: "t1", userId: "u2" });
        await manager.start({ tenantId: "t2", userId: "u3" });
        await new Promise((r) => setTimeout(r, 10));

        const u2ShouldSync = socketConfigs[1].opts.shouldSyncHistoryMessage;
        const u3ShouldSync = socketConfigs[2].opts.shouldSyncHistoryMessage;

        await manager.resyncHistory({ tenantId: "t1", userId: "u1" });
        const u1ResyncShouldSync = socketConfigs[3].opts.shouldSyncHistoryMessage;

        // Only u1's resyncing socket allows ON_DEMAND (syncType: 6) during the window.
        expect(u1ResyncShouldSync({ syncType: 6 })).toBe(true);
        expect(u1ResyncShouldSync({ syncType: 2 })).toBe(false); // FULL remains blocked
        expect(u2ShouldSync({ syncType: 6 })).toBe(false); // Same tenant, different user
        expect(u3ShouldSync({ syncType: 6 })).toBe(false); // Different tenant

        // After the 180s window expires, u1's socket also closes ON_DEMAND.
        clock += 180_001;
        expect(u1ResyncShouldSync({ syncType: 6 })).toBe(false);
    });

    it("prefetches live inbound media into mediaProxy using (String(messageId), index)", async () => {
        const msgId = { toString: () => "507f1f77bcf86cd799439011" };
        clearCachedMedia(String(msgId), 0);
        const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
        const handlers = {};
        const sock = {
            user: { id: "201001234567:17@s.whatsapp.net" },
            ev: {
                on: (event, fn) => {
                    handlers[event] = fn;
                },
            },
        };
        const manager = createSessionManager({
            loadBaileys: async () => ({
                makeWASocket: () => sock,
                DisconnectReason: { restartRequired: 515 },
                fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1056491763] }),
                makeCacheableSignalKeyStore: (keys) => keys,
                Browsers: { macOS: (name) => ["Mac OS", name, "14.4.1"] },
                downloadMediaMessage: vi.fn(async () => jpegBytes),
                BufferJSON: {
                    replacer: (_k, v) => (Buffer.isBuffer(v) ? { type: "Buffer", data: v.toString("base64") } : v),
                    reviver: (_k, v) => (v?.type === "Buffer" ? Buffer.from(v.data, "base64") : v),
                },
                logger: { level: "silent", child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            }),
            useAuthState: async () => ({
                state: { creds: { me: { id: "201001234567:17@s.whatsapp.net" } }, keys: { get: async () => ({}), set: async () => {} } },
                saveCreds: async () => {},
            }),
            persistStatus: async () => {},
            clearAuth: async () => {},
            hasCreds: async () => true,
            sleep: async () => {},
            cachedWaVersion: [2, 3000, 1056491763],
            minGapMs: 0,
            onInbound: async () => ({ message: { _id: msgId } }),
        });

        await manager.start({ tenantId: "t1", userId: "u1" });
        await handlers["connection.update"]({ connection: "open" });

        await handlers["messages.upsert"]({
            type: "notify",
            messages: [{
                key: { remoteJid: "201009998877@s.whatsapp.net", id: "WA1", fromMe: false },
                message: {
                    imageMessage: {
                        url: "https://mmg.whatsapp.net/d/f/test.enc",
                        directPath: "/d/f/test.enc",
                        mediaKey: Buffer.from("secret-media-key-1234567890123456"),
                        mimetype: "image/jpeg",
                    },
                },
            }],
        });

        await vi.waitFor(() => {
            const cached = getCachedMedia("507f1f77bcf86cd799439011", 0);
            expect(cached?.buffer).toEqual(jpegBytes);
        });
        clearCachedMedia(String(msgId), 0);
    });
});

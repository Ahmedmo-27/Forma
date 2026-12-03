const { createSessionManager } = require("./sessionManager");

function harness() {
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
});

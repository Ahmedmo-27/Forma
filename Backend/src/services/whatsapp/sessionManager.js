const { runAsPlatform, runWithTenant } = require("../../context/tenantContext");
const WhatsAppSession = require("../../models/WhatsAppSession");
const logger = require("../../utils/logger");
const { toWhatsAppJid, phoneFromJid, resolveInboxSendJid } = require("./phone");
const { extractInboundMessage } = require("./inboundMessage");
const {
    attachWaMediaRefs,
    reviveWaMedia,
    DOWNLOADABLE_TYPES,
    MEDIA_CONTENT_KEYS,
    getCachedMedia,
    setCachedMedia,
    responseContentType,
    preparePlayableAudio,
    mediaErrorStatus,
} = require("../inbox/mediaProxy");
const {
    useMongoAuthState,
    hasStoredCreds,
    clearStoredAuth,
} = require("./authState");

const { ERROR_CODES } = require("../../utils/errorCodes");

const NOT_CONNECTED = "WHATSAPP_NOT_CONNECTED";
const NOT_ON_WHATSAPP = "WHATSAPP_NOT_ON_WHATSAPP";
const SEND_FAILED = "WHATSAPP_SEND_FAILED";
const RESTORE_CONCURRENCY = Number(process.env.WHATSAPP_RESTORE_CONCURRENCY) || 10;
// History sync types (proto.HistorySync.HistorySyncType).
const HISTORY_SYNC_INITIAL_BOOTSTRAP = 0;
const HISTORY_SYNC_FULL = 2;
const HISTORY_SYNC_RECENT = 3;
const HISTORY_SYNC_ON_DEMAND = 6;
/** Max messages kept from one history packet overall (after per-chat fair trim). */
const HISTORY_INGEST_CAP = 4000;
/** Max recent messages kept per 1:1 chat inside one history packet. */
const HISTORY_PER_CHAT_CAP = 80;
const RESYNC_ON_DEMAND_MS = 180000;
const RESYNC_CHAT_FETCH_LIMIT = 40;
const RESYNC_HISTORY_COUNT = 80;
const JID_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_JID_CACHE_SIZE = 1000;

class WhatsAppSessionError extends Error {
    constructor(code, message) {
        super(message);
        this.name = "WhatsAppSessionError";
        this.code = code;
        this.isOperational = true;
        this.status = ERROR_CODES[code]?.status || 409;
    }
}

function notConnectedError() {
    return new WhatsAppSessionError(
        NOT_CONNECTED,
        "Connect WhatsApp before sending. Open Connect WhatsApp from your profile menu."
    );
}

function sessionKey(tenantId, userId) {
    return `${String(tenantId)}:${String(userId)}`;
}

function publicState(entry, fallbackPhone) {
    return {
        status: entry?.status || "disconnected",
        phone: entry?.phone || fallbackPhone || null,
        qr: entry?.status === "qr" ? entry.qr || null : null,
    };
}

async function defaultLoadBaileys() {
    const [baileys, pinoMod] = await Promise.all([
        import("@whiskeysockets/baileys"),
        import("pino"),
    ]);
    const createLogger = pinoMod.default || pinoMod;
    return {
        makeWASocket: baileys.default,
        DisconnectReason: baileys.DisconnectReason,
        // Live WA Web revision from web.whatsapp.com/sw.js — stays current
        // when WhatsApp raises its minimum client version between Baileys releases.
        fetchLatestWaWebVersion: baileys.fetchLatestWaWebVersion,
        makeCacheableSignalKeyStore: baileys.makeCacheableSignalKeyStore,
        Browsers: baileys.Browsers,
        downloadMediaMessage: baileys.downloadMediaMessage,
        downloadContentFromMessage: baileys.downloadContentFromMessage,
        BufferJSON: baileys.BufferJSON,
        logger: createLogger({ level: "error" }),
    };
}

function createSessionManager(deps = {}) {
    const live = new Map();
    const loadBaileys = deps.loadBaileys || defaultLoadBaileys;
    const useAuthState = deps.useAuthState || useMongoAuthState;
    const hasCreds = deps.hasCreds || hasStoredCreds;
    const clearAuth = deps.clearAuth || clearStoredAuth;
    const persistStatus = deps.persistStatus || defaultPersistStatus;
    const listConnected = deps.listConnected || defaultListConnected;
    const sleep = deps.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const now = deps.now || Date.now;
    const random = deps.random || Math.random;
    // Floor + jittered ceiling between outbound messages from the same linked
    // number to avoid robotic fixed-interval signatures.
    const minGapMs = deps.minGapMs ?? (process.env.WHATSAPP_MIN_GAP_MS ? Number(process.env.WHATSAPP_MIN_GAP_MS) : 20000);
    const rawMaxGapMs = deps.maxGapMs ?? (
        deps.minGapMs !== undefined
            ? deps.minGapMs
            : (process.env.WHATSAPP_MAX_GAP_MS ? Number(process.env.WHATSAPP_MAX_GAP_MS) : 40000)
    );
    const maxGapMs = Math.max(minGapMs, Number.isFinite(rawMaxGapMs) ? rawMaxGapMs : minGapMs);
    const batchPauseEvery = deps.batchPauseEvery ?? (
        process.env.WHATSAPP_BATCH_PAUSE_EVERY ? Number(process.env.WHATSAPP_BATCH_PAUSE_EVERY) : 15
    );
    const batchPauseMs = deps.batchPauseMs ?? (
        deps.minGapMs === 0
            ? 0
            : (process.env.WHATSAPP_BATCH_PAUSE_MS ? Number(process.env.WHATSAPP_BATCH_PAUSE_MS) : 20000)
    );
    const typingDelayMs = deps.typingDelayMs ?? (minGapMs === 0 ? 0 : 1200);
    const connectTimeoutMs = deps.connectTimeoutMs ?? 35000;
    const sendTimeoutMs = deps.sendTimeoutMs ?? 60000;
    // Inbox media proxy + prefetch must not await Baileys forever (blocks Node
    // and causes cascading client REQUEST_TIMEOUT toasts on list/message polls).
    const mediaDownloadTimeoutMs = deps.mediaDownloadTimeoutMs
        ?? (process.env.WHATSAPP_MEDIA_DOWNLOAD_TIMEOUT_MS
            ? Number(process.env.WHATSAPP_MEDIA_DOWNLOAD_TIMEOUT_MS)
            : 25000);
    const mediaReuploadTimeoutMs = deps.mediaReuploadTimeoutMs
        ?? (process.env.WHATSAPP_MEDIA_REUPLOAD_TIMEOUT_MS
            ? Number(process.env.WHATSAPP_MEDIA_REUPLOAD_TIMEOUT_MS)
            : 20000);
    const mediaDownloadConcurrency = Math.max(
        1,
        deps.mediaDownloadConcurrency
            ?? (process.env.WHATSAPP_MEDIA_DOWNLOAD_CONCURRENCY
                ? Number(process.env.WHATSAPP_MEDIA_DOWNLOAD_CONCURRENCY)
                : 2)
    );
    let mediaDownloadActive = 0;
    const mediaDownloadWaiters = [];
    // Cap the live version lookup so a slow/blocked fetch cannot delay the
    // post-scan restart (515) long enough for the phone to reject the link.
    const versionLookupTimeoutMs = deps.versionLookupTimeoutMs ?? 8000;
    let cachedWaVersion = Array.isArray(deps.cachedWaVersion) ? deps.cachedWaVersion : null;
    let versionLookup = null;
    // Inbox replies answer a person who just wrote to us, so they use a short
    // floor instead of the bulk-send gap. Still non-zero to avoid burst sending.
    const replyGapMs = deps.replyGapMs ?? (process.env.WHATSAPP_REPLY_GAP_MS ? Number(process.env.WHATSAPP_REPLY_GAP_MS) : 3000);
    // Inbound messages and connect/disconnect events feed the shared inbox.
    // Both default to no-ops so the manager stays usable (and testable) alone.
    const onInbound = deps.onInbound || (async () => {});
    const onSessionChange = deps.onSessionChange || (async () => {});
    const onMessageStatus = deps.onMessageStatus || (async () => {});

    // Baileys WAMessageStatus → InboxMessage.status
    function mapWaAckStatus(raw) {
        const code = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isFinite(code)) return null;
        if (code === 0) return "failed";
        if (code === 3) return "delivered";
        if (code === 4 || code === 5) return "read";
        if (code === 1 || code === 2) return "sent";
        return null;
    }

    function notifySessionChange(entry, status) {
        Promise.resolve()
            .then(() => onSessionChange({
                tenantId: entry.tenantId,
                userId: entry.userId,
                status,
                phone: entry.phone || null,
            }))
            .catch((error) => {
                logger.error("whatsapp", "Session change hook failed", {
                    error: error.message,
                    userId: String(entry.userId),
                });
            });
    }

    async function forwardInbound(entry, raw, { history = false } = {}) {
        const phone = entry.phone || phoneFromJid(entry.sock?.user?.id);
        if (!phone) return;
        const message = extractInboundMessage(raw);
        if (!message) return;
        try {
            // Keep Baileys media keys/paths on the attachment so the UI can
            // stream on demand — no durable cloud copy of chat media.
            if (message.attachments?.length && entry.BufferJSON) {
                message.attachments = attachWaMediaRefs(raw, message.attachments, entry.BufferJSON);
            }
            const ingested = await onInbound({
                tenantId: entry.tenantId,
                userId: entry.userId,
                phone,
                message,
                history,
            });
            // Warm cache for live traffic / own-send media merges only.
            // History packets can include dozens of media rows — prefetching them
            // all blocked the event loop and timed out Inbox HTTP polls.
            if (ingested?.mediaMerged || (ingested?.message && !history)) {
                queuePrefetchMedia(entry, ingested, message.attachments);
            }
        } catch (error) {
            logger.error("whatsapp", "Could not store inbound WhatsApp message", {
                error: error.message,
                userId: String(entry.userId),
                history,
            });
        }
    }

    async function withMediaDownloadSlot(fn) {
        await new Promise((resolve) => {
            const tryRun = () => {
                if (mediaDownloadActive < mediaDownloadConcurrency) {
                    mediaDownloadActive += 1;
                    resolve();
                    return;
                }
                mediaDownloadWaiters.push(tryRun);
            };
            tryRun();
        });
        try {
            return await fn();
        } finally {
            mediaDownloadActive = Math.max(0, mediaDownloadActive - 1);
            const next = mediaDownloadWaiters.shift();
            if (next) next();
        }
    }

    function withTimeout(promise, ms, message) {
        let timer = null;
        return Promise.race([
            Promise.resolve(promise).finally(() => {
                if (timer) clearTimeout(timer);
            }),
            new Promise((_, reject) => {
                timer = setTimeout(
                    () => reject(new WhatsAppSessionError("WHATSAPP_TIMEOUT", message)),
                    ms
                );
            }),
        ]);
    }

    function queuePrefetchMedia(entry, ingested, attachments) {
        const messageId = ingested?.message?._id;
        if (!messageId) return;
        if (typeof entry.downloadMediaMessage !== "function" || !entry.BufferJSON) return;

        const list = Array.isArray(attachments) ? attachments : [];
        list.forEach((att, index) => {
            if (!att?.waMedia || !DOWNLOADABLE_TYPES.has(att?.type)) return;
            // Skip if already warm.
            if (getCachedMedia(String(messageId), index)?.buffer) return;

            Promise.resolve()
                .then(async () => {
                    // Prefetch: no phone reupload — keep it light; UI can still retry.
                    let buffer = await downloadInboxMedia({
                        tenantId: entry.tenantId,
                        userId: entry.userId,
                        waMedia: att.waMedia,
                        allowReupload: false,
                    });
                    if (!Buffer.isBuffer(buffer) || !buffer.length) return;
                    let mimeType = responseContentType(buffer, att);
                    if (att.type === "voice" || att.type === "audio") {
                        const prepared = await preparePlayableAudio(buffer, att);
                        buffer = prepared.buffer;
                        mimeType = prepared.mimeType;
                    }
                    setCachedMedia(String(messageId), index, { buffer, mimeType });
                })
                .catch((error) => {
                    logger.warn("whatsapp", "Inbox media prefetch failed", {
                        error: error?.message || String(error),
                        messageId: String(messageId),
                        type: att.type || null,
                    });
                });
        });
    }

    async function onMessagesUpsert(entry, generation, event) {
        if (entry.generation !== generation || entry.userStopped) return;
        // Live customer traffic is "notify".
        // "append" is mostly history/own-send echoes — normally skipped — but our
        // outbound media sends need the echo so waMedia keys can merge onto the
        // row we already stored (otherwise the bubble stays [image]/[voice]).
        // Also accept fromMe media on notify (some Baileys builds echo there).
        if (event?.type === "notify") {
            for (const raw of event.messages || []) {
                await forwardInbound(entry, raw, { history: false });
            }
            return;
        }
        if (event?.type !== "append") return;
        for (const raw of event.messages || []) {
            if (!raw?.key?.fromMe) continue;
            const preview = extractInboundMessage(raw);
            const hasMedia = (preview?.attachments || []).some((att) => DOWNLOADABLE_TYPES.has(att?.type));
            if (!hasMedia) continue;
            await forwardInbound(entry, raw, { history: true });
        }
    }

    async function onMessagesUpdate(entry, generation, updates) {
        if (entry.generation !== generation || entry.userStopped) return;
        if (!Array.isArray(updates) || !updates.length) return;

        const InboxChannel = require("../../models/InboxChannel");
        const phone = entry.phone || phoneFromJid(entry.sock?.user?.id);
        if (!phone) return;
        const channel = await runWithTenant({ tenantId: String(entry.tenantId) }, () =>
            InboxChannel.findOne({ type: "whatsapp", userId: entry.userId, externalId: phone })
                .select("_id")
                .lean()
        );
        if (!channel) return;

        for (const item of updates) {
            const key = item?.key;
            const update = item?.update || item;
            if (!key?.id || !key.fromMe) continue;
            const status = mapWaAckStatus(update?.status);
            if (!status) continue;
            try {
                await onMessageStatus({
                    tenantId: entry.tenantId,
                    userId: entry.userId,
                    channelId: channel._id,
                    externalMessageId: String(key.id),
                    status,
                    remoteJid: key.remoteJid || null,
                });
            } catch (error) {
                logger.warn("whatsapp", "Message status update failed", {
                    error: error?.message || String(error),
                    messageId: String(key.id),
                });
            }
        }
    }

    async function onMessageReceiptUpdate(entry, generation, events) {
        if (entry.generation !== generation || entry.userStopped) return;
        if (!Array.isArray(events) || !events.length) return;

        const InboxChannel = require("../../models/InboxChannel");
        const phone = entry.phone || phoneFromJid(entry.sock?.user?.id);
        if (!phone) return;
        const channel = await runWithTenant({ tenantId: String(entry.tenantId) }, () =>
            InboxChannel.findOne({ type: "whatsapp", userId: entry.userId, externalId: phone })
                .select("_id")
                .lean()
        );
        if (!channel) return;

        for (const item of events) {
            const key = item?.key;
            if (!key?.id || !key.fromMe) continue;
            const receipt = item?.receipt || item?.update || {};
            let status = null;
            if (receipt.readTimestamp || receipt.playedTimestamp || receipt?.type === "read") {
                status = "read";
            } else if (receipt.receiptTimestamp || receipt.deliveredTimestamp || receipt?.type === "delivery") {
                status = "delivered";
            }
            // Newer Baileys may put status on the receipt object.
            if (!status && receipt.status != null) status = mapWaAckStatus(receipt.status);
            if (!status) continue;
            try {
                await onMessageStatus({
                    tenantId: entry.tenantId,
                    userId: entry.userId,
                    channelId: channel._id,
                    externalMessageId: String(key.id),
                    status,
                    remoteJid: key.remoteJid || null,
                });
            } catch (error) {
                logger.warn("whatsapp", "Receipt update failed", {
                    error: error?.message || String(error),
                    messageId: String(key.id),
                });
            }
        }
    }

    /**
     * Seed the shared inbox from WhatsApp's recent/bootstrap/on-demand history.
     * Also upserts 1:1 chats from the chats[] list (timestamps/names) — without
     * this the conversation list stays stuck on whatever arrived at first pair.
     */
    async function onMessagingHistorySet(entry, generation, data) {
        if (entry.generation !== generation || entry.userStopped) return;
        const phone = entry.phone || phoneFromJid(entry.sock?.user?.id);
        if (!phone) return;

        const chats = Array.isArray(data?.chats) ? data.chats : [];
        const contacts = Array.isArray(data?.contacts) ? data.contacts : [];
        if (chats.length || contacts.length) {
            try {
                await require("../inbox/whatsappInbound").handleWhatsAppChatSync({
                    tenantId: entry.tenantId,
                    userId: entry.userId,
                    phone,
                    chats,
                    contacts,
                });
            } catch (error) {
                logger.warn("whatsapp", "WhatsApp chat-list sync failed", {
                    error: error.message,
                    userId: String(entry.userId),
                });
            }
        }

        const rows = Array.isArray(data?.messages) ? data.messages : [];
        if (!rows.length) return;
        // Fair per-chat trim: a global "last N" drop starved quieter recent threads
        // while chats[] still listed them — phone showed history, Inbox looked empty.
        const byChat = new Map();
        for (const raw of rows) {
            const jid = String(raw?.key?.remoteJid || "").trim();
            if (!jid || /@(g\.us|broadcast|newsletter)$|^status@broadcast$/i.test(jid)) continue;
            if (!byChat.has(jid)) byChat.set(jid, []);
            byChat.get(jid).push(raw);
        }
        const fair = [];
        for (const list of byChat.values()) {
            list.sort((a, b) => {
                const ta = Number(a?.messageTimestamp) || 0;
                const tb = Number(b?.messageTimestamp) || 0;
                return ta - tb;
            });
            const keep = list.length > HISTORY_PER_CHAT_CAP
                ? list.slice(list.length - HISTORY_PER_CHAT_CAP)
                : list;
            fair.push(...keep);
        }
        fair.sort((a, b) => {
            const ta = Number(a?.messageTimestamp) || 0;
            const tb = Number(b?.messageTimestamp) || 0;
            return ta - tb;
        });
        const slice = fair.length > HISTORY_INGEST_CAP
            ? fair.slice(fair.length - HISTORY_INGEST_CAP)
            : fair;
        for (const raw of slice) {
            await forwardInbound(entry, raw, { history: true });
        }
        entry.lastHistoryAt = now();
        entry.lastHistoryMessages = (entry.lastHistoryMessages || 0) + slice.length;
        entry.lastHistoryChats = (entry.lastHistoryChats || 0) + chats.length;
        logger.info("whatsapp", "History packet ingested", {
            userId: String(entry.userId),
            chats: chats.length,
            messagesIn: rows.length,
            chatsWithMessages: byChat.size,
            messagesStored: slice.length,
        });
    }

    /**
     * Baileys calls this with a HistorySyncNotification-like object `{ syncType }`,
     * NOT a full WAMessage. Reading nested message.protocolMessage was always
     * undefined — which disabled history processing and marked sync disabled.
     */
    function createShouldSyncHistoryMessage(entry) {
        return function shouldSyncHistoryMessage(notification) {
            const type = notification?.syncType
                ?? notification?.message?.protocolMessage?.historySyncNotification?.syncType;
            if (type === HISTORY_SYNC_INITIAL_BOOTSTRAP || type === HISTORY_SYNC_RECENT) return true;
            // Own-account on-demand only while THIS socket's inbox Re-sync window is open.
            // Still refuse FULL (GHSA-qvv5-jq5g-4cgg peer full-history risk).
            if (type === HISTORY_SYNC_ON_DEMAND) {
                return Boolean(entry?.allowOnDemandUntil && now() < entry.allowOnDemandUntil);
            }
            if (type === HISTORY_SYNC_FULL) return false;
            return false;
        };
    }

    async function onChatsUpsert(entry, generation, chats) {
        if (entry.generation !== generation || entry.userStopped) return;
        const phone = entry.phone || phoneFromJid(entry.sock?.user?.id);
        if (!phone || !Array.isArray(chats) || !chats.length) return;
        try {
            await require("../inbox/whatsappInbound").handleWhatsAppChatSync({
                tenantId: entry.tenantId,
                userId: entry.userId,
                phone,
                chats,
                contacts: [],
            });
        } catch (error) {
            logger.warn("whatsapp", "WhatsApp chats.upsert sync failed", {
                error: error.message,
                userId: String(entry.userId),
            });
        }
    }

    function settleWaiters(entry) {
        const waiters = entry.waiters.splice(0);
        for (const waiter of waiters) {
            if (entry.status === "connected") waiter.resolve();
            else waiter.reject(notConnectedError());
        }
    }

    async function resolveWaWebVersion(baileys) {
        if (Array.isArray(cachedWaVersion)) return cachedWaVersion;
        if (typeof baileys.fetchLatestWaWebVersion !== "function") return undefined;
        if (!versionLookup) {
            versionLookup = (async () => {
                let timer = null;
                try {
                    const result = await Promise.race([
                        Promise.resolve()
                            .then(() => baileys.fetchLatestWaWebVersion())
                            .finally(() => {
                                if (timer) clearTimeout(timer);
                            }),
                        new Promise((resolve) => {
                            timer = setTimeout(() => resolve({ timedOut: true }), versionLookupTimeoutMs);
                        }),
                    ]);
                    if (Array.isArray(result?.version) && result.version.length >= 3) {
                        cachedWaVersion = result.version;
                        return cachedWaVersion;
                    }
                    if (result?.timedOut) {
                        logger.warn("whatsapp", "WhatsApp version lookup timed out; using bundled version");
                    }
                } catch (error) {
                    logger.warn("whatsapp", "WhatsApp version lookup failed; using bundled version", {
                        error: error.message,
                    });
                } finally {
                    if (timer) clearTimeout(timer);
                    versionLookup = null;
                }
                return undefined;
            })();
        }
        return versionLookup;
    }

    async function openSocket(entry, attempt) {
        if (entry.reconnectTimer) {
            clearTimeout(entry.reconnectTimer);
            entry.reconnectTimer = null;
        }

        const generation = (entry.generation || 0) + 1;
        entry.generation = generation;
        entry.status = "connecting";
        entry.qr = null;
        entry.userStopped = false;

        const previous = entry.sock;
        entry.sock = null;
        if (previous) {
            try { previous.ev?.removeAllListeners?.(); } catch { /* ignore */ }
            try { previous.end?.(undefined); } catch { /* stale socket */ }
        }

        await persistStatus({
            tenantId: entry.tenantId,
            userId: entry.userId,
            status: "connecting",
        });

        if (!entry.auth) {
            const hadCreds = await hasCreds({ tenantId: entry.tenantId, userId: entry.userId });
            entry.auth = await useAuthState({
                tenantId: entry.tenantId,
                userId: entry.userId,
            });
            // A scan that never finished leaves an unpaired secret behind.
            // The next code is then rejected with the same phone error.
            if (hadCreds && !entry.auth.state.creds?.me?.id) {
                await clearAuth({ tenantId: entry.tenantId, userId: entry.userId });
                entry.auth = await useAuthState({
                    tenantId: entry.tenantId,
                    userId: entry.userId,
                });
            }
            const save = entry.auth.saveCreds;
            let chain = Promise.resolve();
            entry.saveCreds = () => {
                chain = chain.then(() => save()).catch((error) => {
                    logger.error("whatsapp", "Could not store WhatsApp credentials", {
                        error: error.message,
                        userId: String(entry.userId),
                    });
                });
                return chain;
            };
        }

        const baileys = await loadBaileys();
        entry.disconnect = baileys.DisconnectReason;
        entry.downloadMediaMessage = baileys.downloadMediaMessage;
        entry.downloadContentFromMessage = baileys.downloadContentFromMessage;
        entry.BufferJSON = baileys.BufferJSON;
        entry.baileysLogger = baileys.logger;
        // Prefer a live WhatsApp Web revision (cached for the process) so we
        // survive WA minimum-version cutoffs without waiting for a Baileys
        // release. Lookup is timed out; failures fall back to the bundled
        // default. "Chrome" is required: any other name is sent as an unknown
        // client and WhatsApp refuses the QR.
        const version = await resolveWaWebVersion(baileys);
        const sock = baileys.makeWASocket({
            auth: {
                creds: entry.auth.state.creds,
                keys: baileys.makeCacheableSignalKeyStore(entry.auth.state.keys, baileys.logger),
            },
            logger: baileys.logger,
            browser: baileys.Browsers.macOS("Chrome"),
            markOnlineOnConnect: false,
            // Do not request multi-year FULL history; only accept RECENT/BOOTSTRAP below.
            syncFullHistory: false,
            // GHSA-qvv5-jq5g-4cgg: never auto-apply ON_DEMAND/FULL peer history payloads.
            shouldSyncHistoryMessage: createShouldSyncHistoryMessage(entry),
            ...(version ? { version } : {}),
        });
        if (entry.generation !== generation || entry.userStopped) {
            try { sock.ev?.removeAllListeners?.(); } catch { /* superseded */ }
            try { sock.end(undefined); } catch { /* superseded */ }
            return publicState(entry);
        }
        entry.sock = sock;

        sock.ev.on("creds.update", entry.saveCreds);
        sock.ev.on("connection.update", (update) => onConnectionUpdate(entry, generation, update, attempt).catch((error) => {
            logger.error("whatsapp", "WhatsApp connection update failed", {
                error: error.message,
                userId: String(entry.userId),
            });
        }));
        sock.ev.on("messages.upsert", (event) => onMessagesUpsert(entry, generation, event).catch((error) => {
            logger.error("whatsapp", "WhatsApp inbound handler failed", {
                error: error.message,
                userId: String(entry.userId),
            });
        }));
        sock.ev.on("messages.update", (updates) => onMessagesUpdate(entry, generation, updates).catch((error) => {
            logger.error("whatsapp", "WhatsApp messages.update failed", {
                error: error.message,
                userId: String(entry.userId),
            });
        }));
        sock.ev.on("message-receipt.update", (events) => onMessageReceiptUpdate(entry, generation, events).catch((error) => {
            logger.error("whatsapp", "WhatsApp receipt update failed", {
                error: error.message,
                userId: String(entry.userId),
            });
        }));
        sock.ev.on("messaging-history.set", (data) => onMessagingHistorySet(entry, generation, data).catch((error) => {
            logger.error("whatsapp", "WhatsApp history ingest failed", {
                error: error.message,
                userId: String(entry.userId),
            });
        }));
        sock.ev.on("chats.upsert", (chats) => onChatsUpsert(entry, generation, chats).catch((error) => {
            logger.error("whatsapp", "WhatsApp chats.upsert failed", {
                error: error.message,
                userId: String(entry.userId),
            });
        }));
        sock.ev.on("chats.update", (chats) => onChatsUpsert(entry, generation, chats).catch((error) => {
            logger.error("whatsapp", "WhatsApp chats.update failed", {
                error: error.message,
                userId: String(entry.userId),
            });
        }));

        return publicState(entry);
    }

    async function onConnectionUpdate(entry, generation, update, attempt) {
        if (entry.generation !== generation || entry.userStopped) return;
        const key = sessionKey(entry.tenantId, entry.userId);
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            const changed = entry.qr !== qr;
            entry.qr = qr;
            if (changed) {
                logger.info("whatsapp", "WhatsApp pairing code updated", {
                    userId: String(entry.userId),
                });
            }
            const becameQr = entry.status !== "qr";
            entry.status = "qr";
            if (becameQr) {
                await persistStatus({
                    tenantId: entry.tenantId,
                    userId: entry.userId,
                    status: "qr",
                });
                settleWaiters(entry);
            }
        }

        if (connection === "open") {
            entry.status = "connected";
            entry.qr = null;
            entry.phone = phoneFromJid(entry.sock?.user?.id) || entry.phone || null;
            await persistStatus({
                tenantId: entry.tenantId,
                userId: entry.userId,
                status: "connected",
                phone: entry.phone,
                lastConnectedAt: new Date(),
            });
            notifySessionChange(entry, "connected");
            settleWaiters(entry);
            return;
        }

        if (connection !== "close") return;

        const code = lastDisconnect?.error?.output?.statusCode;
        const reason = entry.disconnect || {};
        logger.warn("whatsapp", "WhatsApp connection closed", {
            userId: String(entry.userId),
            statusCode: code || null,
            message: lastDisconnect?.error?.message || null,
        });
        // 500 (badSession) is a WhatsApp server error, not broken credentials:
        // reconnect with backoff instead of forcing a new QR scan.
        const wipe = code === reason.loggedOut;
        const stop = wipe
            || code === reason.forbidden
            || code === reason.connectionReplaced;

        const prevSock = entry.sock;
        entry.sock = null;
        entry.qr = null;
        if (prevSock) {
            try { prevSock.ev?.removeAllListeners?.(); } catch { /* ignore */ }
        }

        if (stop) {
            entry.status = "disconnected";
            if (wipe) entry.auth = null;
            live.delete(key);
            if (wipe) await clearAuth({ tenantId: entry.tenantId, userId: entry.userId });
            await persistStatus({
                tenantId: entry.tenantId,
                userId: entry.userId,
                status: "disconnected",
                phone: wipe ? null : entry.phone,
            });
            notifySessionChange(entry, "disconnected");
            settleWaiters(entry);
            return;
        }

        entry.status = "connecting";
        // After a scan, WhatsApp closes with restartRequired and expects the
        // same credentials back immediately. Waiting here makes the phone show
        // "check your connection and try again".
        const delay = code === reason.restartRequired
            ? 0
            : Math.min(30000, 1000 * (2 ** Math.min(attempt, 5)));
        entry.reconnectTimer = setTimeout(() => {
            openSocket(entry, attempt + 1).catch((error) => {
                logger.error("whatsapp", "WhatsApp reconnect failed", {
                    error: error.message,
                    userId: String(entry.userId),
                });
            });
        }, delay);
    }

    async function start({ tenantId, userId }) {
        const key = sessionKey(tenantId, userId);
        let entry = live.get(key);
        if (
            entry?.sock
            && !entry.userStopped
            && (entry.status === "connected" || entry.status === "qr" || entry.status === "connecting")
        ) {
            return publicState(entry);
        }
        if (entry?.starting) return entry.starting;

        if (!entry) {
            entry = {
                tenantId,
                userId,
                status: "connecting",
                qr: null,
                phone: null,
                sock: null,
                waiters: [],
                generation: 0,
                userStopped: false,
                sendQueue: Promise.resolve(),
                jidCache: new Map(),
            };
            live.set(key, entry);
        } else {
            entry.userStopped = false;
            if (!entry.waiters) entry.waiters = [];
            if (!entry.sendQueue) entry.sendQueue = Promise.resolve();
            if (!entry.jidCache) entry.jidCache = new Map();
        }

        entry.starting = openSocket(entry, 0).finally(() => {
            entry.starting = null;
        });
        return entry.starting;
    }

    async function getStatus({ tenantId, userId }) {
        const entry = live.get(sessionKey(tenantId, userId));
        if (entry && entry.status !== "disconnected") return publicState(entry);
        const saved = await readSaved({ tenantId, userId });
        return publicState(entry, saved?.phone || null);
    }

    /**
     * Re-sync inbox from WhatsApp:
     * 1) Soft-reconnect so RECENT history can fire (requires correct shouldSyncHistoryMessage).
     * 2) Open a short ON_DEMAND window and fetch recent pages for known 1:1 threads.
     * Existing rows merge on externalMessageId — nothing is wiped.
     */
    async function resyncHistory({ tenantId, userId }) {
        const key = sessionKey(tenantId, userId);
        let entry = live.get(key);
        const hasCredsAlready = await hasCreds({ tenantId, userId });
        if (!hasCredsAlready) {
            throw new WhatsAppSessionError(
                NOT_CONNECTED,
                "Connect WhatsApp before re-syncing chats."
            );
        }

        if (entry) {
            if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
            entry.reconnectTimer = null;
            entry.userStopped = false;
            entry.generation = (entry.generation || 0) + 1;
            entry.lastHistoryAt = null;
            entry.lastHistoryMessages = 0;
            entry.lastHistoryChats = 0;
            entry.allowOnDemandUntil = now() + RESYNC_ON_DEMAND_MS;
            const sock = entry.sock;
            entry.sock = null;
            entry.status = "connecting";
            entry.qr = null;
            if (sock) {
                try { sock.ev?.removeAllListeners?.(); } catch { /* ignore */ }
                try { sock.end?.(undefined); } catch { /* ignore */ }
            }
        }

        await start({ tenantId, userId });
        entry = await ensureConnected({ tenantId, userId });
        entry.allowOnDemandUntil = now() + RESYNC_ON_DEMAND_MS;

        let onDemandRequested = 0;
        try {
            onDemandRequested = await requestOnDemandHistoryForKnownChats(entry);
        } catch (error) {
            logger.warn("whatsapp", "On-demand history fetch failed during resync", {
                error: error.message,
                userId: String(userId),
            });
        }

        return {
            ...publicState(entry),
            resync: {
                mode: "reconnect+on_demand",
                onDemandRequested,
                note: "WhatsApp only re-sends recent history after reconnect; very old media keys may still be missing.",
            },
        };
    }

    async function requestOnDemandHistoryForKnownChats(entry) {
        if (typeof entry.sock?.fetchMessageHistory !== "function") return 0;
        const InboxChannel = require("../../models/InboxChannel");
        const InboxConversation = require("../../models/InboxConversation");
        const channel = await runWithTenant({ tenantId: String(entry.tenantId) }, () =>
            InboxChannel.findOne({ type: "whatsapp", userId: entry.userId, status: "connected" }).select("_id").lean()
        );
        if (!channel) return 0;

        const conversations = await runWithTenant({ tenantId: String(entry.tenantId) }, () =>
            InboxConversation.find({ channelId: channel._id })
                .sort({ lastMessageAt: -1, _id: -1 })
                .limit(RESYNC_CHAT_FETCH_LIMIT)
                .select("_id contactJid contactExternalId")
                .lean()
        );

        let requested = 0;
        for (const conversation of conversations) {
            const ok = await fetchHistoryForConversation(entry, conversation);
            if (ok) {
                requested += 1;
                await sleep(250);
            }
        }
        return requested;
    }

    /**
     * Pull an older page of messages for one inbox thread (Baileys on-demand).
     * Results arrive asynchronously via messaging-history.set and merge by id.
     */
    async function syncConversationHistory({ tenantId, userId, conversationId }) {
        const entry = await ensureConnected({ tenantId, userId });
        entry.allowOnDemandUntil = now() + RESYNC_ON_DEMAND_MS;
        const InboxConversation = require("../../models/InboxConversation");
        const conversation = await runWithTenant({ tenantId: String(tenantId) }, () =>
            InboxConversation.findById(conversationId)
                .select("_id contactJid contactExternalId channelId")
                .lean()
        );
        if (!conversation) {
            throw new WhatsAppSessionError("VALIDATION_FAILED", "Conversation not found.");
        }
        const requested = await fetchHistoryForConversation(entry, conversation, 100);
        return {
            requested: Boolean(requested),
            note: requested
                ? "History pages arrive shortly via WhatsApp; the thread refreshes automatically."
                : "No local message anchor yet — use Re-sync so WhatsApp can seed this chat, then reopen it.",
        };
    }

    async function fetchHistoryForConversation(entry, conversation, count = RESYNC_HISTORY_COUNT) {
        if (typeof entry.sock?.fetchMessageHistory !== "function") return false;
        const InboxMessage = require("../../models/InboxMessage");

        // Prefer the oldest loaded message so on-demand returns the previous page
        // (closer to phone history). Fall back to newest when the thread is empty.
        const oldest = await runWithTenant({ tenantId: String(entry.tenantId) }, () =>
            InboxMessage.findOne({ conversationId: conversation._id })
                .sort({ timestamp: 1, _id: 1 })
                .select("externalMessageId direction timestamp attachments")
                .lean()
        );
        const newest = !oldest
            ? null
            : await runWithTenant({ tenantId: String(entry.tenantId) }, () =>
                InboxMessage.findOne({ conversationId: conversation._id })
                    .sort({ timestamp: -1, _id: -1 })
                    .select("externalMessageId direction timestamp attachments")
                    .lean()
            );
        const anchor = oldest?.externalMessageId ? oldest : newest;
        if (!anchor?.externalMessageId) {
            // No local anchor — cannot call on-demand API; rely on RECENT reconnect.
            return false;
        }

        // Prefer the remoteJid WhatsApp originally used on this message (LID vs PN).
        let jid = null;
        for (const att of anchor.attachments || []) {
            if (!att?.waMedia) continue;
            try {
                const parsed = typeof att.waMedia === "string" ? JSON.parse(att.waMedia) : att.waMedia;
                if (parsed?.key?.remoteJid) {
                    jid = String(parsed.key.remoteJid);
                    break;
                }
            } catch {
                /* keep falling back */
            }
        }
        if (!jid) {
            jid = resolveInboxSendJid(
                conversation.contactJid || conversation.contactPhone || conversation.contactExternalId
            );
        }
        if (!jid || /@(g\.us|broadcast|newsletter)$/.test(jid)) return false;

        const ts = anchor.timestamp ? new Date(anchor.timestamp).getTime() : Date.now();
        try {
            await entry.sock.fetchMessageHistory(
                count,
                {
                    remoteJid: jid,
                    id: String(anchor.externalMessageId),
                    fromMe: anchor.direction === "outbound",
                },
                ts
            );
            return true;
        } catch (error) {
            logger.warn("whatsapp", "fetchMessageHistory failed", {
                error: error.message,
                jid,
            });
            return false;
        }
    }

    async function logout({ tenantId, userId }) {
        const key = sessionKey(tenantId, userId);
        const entry = live.get(key);
        if (entry) {
            entry.userStopped = true;
            if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
            const sock = entry.sock;
            entry.sock = null;
            entry.status = "disconnected";
            entry.qr = null;
            entry.phone = null;
            entry.sendQueue = Promise.resolve();
            entry.jidCache?.clear?.();
            live.delete(key);
            if (sock) {
                try { sock.ev?.removeAllListeners?.(); } catch { /* ignore */ }
                try { await sock.logout?.(); } catch { /* already closed */ }
                try { sock.end?.(undefined); } catch { /* already closed */ }
            }
            settleWaiters(entry);
        }
        await clearAuth({ tenantId, userId });
        await persistStatus({ tenantId, userId, status: "disconnected", phone: null });
        notifySessionChange({ tenantId, userId, phone: null }, "disconnected");
        return { status: "disconnected", phone: null, qr: null };
    }

    async function ensureConnected({ tenantId, userId }) {
        const key = sessionKey(tenantId, userId);
        let entry = live.get(key);
        if (entry?.status === "connected" && entry.sock) return entry;

        const saved = await hasCreds({ tenantId, userId });
        if (!saved || entry?.status === "qr") throw notConnectedError();

        if (!entry?.sock || entry.status === "disconnected" || entry.userStopped) {
            await start({ tenantId, userId });
        } else if (entry.starting) {
            await entry.starting;
        }

        entry = live.get(key);
        if (!entry || entry.status === "qr") throw notConnectedError();
        if (entry.status !== "connected") {
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(notConnectedError()), connectTimeoutMs);
                entry.waiters.push({
                    resolve: () => {
                        clearTimeout(timer);
                        resolve();
                    },
                    reject: (error) => {
                        clearTimeout(timer);
                        reject(error);
                    },
                });
            });
        }

        entry = live.get(key);
        if (!entry || entry.status !== "connected" || !entry.sock) throw notConnectedError();
        return entry;
    }

    async function pace(entry, gapMs = minGapMs, { jitter = false, trackBatch = false } = {}) {
        const current = now();
        let targetGap = gapMs;
        if (jitter && maxGapMs > gapMs) {
            targetGap = gapMs + Math.floor(random() * (maxGapMs - gapMs + 1));
        }
        if (trackBatch && batchPauseEvery > 0 && batchPauseMs > 0) {
            if (!entry.lastSendAt || (current - entry.lastSendAt > 15 * 60 * 1000)) {
                entry.outboundBurstCount = 0;
            }
            entry.outboundBurstCount = (entry.outboundBurstCount || 0) + 1;
            if (entry.outboundBurstCount % batchPauseEvery === 0) {
                targetGap += batchPauseMs;
            }
        }
        const wait = (entry.lastSendAt || 0) + targetGap - current;
        if (wait > 0) await sleep(wait);
        entry.lastSendAt = now();
    }

    async function enqueueSend(entry, sendFn, gapMs = minGapMs, paceOptions = {}) {
        const prevQueue = entry.sendQueue || Promise.resolve();
        let release;
        entry.sendQueue = new Promise((resolve) => { release = resolve; });

        await prevQueue.catch(() => {});
        try {
            await pace(entry, gapMs, paceOptions);
            return await sendFn();
        } finally {
            release();
        }
    }

    async function withTypingPresence(entry, jid, fn) {
        const canSendPresence = typingDelayMs > 0 && typeof entry.sock?.sendPresenceUpdate === "function";
        if (!canSendPresence) return fn();

        try {
            await entry.sock.sendPresenceUpdate("composing", jid).catch(() => {});
            const delay = typingDelayMs + Math.floor(random() * 1300);
            if (delay > 0) await sleep(delay);
            return await fn();
        } finally {
            await entry.sock.sendPresenceUpdate("paused", jid).catch(() => {});
        }
    }

    async function sendWithTimeout(entry, jid, payload) {
        let sendTimer;
        try {
            if (!entry?.sock || entry.status !== "connected") throw notConnectedError();
            const startedAt = Date.now();
            const sending = withTypingPresence(entry, jid, () => entry.sock.sendMessage(jid, payload));
            const result = await Promise.race([
                sending,
                new Promise((_, reject) => {
                    sendTimer = setTimeout(() => {
                        // The send cannot be cancelled and may still go out, so record how it ends.
                        const logEnd = (outcome, error) => logger.warn("whatsapp", "Timed-out WhatsApp send finished late", {
                            userId: String(entry.userId),
                            outcome,
                            error: error?.message || null,
                            durationMs: Date.now() - startedAt,
                        });
                        sending.then(
                            (late) => logEnd(late?.key?.id ? "sent" : "unconfirmed"),
                            (error) => logEnd("failed", error)
                        );
                        reject(new WhatsAppSessionError("WHATSAPP_TIMEOUT", ERROR_CODES.WHATSAPP_TIMEOUT.message));
                    }, sendTimeoutMs);
                }),
            ]);
            const messageId = result?.key?.id || null;
            // Baileys can resolve without a key when the socket is half-dead; never
            // treat that as a successful inbox send.
            if (!messageId) {
                throw new WhatsAppSessionError(
                    SEND_FAILED,
                    "WhatsApp did not confirm the message was sent. Reconnect WhatsApp and try again."
                );
            }
            return { status: "sent", messageId };
        } finally {
            if (sendTimer) clearTimeout(sendTimer);
        }
    }

    async function resolveRecipient(entry, phone) {
        const jid = toWhatsAppJid(phone);
        if (!jid) {
            throw new WhatsAppSessionError(
                "VALIDATION_FAILED",
                "This phone number is not valid for WhatsApp"
            );
        }
        if (!entry.jidCache) entry.jidCache = new Map();
        const cached = entry.jidCache.get(jid);
        if (cached && (now() - cached.timestamp < JID_CACHE_TTL_MS)) {
            return cached.jid;
        }

        const listed = await entry.sock.onWhatsApp(jid);
        const match = (listed || []).find((row) => row.exists && row.jid);
        if (!match) {
            throw new WhatsAppSessionError(
                NOT_ON_WHATSAPP,
                "This phone number is not registered on WhatsApp."
            );
        }

        if (entry.jidCache.size >= MAX_JID_CACHE_SIZE) {
            const oldestKey = entry.jidCache.keys().next().value;
            entry.jidCache.delete(oldestKey);
        }
        entry.jidCache.set(jid, { jid: match.jid, timestamp: now() });
        return match.jid;
    }

    async function sendText({ tenantId, userId, phone, text }) {
        const entry = await ensureConnected({ tenantId, userId });
        return enqueueSend(entry, async () => {
            const jid = await resolveRecipient(entry, phone);
            return sendWithTimeout(entry, jid, { text });
        }, minGapMs, { jitter: true, trackBatch: true });
    }

    /**
     * Reply to a contact that already wrote to us (inbox). `to` should be the
     * conversation's contactJid when known (LID or PN). We deliberately do NOT
     * call onWhatsApp here — Baileys USync often false-negatives real chats.
     */
    async function sendReply({ tenantId, userId, to, text }) {
        const entry = await ensureConnected({ tenantId, userId });
        const jid = resolveInboxSendJid(to);
        if (!jid) {
            throw new WhatsAppSessionError(
                "VALIDATION_FAILED",
                "This conversation has no usable WhatsApp address. Wait for the contact to message again, then reply."
            );
        }
        return enqueueSend(entry, async () => {
            return sendWithTimeout(entry, jid, { text });
        }, replyGapMs);
    }

    async function sendImage({ tenantId, userId, phone, image, caption, mimetype }) {
        const entry = await ensureConnected({ tenantId, userId });
        return enqueueSend(entry, async () => {
            const jid = await resolveRecipient(entry, phone);
            return sendWithTimeout(
                entry,
                jid,
                {
                    image,
                    ...(mimetype ? { mimetype } : {}),
                    ...(caption ? { caption } : {}),
                }
            );
        }, minGapMs, { jitter: true, trackBatch: true });
    }

    /**
     * Inbox image reply — same JID rules as sendReply (prefer @lid / contactJid;
     * never onWhatsApp USync, which false-negatives real 1:1 chats).
     */
    async function sendReplyImage({ tenantId, userId, to, image, caption, mimetype }) {
        const entry = await ensureConnected({ tenantId, userId });
        const jid = resolveInboxSendJid(to);
        if (!jid) {
            throw new WhatsAppSessionError(
                "VALIDATION_FAILED",
                "This conversation has no usable WhatsApp address. Wait for the contact to message again, then reply."
            );
        }
        return enqueueSend(entry, async () => {
            return sendWithTimeout(
                entry,
                jid,
                {
                    image,
                    ...(mimetype ? { mimetype } : {}),
                    ...(caption ? { caption } : {}),
                }
            );
        }, replyGapMs);
    }

    /**
     * Inbox document reply (pdf and other binary docs). Same JID rules as sendReply.
     */
    async function sendReplyDocument({ tenantId, userId, to, document, mimetype, fileName, caption }) {
        const entry = await ensureConnected({ tenantId, userId });
        const jid = resolveInboxSendJid(to);
        if (!jid) {
            throw new WhatsAppSessionError(
                "VALIDATION_FAILED",
                "This conversation has no usable WhatsApp address. Wait for the contact to message again, then reply."
            );
        }
        return enqueueSend(entry, async () => {
            return sendWithTimeout(
                entry,
                jid,
                {
                    document,
                    mimetype: mimetype || "application/octet-stream",
                    fileName: fileName || "document",
                    ...(caption ? { caption } : {}),
                }
            );
        }, replyGapMs);
    }

    /**
     * Inbox voice note / audio reply. `ptt: true` renders as a WhatsApp voice bubble.
     */
    async function sendReplyAudio({ tenantId, userId, to, audio, mimetype, ptt = true }) {
        const entry = await ensureConnected({ tenantId, userId });
        const jid = resolveInboxSendJid(to);
        if (!jid) {
            throw new WhatsAppSessionError(
                "VALIDATION_FAILED",
                "This conversation has no usable WhatsApp address. Wait for the contact to message again, then reply."
            );
        }
        return enqueueSend(entry, async () => {
            return sendWithTimeout(
                entry,
                jid,
                {
                    audio,
                    mimetype: mimetype || "audio/ogg; codecs=opus",
                    ptt: Boolean(ptt),
                }
            );
        }, replyGapMs);
    }

    /**
     * Confirm a phone is on WhatsApp (used when starting a chat without a first message).
     */
    async function resolveWhatsAppRecipient({ tenantId, userId, phone }) {
        const entry = await ensureConnected({ tenantId, userId });
        return resolveRecipient(entry, phone);
    }

    /**
     * Mark inbound WhatsApp messages as read on the linked device (blue ticks for contact).
     */
    async function readMessages({ tenantId, userId, keys }) {
        const entry = await ensureConnected({ tenantId, userId });
        if (typeof entry.sock?.readMessages !== "function") {
            return { read: 0 };
        }
        const payload = (Array.isArray(keys) ? keys : [])
            .filter((key) => key?.id && key?.remoteJid)
            .map((key) => ({
                remoteJid: String(key.remoteJid),
                id: String(key.id),
                fromMe: Boolean(key.fromMe),
            }));
        if (!payload.length) return { read: 0 };
        try {
            await entry.sock.readMessages(payload);
            return { read: payload.length };
        } catch (error) {
            logger.warn("whatsapp", "readMessages failed", {
                error: error?.message || String(error),
                userId: String(userId),
                count: payload.length,
            });
            return { read: 0, error: error?.message || String(error) };
        }
    }

    /**
     * Pull decrypted bytes for a revived waMedia payload.
     * Prefers downloadContentFromMessage (works with directPath-only after we
     * synthesize url). Falls back to downloadMediaMessage.
     */
    async function downloadRevivedMedia(entry, message) {
        const content = message?.message || {};
        let mediaType = null;
        let media = null;
        for (const key of MEDIA_CONTENT_KEYS) {
            if (content[key]) {
                mediaType = key.replace("Message", "");
                media = content[key];
                break;
            }
        }
        if (media && typeof entry.downloadContentFromMessage === "function") {
            const readAll = async () => {
                const stream = await entry.downloadContentFromMessage(
                    {
                        mediaKey: media.mediaKey,
                        directPath: media.directPath,
                        url: media.url,
                    },
                    mediaType,
                    {}
                );
                const chunks = [];
                for await (const chunk of stream) chunks.push(chunk);
                return Buffer.concat(chunks);
            };
            return withTimeout(
                readAll(),
                mediaDownloadTimeoutMs,
                "WhatsApp media download timed out. Try again shortly."
            );
        }
        if (typeof entry.downloadMediaMessage !== "function") {
            throw new WhatsAppSessionError(
                SEND_FAILED,
                "WhatsApp media download is unavailable. Reconnect WhatsApp and try again."
            );
        }
        // Baileys checks error.status, but Boom uses output.statusCode — so its
        // built-in reupload never fires. We retry ourselves below.
        // Do not pass reuploadRequest here — unbounded updateMediaMessage hangs
        // the process; downloadInboxMedia owns a timed reupload instead.
        return withTimeout(
            entry.downloadMediaMessage(message, "buffer", {}, {
                logger: entry.baileysLogger || { info() {}, debug() {}, warn() {}, error() {}, child() { return this; } },
            }),
            mediaDownloadTimeoutMs,
            "WhatsApp media download timed out. Try again shortly."
        );
    }

    /**
     * On-demand download of inbox media via the linked Baileys session.
     * Requires a connected session; CDN links may expire for very old messages.
     */
    async function downloadInboxMedia({ tenantId, userId, waMedia, allowReupload = true }) {
        return withMediaDownloadSlot(async () => {
            const entry = await ensureConnected({ tenantId, userId });
            if (!entry.BufferJSON) {
                throw new WhatsAppSessionError(
                    SEND_FAILED,
                    "WhatsApp media download is unavailable. Reconnect WhatsApp and try again."
                );
            }
            let raw = reviveWaMedia(waMedia, entry.BufferJSON);
            if (!raw?.message) {
                throw new WhatsAppSessionError(
                    "VALIDATION_FAILED",
                    "This message has no playable WhatsApp media."
                );
            }

            const toBuffer = (value) => {
                if (Buffer.isBuffer(value)) return value;
                if (value instanceof Uint8Array) return Buffer.from(value);
                return null;
            };

            let buffer;
            try {
                buffer = toBuffer(await downloadRevivedMedia(entry, raw));
            } catch (error) {
                const status = mediaErrorStatus(error);
                // Fresh CDN misses and expired objects — ask the phone to re-upload.
                const canReupload = allowReupload
                    && (status == null || status === 403 || status === 404 || status === 410);
                if (canReupload && typeof entry.sock?.updateMediaMessage === "function") {
                    try {
                        logger.info("whatsapp", "Requesting WhatsApp media reupload", {
                            status,
                            messageId: raw?.key?.id || null,
                        });
                        const refreshed = await withTimeout(
                            entry.sock.updateMediaMessage(raw),
                            mediaReuploadTimeoutMs,
                            "WhatsApp media reupload timed out. Open WhatsApp on the phone and try again."
                        );
                        if (refreshed?.message) {
                            // Persist refreshed CDN fields onto the in-memory payload and retry.
                            raw = reviveWaMedia(
                                JSON.stringify(refreshed, entry.BufferJSON.replacer),
                                entry.BufferJSON
                            ) || refreshed;
                            buffer = toBuffer(await downloadRevivedMedia(entry, raw));
                        }
                    } catch (reuploadError) {
                        throw new WhatsAppSessionError(
                            SEND_FAILED,
                            reuploadError?.message
                                || error?.message
                                || "Could not download this WhatsApp media. The file may have expired."
                        );
                    }
                }
                if (!buffer) {
                    throw new WhatsAppSessionError(
                        SEND_FAILED,
                        error?.message || "Could not download this WhatsApp media. The file may have expired."
                    );
                }
            }
            if (!buffer || !buffer.length) {
                throw new WhatsAppSessionError(SEND_FAILED, "Could not download this WhatsApp media.");
            }
            return buffer;
        });
    }

    async function restoreConnected() {
        const rows = await listConnected();
        for (let i = 0; i < rows.length; i += RESTORE_CONCURRENCY) {
            const batch = rows.slice(i, i + RESTORE_CONCURRENCY);
            await Promise.all(batch.map((row) =>
                start({
                    tenantId: String(row.tenantId),
                    userId: String(row.userId),
                }).catch((error) => {
                    logger.error("whatsapp", "Could not restore WhatsApp session", {
                        error: error.message,
                        userId: String(row.userId),
                    });
                })
            ));
        }
    }

    return {
        start,
        getStatus,
        logout,
        sendText,
        sendReply,
        sendImage,
        sendReplyImage,
        sendReplyDocument,
        sendReplyAudio,
        resolveWhatsAppRecipient,
        readMessages,
        downloadInboxMedia,
        resyncHistory,
        syncConversationHistory,
        restoreConnected,
    };
}

async function defaultPersistStatus({ tenantId, userId, status, phone, lastConnectedAt }) {
    const update = { status, userId };
    if (phone !== undefined) update.phone = phone;
    if (lastConnectedAt) update.lastConnectedAt = lastConnectedAt;
    await runWithTenant({ tenantId: String(tenantId) }, async () =>
        WhatsAppSession.findOneAndUpdate(
            { userId },
            { $set: { ...update, tenantId } },
            { upsert: true }
        )
    );
}

async function readSaved({ tenantId, userId }) {
    return runWithTenant({ tenantId: String(tenantId) }, async () =>
        WhatsAppSession.findOne({ userId }).select("phone status").lean()
    );
}

async function defaultListConnected() {
    return runAsPlatform(async () =>
        WhatsAppSession.find({ status: "connected" }).select("tenantId userId").lean()
    );
}

// The shared inbox listens to the live sessions. Required lazily so the inbox
// models and services load only when a message or status change arrives.
const sessions = createSessionManager({
    onInbound: (args) => require("../inbox/whatsappInbound").handleWhatsAppInbound(args),
    onSessionChange: (args) => require("../inbox/channelService").syncWhatsAppSession(args),
    onMessageStatus: (args) => require("../inbox/inboxService").updateMessageStatusByExternalId(args),
});

module.exports = {
    createSessionManager,
    WhatsAppSessionError,
    startSession: (args) => sessions.start(args),
    getSessionStatus: (args) => sessions.getStatus(args),
    logoutSession: (args) => sessions.logout(args),
    sendText: (args) => sessions.sendText(args),
    sendReply: (args) => sessions.sendReply(args),
    sendImage: (args) => sessions.sendImage(args),
    sendReplyImage: (args) => sessions.sendReplyImage(args),
    sendReplyDocument: (args) => sessions.sendReplyDocument(args),
    sendReplyAudio: (args) => sessions.sendReplyAudio(args),
    resolveWhatsAppRecipient: (args) => sessions.resolveWhatsAppRecipient(args),
    readMessages: (args) => sessions.readMessages(args),
    downloadInboxMedia: (args) => sessions.downloadInboxMedia(args),
    resyncHistory: (args) => sessions.resyncHistory(args),
    syncConversationHistory: (args) => sessions.syncConversationHistory(args),
    restoreConnectedSessions: () => sessions.restoreConnected(),
};

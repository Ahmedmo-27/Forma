const mongoose = require("mongoose");
const { AppError, ValidationError, NotFoundError } = require("../utils/errors");
const { parsePagination, buildPagination } = require("../utils/pagination");
const { writeAudit } = require("../utils/audit");
const { invalidateTenantCache } = require("../utils/cacheInvalidator");
const { assertMonthlyAllowance, incrementCachedAllowance } = require("../utils/whatsappTracking");
const { detectMimeFromBuffer, IMAGE_ONLY, INBOX_MEDIA_TYPES } = require("../utils/fileMagic");
const {
    getCachedMedia,
    setCachedMedia,
    clearCachedMedia,
    responseContentType,
    preparePlayableAudio,
    isPlayableAudioBuffer,
} = require("../services/inbox/mediaProxy");
const { subscribe: subscribeInboxEvents } = require("../services/inbox/inboxEvents");
const InboxMessage = require("../models/InboxMessage");
const InboxChannel = require("../models/InboxChannel");
const inboxService = require("../services/inbox/inboxService");
const channelService = require("../services/inbox/channelService");
const channelDispatcher = require("../services/inbox/channelDispatcher");

const CHANNEL_TYPES = ["whatsapp"];
const STATUSES = ["open", "done", "snoozed"];
const DOC_MIMES = new Set([
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "text/plain",
]);
const AUDIO_MIMES = new Set([
    "audio/ogg",
    "audio/mpeg",
    "audio/mp4",
    "audio/webm",
    "audio/wav",
    "audio/x-wav",
]);
const isId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

function tenantIdOf(req) {
    const tenantId = req.user?.tenantId;
    if (!tenantId) throw new AppError("VALIDATION_FAILED", "No tenant context associated with this user");
    return tenantId;
}

/** Read list filters from the query string. Unknown values are rejected, not ignored. */
function readFilters(query) {
    const filters = {};
    if (query.channelType !== undefined) {
        if (!CHANNEL_TYPES.includes(query.channelType)) throw new ValidationError("Unknown channel type.");
        filters.channelType = query.channelType;
    }
    if (query.channelId !== undefined) {
        if (!isId(query.channelId)) throw new ValidationError("Invalid channel id.");
        filters.channelId = query.channelId;
    }
    if (query.status !== undefined) {
        if (!STATUSES.includes(query.status)) throw new ValidationError("Unknown status.");
        filters.status = query.status;
    }
    if (query.assignedTo !== undefined) {
        if (!["me", "unassigned"].includes(query.assignedTo) && !isId(query.assignedTo)) {
            throw new ValidationError("Invalid assignee.");
        }
        filters.assignedTo = query.assignedTo;
    }
    if (query.unread === "true") filters.unread = true;
    if (typeof query.search === "string" && query.search.trim()) {
        filters.search = query.search.trim().slice(0, 80);
    }
    return filters;
}

async function auditWhatsAppSend(req, conversation, kind) {
    await writeAudit({
        action: "whatsapp_message_sent",
        actor: req.user.id,
        actorRole: req.user.role,
        targetType: "other",
        targetId: String(conversation._id),
        meta: { source: "inbox", channelType: conversation.channelType || "whatsapp", kind },
        req,
    });
}

const listConversations = async (req, res, next) => {
    try {
        tenantIdOf(req);
        const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 30, maxLimit: 100 });
        const { total, items } = await inboxService.listConversations({
            filters: readFilters(req.query),
            userId: req.user.id,
            skip,
            limit,
        });
        res.status(200).json({ conversations: items, pagination: buildPagination(page, limit, total) });
    } catch (error) {
        next(error);
    }
};

const getMessages = async (req, res, next) => {
    try {
        tenantIdOf(req);
        const requested = parseInt(req.query.limit, 10);
        // Matches the inbox UI "Load earlier" window expansion (50 at a time).
        const limit = Math.min(500, Math.max(1, Number.isFinite(requested) ? requested : 50));
        const result = await inboxService.getMessages({
            conversationId: req.params.id,
            before: typeof req.query.before === "string" ? req.query.before : undefined,
            limit,
            userId: req.user.id,
        });
        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

const sendReply = async (req, res, next) => {
    try {
        const tenantId = tenantIdOf(req);
        const conversation = await inboxService.getConversationOrThrow(req.params.id, { userId: req.user.id });
        const isWhatsApp = conversation.channelType === "whatsapp";
        // WhatsApp replies count toward the gym's monthly message allowance.
        if (isWhatsApp) await assertMonthlyAllowance(req);

        const { text } = req.body;
        const result = await channelDispatcher.sendReply({
            conversation,
            text,
            tenantId,
            expectedUserId: req.user.id,
        });
        const message = await inboxService.recordOutbound({
            conversation,
            text,
            userId: req.user.id,
            externalMessageId: result.externalMessageId,
        });

        if (isWhatsApp) {
            incrementCachedAllowance(tenantId);
            invalidateTenantCache(tenantId, "tenant");
            await auditWhatsAppSend(req, conversation, "text");
        }

        res.status(201).json({ message });
    } catch (error) {
        next(error);
    }
};

/**
 * Attach an image from the staff PC/gallery and send it on the conversation
 * channel. Bytes stay in memory for this request only — not copied to R2.
 */
const sendImageReply = async (req, res, next) => {
    try {
        if (!req.file?.buffer) {
            throw new AppError("UPLOAD_INVALID_TYPE", "Choose an image to send.");
        }
        const mime = detectMimeFromBuffer(req.file.buffer);
        if (!mime || !IMAGE_ONLY.has(mime)) {
            throw new AppError("UPLOAD_INVALID_TYPE", "Inbox image must be a png, jpeg, or webp.");
        }

        const tenantId = tenantIdOf(req);
        const conversation = await inboxService.getConversationOrThrow(req.params.id, { userId: req.user.id });
        if (conversation.channelType !== "whatsapp") {
            throw new ValidationError("Image replies are only supported on WhatsApp conversations.");
        }
        await assertMonthlyAllowance(req);

        const caption = typeof req.body?.caption === "string"
            ? req.body.caption.trim().slice(0, 4000)
            : "";

        const result = await channelDispatcher.sendImageReply({
            conversation,
            image: req.file.buffer,
            caption: caption || undefined,
            mimetype: mime,
            tenantId,
            expectedUserId: req.user.id,
        });

        const message = await inboxService.recordOutbound({
            conversation,
            text: caption,
            userId: req.user.id,
            externalMessageId: result.externalMessageId,
            attachments: [{
                type: "image",
                mimeType: mime,
                name: req.file.originalname || null,
            }],
        });

        incrementCachedAllowance(tenantId);
        invalidateTenantCache(tenantId, "tenant");
        await auditWhatsAppSend(req, conversation, "image");

        res.status(201).json({ message });
    } catch (error) {
        next(error);
    }
};

/**
 * Attach a document (pdf etc.) and send on WhatsApp. No R2 copy.
 */
const sendDocumentReply = async (req, res, next) => {
    try {
        if (!req.file?.buffer) {
            throw new AppError("UPLOAD_INVALID_TYPE", "Choose a document to send.");
        }
        const detected = detectMimeFromBuffer(req.file.buffer);
        const declared = String(req.file.mimetype || "").split(";")[0].trim().toLowerCase();
        const mime = (detected && (DOC_MIMES.has(detected) || INBOX_MEDIA_TYPES.has(detected)))
            ? detected
            : (DOC_MIMES.has(declared) ? declared : null);
        if (!mime || (!DOC_MIMES.has(mime) && mime !== "application/pdf")) {
            throw new AppError("UPLOAD_INVALID_TYPE", "Inbox documents must be pdf (or a common office document).");
        }

        const tenantId = tenantIdOf(req);
        const conversation = await inboxService.getConversationOrThrow(req.params.id, { userId: req.user.id });
        if (conversation.channelType !== "whatsapp") {
            throw new ValidationError("Document replies are only supported on WhatsApp conversations.");
        }
        await assertMonthlyAllowance(req);

        const caption = typeof req.body?.caption === "string"
            ? req.body.caption.trim().slice(0, 4000)
            : "";
        const fileName = String(req.file.originalname || "document.pdf").slice(0, 200);

        const result = await channelDispatcher.sendDocumentReply({
            conversation,
            document: req.file.buffer,
            mimetype: mime,
            fileName,
            caption: caption || undefined,
            tenantId,
            expectedUserId: req.user.id,
        });

        const message = await inboxService.recordOutbound({
            conversation,
            text: caption,
            userId: req.user.id,
            externalMessageId: result.externalMessageId,
            attachments: [{
                type: "document",
                mimeType: mime,
                name: fileName,
            }],
        });

        incrementCachedAllowance(tenantId);
        invalidateTenantCache(tenantId, "tenant");
        await auditWhatsAppSend(req, conversation, "document");

        res.status(201).json({ message });
    } catch (error) {
        next(error);
    }
};

/**
 * Send a voice note / audio clip. Prefers ogg/opus for WhatsApp PTT.
 */
const sendAudioReply = async (req, res, next) => {
    try {
        if (!req.file?.buffer) {
            throw new AppError("UPLOAD_INVALID_TYPE", "Choose or record a voice note to send.");
        }
        const detected = detectMimeFromBuffer(req.file.buffer);
        const declared = String(req.file.mimetype || "").split(";")[0].trim().toLowerCase();
        let mime = detected || declared || null;
        if (mime === "video/webm" || declared === "audio/webm" || declared.startsWith("audio/webm")) {
            mime = "audio/webm";
        }
        if (!mime || (!AUDIO_MIMES.has(mime) && !String(mime).startsWith("audio/"))) {
            throw new AppError("UPLOAD_INVALID_TYPE", "Voice notes must be audio (ogg, mp3, m4a, or webm).");
        }

        const tenantId = tenantIdOf(req);
        const conversation = await inboxService.getConversationOrThrow(req.params.id, { userId: req.user.id });
        if (conversation.channelType !== "whatsapp") {
            throw new ValidationError("Voice replies are only supported on WhatsApp conversations.");
        }
        await assertMonthlyAllowance(req);

        const ptt = req.body?.ptt !== false && req.body?.ptt !== "false" && req.body?.ptt !== "0";
        const sendMime = mime.startsWith("audio/ogg")
            ? (String(req.file.mimetype || "").includes("codecs") ? req.file.mimetype : "audio/ogg; codecs=opus")
            : mime;

        const result = await channelDispatcher.sendAudioReply({
            conversation,
            audio: req.file.buffer,
            mimetype: sendMime,
            ptt,
            tenantId,
            expectedUserId: req.user.id,
        });

        const message = await inboxService.recordOutbound({
            conversation,
            text: "",
            userId: req.user.id,
            externalMessageId: result.externalMessageId,
            attachments: [{
                type: ptt ? "voice" : "audio",
                mimeType: sendMime,
                name: req.file.originalname || null,
            }],
        });

        incrementCachedAllowance(tenantId);
        invalidateTenantCache(tenantId, "tenant");
        await auditWhatsAppSend(req, conversation, ptt ? "voice" : "audio");

        res.status(201).json({ message });
    } catch (error) {
        next(error);
    }
};

/**
 * On-demand WhatsApp media proxy: downloads via the linked Baileys session and
 * streams to the client. Requires a connected channel; no cloud object store.
 */
const getMedia = async (req, res, next) => {
    try {
        const tenantId = tenantIdOf(req);
        const conversationId = req.params.id;
        const messageId = req.params.messageId;
        const index = Number.parseInt(req.params.index, 10);
        if (!isId(conversationId) || !isId(messageId) || !Number.isFinite(index) || index < 0 || index > 20) {
            throw new ValidationError("Invalid media request.");
        }

        const message = await InboxMessage.findOne({
            _id: messageId,
            conversationId,
            tenantId,
        }).select("attachments channelId conversationId").lean();
        if (!message || String(message.conversationId) !== String(conversationId)) {
            throw new NotFoundError("Message not found");
        }

        const channel = await InboxChannel.findOne({
            _id: message.channelId,
            userId: req.user.id,
        }).select("userId status").lean();
        if (!channel?.userId || String(channel.userId) !== String(req.user.id)) {
            throw new NotFoundError("Channel not found");
        }

        const fresh = req.query?.fresh === "1" || req.query?.fresh === "true"
            || req.headers["x-inbox-media-fresh"] === "1";
        if (fresh) clearCachedMedia(messageId, index);

        const cached = getCachedMedia(messageId, index);
        if (cached?.buffer) {
            res.setHeader("Content-Type", cached.mimeType || "application/octet-stream");
            res.setHeader("Accept-Ranges", "bytes");
            res.setHeader("Content-Length", String(cached.buffer.length));
            res.setHeader("X-Content-Type-Options", "nosniff");
            res.setHeader("Cache-Control", "private, max-age=60");
            return res.send(cached.buffer);
        }

        const att = message?.attachments?.[index];
        if (!att?.waMedia) {
            return res.status(404).json({
                message: "Media keys were not stored for this message. Send/receive a new voice note after reconnecting WhatsApp.",
                code: "INBOX_MEDIA_MISSING",
            });
        }

        const { downloadInboxMedia, WhatsAppSessionError } = require("../services/whatsapp/sessionManager");
        let buffer;
        try {
            buffer = await downloadInboxMedia({
                tenantId: String(tenantId),
                userId: String(channel.userId),
                waMedia: att.waMedia,
            });
        } catch (error) {
            const logger = require("../utils/logger");
            const { mediaErrorStatus } = require("../services/inbox/mediaProxy");
            const status = mediaErrorStatus(error);
            logger.warn("inbox", "WhatsApp media download failed", {
                error: error?.message || String(error),
                status,
                messageId,
                index,
                type: att?.type || null,
            });
            if (error instanceof WhatsAppSessionError) {
                const http = error.code === "WHATSAPP_NOT_CONNECTED" ? 409 : 502;
                throw new AppError(
                    error.code,
                    error.message || "Could not download WhatsApp media.",
                    http,
                    { mediaStatus: status, messageId, index }
                );
            }
            throw new AppError(
                "WHATSAPP_SEND_FAILED",
                error?.message || "Could not download WhatsApp media.",
                502,
                { mediaStatus: status, messageId, index }
            );
        }

        const isVoice = att.type === "voice" || att.type === "audio"
            || String(att.mimeType || "").startsWith("audio/");
        if (isVoice && !isPlayableAudioBuffer(buffer)) {
            const logger = require("../utils/logger");
            logger.warn("inbox", "WhatsApp audio download failed magic-byte check", {
                messageId,
                index,
                bytes: buffer?.length || 0,
            });
            throw new AppError(
                "WHATSAPP_SEND_FAILED",
                "Downloaded voice note was not valid audio. Tap Retry, or open WhatsApp on the phone so media can re-upload.",
                502,
                { messageId, index, code: "INBOX_MEDIA_INVALID" }
            );
        }

        let mime = responseContentType(buffer, att);
        if (isVoice) {
            try {
                const prepared = await preparePlayableAudio(buffer, att);
                buffer = prepared.buffer;
                mime = prepared.mimeType;
            } catch (error) {
                throw new AppError(
                    "WHATSAPP_SEND_FAILED",
                    error?.message || "Could not prepare this voice note for playback.",
                    502,
                    { messageId, index, code: "INBOX_MEDIA_INVALID" }
                );
            }
        }

        setCachedMedia(messageId, index, { buffer, mimeType: mime });

        res.setHeader("Content-Type", mime);
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Content-Length", String(buffer.length));
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, max-age=60");
        res.send(buffer);
    } catch (error) {
        next(error);
    }
};

const patchConversation = async (req, res, next) => {
    try {
        const tenantId = tenantIdOf(req);
        const before = await inboxService.getConversationOrThrow(req.params.id, { userId: req.user.id });
        const conversation = await inboxService.updateConversation({
            id: req.params.id,
            patch: req.body,
            userId: req.user.id,
        });

        // Sync WhatsApp blue ticks when staff opens / marks the thread read.
        if (req.body?.markRead && before.channelType === "whatsapp") {
            try {
                const keys = await inboxService.listUnreadInboundKeys({
                    conversationId: before._id,
                    limit: 40,
                });
                if (keys.length) {
                    await channelDispatcher.markWhatsAppRead({
                        conversation: before,
                        tenantId,
                        keys,
                        expectedUserId: req.user.id,
                    });
                    // Locally mark those inbound rows as read for consistency.
                    await InboxMessage.updateMany(
                        {
                            conversationId: before._id,
                            direction: "inbound",
                            externalMessageId: { $in: keys.map((k) => k.id) },
                            status: { $in: ["received", "delivered"] },
                        },
                        { $set: { status: "read" } }
                    );
                }
            } catch (error) {
                const logger = require("../utils/logger");
                logger.warn("inbox", "WhatsApp read sync failed", {
                    error: error?.message || String(error),
                    conversationId: String(before._id),
                });
            }
        }

        res.status(200).json({ conversation });
    } catch (error) {
        next(error);
    }
};

/**
 * Create/find a WhatsApp conversation by phone and optionally send the first message.
 */
const startConversation = async (req, res, next) => {
    try {
        const tenantId = tenantIdOf(req);
        const firstText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
        if (firstText) await assertMonthlyAllowance(req);
        const result = await inboxService.startConversationByPhone({
            phone: req.body.phone,
            text: firstText,
            channelId: req.body.channelId,
            userId: req.user.id,
            tenantId,
        });
        if (result.message) {
            incrementCachedAllowance(tenantId);
            invalidateTenantCache(tenantId, "tenant");
            await auditWhatsAppSend(req, result.conversation, "start");
        }
        res.status(result.created ? 201 : 200).json(result);
    } catch (error) {
        next(error);
    }
};

/**
 * Server-Sent Events stream for inbox updates (new message, status, conversation).
 */
const streamEvents = async (req, res, next) => {
    try {
        const tenantId = tenantIdOf(req);
        res.status(200);
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        if (typeof res.flushHeaders === "function") res.flushHeaders();

        subscribeInboxEvents({
            tenantId: String(tenantId),
            userId: String(req.user.id),
            res,
        });
    } catch (error) {
        next(error);
    }
};

const listChannels = async (req, res, next) => {
    try {
        const channels = await channelService.listChannels({
            tenantId: tenantIdOf(req),
            userId: req.user.id,
        });
        res.status(200).json({ channels });
    } catch (error) {
        next(error);
    }
};

const disconnectChannel = async (req, res, next) => {
    try {
        if (!isId(req.params.id)) throw new ValidationError("Invalid channel id.");
        const channel = await channelService.disconnectChannel({
            channelId: req.params.id,
            tenantId: tenantIdOf(req),
            userId: req.user.id,
        });
        res.status(200).json({ channel });
    } catch (error) {
        next(error);
    }
};

/**
 * Soft-reconnect linked WhatsApp sessions so recent chat history re-ingests.
 */
const resyncChats = async (req, res, next) => {
    try {
        const result = await channelService.resyncConnectedChannels({
            tenantId: tenantIdOf(req),
            userId: req.user.id,
        });
        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

/**
 * Clear all loaded conversations and messages for the current user's channels.
 */
const clearChats = async (req, res, next) => {
    try {
        const result = await inboxService.clearLoadedChats({
            tenantId: tenantIdOf(req),
            userId: req.user.id,
        });
        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

/**
 * Request an on-demand history page for one conversation (fills toward phone history).
 */
const syncConversationHistory = async (req, res, next) => {
    try {
        const tenantId = tenantIdOf(req);
        const conversation = await inboxService.getConversationOrThrow(req.params.id, { userId: req.user.id });
        if (conversation.channelType !== "whatsapp") {
            throw new ValidationError("History sync is only supported for WhatsApp conversations.");
        }
        const channel = await InboxChannel.findOne({
            _id: conversation.channelId,
            userId: req.user.id,
        }).select("userId status").lean();
        if (!channel?.userId || String(channel.userId) !== String(req.user.id)) {
            throw new NotFoundError("Channel not found");
        }
        if (channel.status !== "connected") {
            throw new AppError("INBOX_CHANNEL_NOT_CONNECTED");
        }
        const { syncConversationHistory: syncHistory, WhatsAppSessionError } = require("../services/whatsapp/sessionManager");
        let result;
        try {
            result = await syncHistory({
                tenantId: String(tenantId),
                userId: String(req.user.id),
                conversationId: String(conversation._id),
            });
        } catch (error) {
            if (error instanceof WhatsAppSessionError) {
                throw new AppError(error.code, error.message, error.code === "WHATSAPP_NOT_CONNECTED" ? 409 : 502);
            }
            throw error;
        }
        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

module.exports = {
    listConversations,
    getMessages,
    sendReply,
    sendImageReply,
    sendDocumentReply,
    sendAudioReply,
    getMedia,
    patchConversation,
    startConversation,
    streamEvents,
    listChannels,
    disconnectChannel,
    resyncChats,
    clearChats,
    syncConversationHistory,
};

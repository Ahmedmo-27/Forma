const mongoose = require("mongoose");
const { AppError, ValidationError } = require("../utils/errors");
const { parsePagination, buildPagination } = require("../utils/pagination");
const { writeAudit } = require("../utils/audit");
const { invalidateTenantCache } = require("../utils/cacheInvalidator");
const { assertMonthlyAllowance, incrementCachedAllowance } = require("../utils/whatsappTracking");
const { detectMimeFromBuffer, IMAGE_ONLY } = require("../utils/fileMagic");
const { getCachedMedia, setCachedMedia } = require("../services/inbox/mediaProxy");
const InboxMessage = require("../models/InboxMessage");
const InboxChannel = require("../models/InboxChannel");
const inboxService = require("../services/inbox/inboxService");
const channelService = require("../services/inbox/channelService");
const channelDispatcher = require("../services/inbox/channelDispatcher");

const CHANNEL_TYPES = ["whatsapp"];
const STATUSES = ["open", "done", "snoozed"];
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

const listConversations = async (req, res, next) => {
    try {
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
        const requested = parseInt(req.query.limit, 10);
        // Matches the inbox UI "Load earlier" window expansion (50 at a time).
        const limit = Math.min(500, Math.max(1, Number.isFinite(requested) ? requested : 50));
        const result = await inboxService.getMessages({
            conversationId: req.params.id,
            before: typeof req.query.before === "string" ? req.query.before : undefined,
            limit,
        });
        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

const sendReply = async (req, res, next) => {
    try {
        const tenantId = tenantIdOf(req);
        const conversation = await inboxService.getConversationOrThrow(req.params.id);
        const isWhatsApp = conversation.channelType === "whatsapp";
        // WhatsApp replies count toward the gym's monthly message allowance.
        if (isWhatsApp) await assertMonthlyAllowance(req);

        const { text } = req.body;
        const result = await channelDispatcher.sendReply({ conversation, text, tenantId });
        const message = await inboxService.recordOutbound({
            conversation,
            text,
            userId: req.user.id,
            externalMessageId: result.externalMessageId,
        });

        if (isWhatsApp) {
            incrementCachedAllowance(tenantId);
            invalidateTenantCache(tenantId, "tenant");
            await writeAudit({
                action: "whatsapp_message_sent",
                actor: req.user.id,
                actorRole: req.user.role,
                targetType: "other",
                targetId: String(conversation._id),
                meta: { source: "inbox", channelType: conversation.channelType },
                req,
            });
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
        const conversation = await inboxService.getConversationOrThrow(req.params.id);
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
        await writeAudit({
            action: "whatsapp_message_sent",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "other",
            targetId: String(conversation._id),
            meta: { source: "inbox", channelType: "whatsapp", kind: "image" },
            req,
        });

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

        const cached = getCachedMedia(messageId, index);
        if (cached?.buffer) {
            res.setHeader("Content-Type", cached.mimeType || "application/octet-stream");
            res.setHeader("X-Content-Type-Options", "nosniff");
            res.setHeader("Cache-Control", "private, max-age=60");
            return res.send(cached.buffer);
        }

        const message = await InboxMessage.findOne({
            _id: messageId,
            conversationId,
            tenantId,
        }).select("attachments channelId").lean();
        const att = message?.attachments?.[index];
        if (!att?.waMedia) {
            return res.status(404).json({ message: "Media not available for this message" });
        }

        const channel = await InboxChannel.findById(message.channelId).select("userId status").lean();
        if (!channel?.userId) {
            throw new AppError("INBOX_CHANNEL_NOT_CONNECTED");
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
            if (error instanceof WhatsAppSessionError) {
                throw new AppError(error.code, error.message, error.code === "WHATSAPP_NOT_CONNECTED" ? 409 : 502);
            }
            throw error;
        }

        const mime = detectMimeFromBuffer(buffer)
            || (att.mimeType ? String(att.mimeType).split(";")[0].trim() : null)
            || "application/octet-stream";
        setCachedMedia(messageId, index, { buffer, mimeType: mime });

        res.setHeader("Content-Type", mime);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, max-age=60");
        res.send(buffer);
    } catch (error) {
        next(error);
    }
};

const patchConversation = async (req, res, next) => {
    try {
        const conversation = await inboxService.updateConversation({ id: req.params.id, patch: req.body });
        res.status(200).json({ conversation });
    } catch (error) {
        next(error);
    }
};

const listChannels = async (req, res, next) => {
    try {
        const channels = await channelService.listChannels();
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
        });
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
    getMedia,
    patchConversation,
    listChannels,
    disconnectChannel,
    resyncChats,
};

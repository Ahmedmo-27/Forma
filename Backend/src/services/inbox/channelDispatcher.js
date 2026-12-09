const InboxChannel = require("../../models/InboxChannel");
const { AppError, NotFoundError } = require("../../utils/errors");

function statusForWhatsAppError(code) {
    if (code === "WHATSAPP_TIMEOUT" || code === "WHATSAPP_SEND_FAILED") return 502;
    if (code === "WHATSAPP_NOT_CONNECTED" || code === "INBOX_CHANNEL_NOT_CONNECTED") return 409;
    return 400;
}

function recipientOf(conversation) {
    // Prefer the live WhatsApp remoteJid (often @lid). Fall back to the
    // stable external id for older rows that predate contactJid.
    return conversation.contactJid || conversation.contactExternalId;
}

async function withWhatsAppChannel(conversation, tenantId, expectedUserId, sendFn) {
    const { WhatsAppSessionError } = require("../whatsapp/sessionManager");
    const channel = await InboxChannel.findById(conversation.channelId);
    if (expectedUserId !== undefined) {
        if (!expectedUserId || !channel?.userId || String(channel.userId) !== String(expectedUserId)) {
            throw new NotFoundError("Channel not found");
        }
    }
    if (!channel || channel.status !== "connected") throw new AppError("INBOX_CHANNEL_NOT_CONNECTED");
    if (!channel.userId) throw new AppError("INBOX_CHANNEL_NOT_CONNECTED");
    try {
        const result = await sendFn({
            channel,
            to: recipientOf(conversation),
            tenantId: String(tenantId),
            userId: String(channel.userId),
        });
        if (!result?.messageId) {
            throw new AppError(
                "WHATSAPP_SEND_FAILED",
                "WhatsApp did not confirm the message was sent. Reconnect WhatsApp and try again.",
                502
            );
        }
        return { externalMessageId: result.messageId };
    } catch (error) {
        if (error instanceof AppError) throw error;
        if (error instanceof WhatsAppSessionError) {
            throw new AppError(error.code, error.message, statusForWhatsAppError(error.code));
        }
        throw error;
    }
}

/**
 * Send a staff reply on the conversation's own channel. Returns the channel's
 * message id so an echo can be matched to what we already stored.
 */
async function sendReply({ conversation, text, tenantId, expectedUserId }) {
    const { sendReply: sendWhatsAppReply } = require("../whatsapp/sessionManager");
    return withWhatsAppChannel(conversation, tenantId, expectedUserId, ({ to, tenantId: tid, userId }) =>
        sendWhatsAppReply({ tenantId: tid, userId, to, text })
    );
}

/**
 * Send an image reply on the conversation channel (inbox compose attach).
 */
async function sendImageReply({ conversation, image, caption, mimetype, tenantId, expectedUserId }) {
    const { sendReplyImage } = require("../whatsapp/sessionManager");
    return withWhatsAppChannel(conversation, tenantId, expectedUserId, ({ to, tenantId: tid, userId }) =>
        sendReplyImage({
            tenantId: tid,
            userId,
            to,
            image,
            caption,
            mimetype,
        })
    );
}

/**
 * Send a document reply (pdf etc.) on the conversation channel.
 */
async function sendDocumentReply({ conversation, document, mimetype, fileName, caption, tenantId, expectedUserId }) {
    const { sendReplyDocument } = require("../whatsapp/sessionManager");
    return withWhatsAppChannel(conversation, tenantId, expectedUserId, ({ to, tenantId: tid, userId }) =>
        sendReplyDocument({
            tenantId: tid,
            userId,
            to,
            document,
            mimetype,
            fileName,
            caption,
        })
    );
}

/**
 * Send a voice note / audio reply on the conversation channel.
 */
async function sendAudioReply({ conversation, audio, mimetype, ptt = true, tenantId, expectedUserId }) {
    const { sendReplyAudio } = require("../whatsapp/sessionManager");
    return withWhatsAppChannel(conversation, tenantId, expectedUserId, ({ to, tenantId: tid, userId }) =>
        sendReplyAudio({
            tenantId: tid,
            userId,
            to,
            audio,
            mimetype,
            ptt,
        })
    );
}

/**
 * Mark unread inbound WhatsApp messages as read on the linked device.
 */
async function markWhatsAppRead({ conversation, tenantId, keys, expectedUserId }) {
    const { readMessages, WhatsAppSessionError } = require("../whatsapp/sessionManager");
    const channel = await InboxChannel.findById(conversation.channelId).select("userId status").lean();
    if (expectedUserId !== undefined) {
        if (!expectedUserId || !channel?.userId || String(channel.userId) !== String(expectedUserId)) {
            throw new NotFoundError("Channel not found");
        }
    }
    if (!channel?.userId || channel.status !== "connected") return { read: 0 };
    const resolved = (keys || []).map((key) => {
        if (key.remoteJid) return key;
        const jid = recipientOf(conversation);
        return jid ? { ...key, remoteJid: jid } : null;
    }).filter(Boolean);
    if (!resolved.length) return { read: 0 };
    try {
        return await readMessages({
            tenantId: String(tenantId),
            userId: String(channel.userId),
            keys: resolved,
        });
    } catch (error) {
        if (error instanceof WhatsAppSessionError) {
            return { read: 0, error: error.message };
        }
        throw error;
    }
}

module.exports = {
    sendReply,
    sendImageReply,
    sendDocumentReply,
    sendAudioReply,
    markWhatsAppRead,
};

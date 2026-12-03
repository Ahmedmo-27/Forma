const InboxChannel = require("../../models/InboxChannel");
const { AppError } = require("../../utils/errors");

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

async function withWhatsAppChannel(conversation, tenantId, sendFn) {
    const { WhatsAppSessionError } = require("../whatsapp/sessionManager");
    const channel = await InboxChannel.findById(conversation.channelId);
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
async function sendReply({ conversation, text, tenantId }) {
    const { sendReply: sendWhatsAppReply } = require("../whatsapp/sessionManager");
    return withWhatsAppChannel(conversation, tenantId, ({ to, tenantId: tid, userId }) =>
        sendWhatsAppReply({ tenantId: tid, userId, to, text })
    );
}

/**
 * Send an image reply on the conversation channel (inbox compose attach).
 */
async function sendImageReply({ conversation, image, caption, mimetype, tenantId }) {
    const { sendReplyImage } = require("../whatsapp/sessionManager");
    return withWhatsAppChannel(conversation, tenantId, ({ to, tenantId: tid, userId }) =>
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

module.exports = {
    sendReply,
    sendImageReply,
};

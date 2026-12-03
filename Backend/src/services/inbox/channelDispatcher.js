const InboxChannel = require("../../models/InboxChannel");
const { AppError } = require("../../utils/errors");

function statusForWhatsAppError(code) {
    if (code === "WHATSAPP_TIMEOUT" || code === "WHATSAPP_SEND_FAILED") return 502;
    if (code === "WHATSAPP_NOT_CONNECTED" || code === "INBOX_CHANNEL_NOT_CONNECTED") return 409;
    return 400;
}

async function sendWhatsApp({ channel, conversation, text, tenantId }) {
    const { sendReply, WhatsAppSessionError } = require("../whatsapp/sessionManager");
    if (!channel.userId) throw new AppError("INBOX_CHANNEL_NOT_CONNECTED");
    try {
        // ensureConnected inside sendReply restores a linked session after restart.
        const result = await sendReply({
            tenantId: String(tenantId),
            userId: String(channel.userId),
            to: conversation.contactExternalId,
            text,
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
    const channel = await InboxChannel.findById(conversation.channelId);
    if (!channel || channel.status !== "connected") throw new AppError("INBOX_CHANNEL_NOT_CONNECTED");
    return sendWhatsApp({ channel, conversation, text, tenantId });
}

module.exports = {
    sendReply,
};

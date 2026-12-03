const { ensureWhatsAppChannel } = require("./channelService");
const { ingestMessage } = require("./inboxService");
const { syncChatsInTenant } = require("./chatSync");

/**
 * Entry point for the Baileys session manager. `phone` is the number linked to
 * the socket that received the message, which identifies the inbox channel.
 */
async function handleWhatsAppInbound({ tenantId, userId, phone, message, history = false }) {
    if (!phone || !message) return null;
    const channel = await ensureWhatsAppChannel({ tenantId, userId, phone });
    if (!channel) return null;

    return ingestMessage({
        channel,
        contactExternalId: message.contactExternalId,
        contactJid: message.contactJid || null,
        contactPhone: message.contactPhone || null,
        contactName: message.pushName,
        direction: message.fromMe ? "outbound" : "inbound",
        text: message.text,
        attachments: message.attachments,
        externalMessageId: message.messageId,
        timestamp: message.timestamp,
        // History reconnects must not flood unread badges.
        countUnread: !history && !message.fromMe,
    });
}

/** Upsert 1:1 chat rows from Baileys history / chats.upsert (no unread bumps). */
async function handleWhatsAppChatSync({ tenantId, userId, phone, chats, contacts }) {
    if (!phone) return null;
    const channel = await ensureWhatsAppChannel({ tenantId, userId, phone });
    if (!channel) return null;
    return syncChatsInTenant({ channel, chats, contacts });
}

module.exports = { handleWhatsAppInbound, handleWhatsAppChatSync };

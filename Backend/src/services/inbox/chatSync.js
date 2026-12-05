const { phoneFromJid } = require("../whatsapp/phone");
const { runWithTenant } = require("../../context/tenantContext");
const InboxConversation = require("../../models/InboxConversation");
const logger = require("../../utils/logger");

const IGNORED_CHAT_JID = /@(g\.us|broadcast|newsletter)$|^status@broadcast$/i;

function contactNameFromMaps(jid, phone, contactsById) {
    for (const key of [jid, phone, phone ? `${phone}@s.whatsapp.net` : null]) {
        if (!key) continue;
        const row = contactsById.get(String(key));
        if (!row) continue;
        const name = row.name || row.notify || row.verifiedName || row.verifiedBizName || "";
        if (name) return String(name).slice(0, 160);
    }
    return "";
}

function chatTimestampMs(chat) {
    const raw = chat?.conversationTimestamp
        ?? chat?.lastMessageRecvTimestamp
        ?? chat?.timestamp
        ?? null;
    if (raw == null) return null;
    const num = typeof raw?.toNumber === "function" ? raw.toNumber() : Number(raw);
    if (!Number.isFinite(num) || num <= 0) return null;
    // Baileys may send seconds or ms.
    return num < 1e12 ? num * 1000 : num;
}

/**
 * Upsert 1:1 WhatsApp chats into InboxConversation so the list reflects recent
 * activity even when message payloads are sparse or media-stripped.
 */
async function upsertChatsFromWhatsApp({ channel, chats, contacts }) {
    if (!channel?._id || !Array.isArray(chats) || !chats.length) {
        return { upserted: 0 };
    }

    const contactsById = new Map();
    for (const contact of contacts || []) {
        if (contact?.id) contactsById.set(String(contact.id), contact);
    }

    let upserted = 0;
    for (const chat of chats) {
        const jid = String(chat?.id || "").trim();
        if (!jid || IGNORED_CHAT_JID.test(jid)) continue;

        const phone = phoneFromJid(jid) || phoneFromJid(chat.pnJid) || null;
        const contactExternalId = phone || jid;
        const contactName = contactNameFromMaps(jid, phone, contactsById)
            || String(chat.name || chat.displayName || chat.notify || "").slice(0, 160);
        const lastMessageAt = chatTimestampMs(chat);

        const set = {
            channelType: channel.type,
            contactJid: jid.slice(0, 200),
        };
        if (phone) set.contactPhone = String(phone).slice(0, 32);
        if (contactName) set.contactName = contactName;

        // $max and $setOnInsert cannot both touch lastMessageAt (Mongo path conflict).
        // Prefer $max when we have a timestamp; it also applies on upsert insert.
        const update = {
            $set: set,
            $setOnInsert: {
                tenantId: channel.tenantId,
                channelId: channel._id,
                contactExternalId,
                status: "open",
                unreadCount: 0,
                lastMessageText: "",
                lastMessageDirection: null,
            },
        };
        if (lastMessageAt) {
            update.$max = { lastMessageAt: new Date(lastMessageAt) };
        } else {
            update.$setOnInsert.lastMessageAt = new Date();
        }

        try {
            await InboxConversation.findOneAndUpdate(
                { channelId: channel._id, contactExternalId },
                update,
                { upsert: true, new: true, setDefaultsOnInsert: true }
            );
            // Prefer phone id when we learn it for a LID-only row.
            if (phone && contactExternalId === phone && jid.endsWith("@lid")) {
                // no-op: contactExternalId already phone
            } else if (phone && contactExternalId !== phone) {
                // Try folding LID row into phone row via existing merge path on next message.
            }
            upserted += 1;
        } catch (error) {
            if (error?.code === 11000) {
                // Unique race — apply timestamp/name onto the winning row.
                const winner = await InboxConversation.findOne({
                    channelId: channel._id,
                    contactExternalId: { $in: [contactExternalId, phone, jid].filter(Boolean) },
                });
                if (winner) {
                    const patch = {};
                    if (contactName && !winner.contactName) patch.contactName = contactName;
                    if (jid) patch.contactJid = jid.slice(0, 200);
                    if (phone) patch.contactPhone = String(phone).slice(0, 32);
                    if (Object.keys(patch).length) {
                        await InboxConversation.updateOne({ _id: winner._id }, { $set: patch });
                    }
                    if (lastMessageAt) {
                        await InboxConversation.updateOne(
                            { _id: winner._id },
                            { $max: { lastMessageAt: new Date(lastMessageAt) } }
                        );
                    }
                    upserted += 1;
                }
                continue;
            }
            logger.warn("inbox", "Chat upsert failed", { error: error.message, jid });
        }
    }
    return { upserted };
}

async function syncChatsInTenant({ channel, chats, contacts }) {
    return runWithTenant({ tenantId: String(channel.tenantId) }, () =>
        upsertChatsFromWhatsApp({ channel, chats, contacts })
    );
}

module.exports = {
    upsertChatsFromWhatsApp,
    syncChatsInTenant,
    chatTimestampMs,
};

const mongoose = require("mongoose");
const InboxConversation = require("../../models/InboxConversation");
const InboxMessage = require("../../models/InboxMessage");
const Member = require("../../models/Member");
const User = require("../../models/User");
const { runWithTenant } = require("../../context/tenantContext");
const { phoneCandidates } = require("../../utils/identityUniqueness");
const { NotFoundError, ValidationError } = require("../../utils/errors");
const logger = require("../../utils/logger");

const SNIPPET_LENGTH = 200;
const MAX_TEXT_LENGTH = 8000;
const MAX_ATTACHMENTS = 10;

function toDate(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return new Date(numeric);
    return new Date();
}

function snippetOf(text, attachments) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (clean) return clean.slice(0, SNIPPET_LENGTH);
    const first = attachments?.[0];
    return first ? `[${first.type || "attachment"}]` : "";
}

function cleanAttachments(attachments) {
    if (!Array.isArray(attachments)) return [];
    return attachments.slice(0, MAX_ATTACHMENTS).map((item) => {
        const row = {
            type: String(item?.type || "file").slice(0, 40),
            // Legacy R2 inbox-* urls are ignored; playable media uses waMedia + proxy.
            url: item?.url && !String(item.url).startsWith("inbox-")
                ? String(item.url).slice(0, 2000)
                : null,
            mimeType: item?.mimeType ? String(item.mimeType).slice(0, 120) : null,
            name: item?.name ? String(item.name).slice(0, 200) : null,
        };
        if (item?.waMedia) {
            const encoded = typeof item.waMedia === "string"
                ? item.waMedia
                : JSON.stringify(item.waMedia);
            row.waMedia = encoded.slice(0, 120000);
        } else {
            row.waMedia = null;
        }
        if (item?.thumbnail) {
            row.thumbnail = String(item.thumbnail).slice(0, 100000);
        } else {
            row.thumbnail = null;
        }
        return row;
    });
}

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function contactAliases({ contactId, contactJid, contactPhone }) {
    const aliases = new Set();
    for (const value of [contactId, contactJid, contactPhone]) {
        const raw = String(value || "").trim();
        if (!raw) continue;
        aliases.add(raw);
        if (raw.endsWith("@lid")) {
            const bare = raw.slice(0, -4);
            if (/^\d{8,20}$/.test(bare)) aliases.add(bare);
        }
    }
    return [...aliases];
}

/**
 * Reconnect/history often re-keys the same person as phone vs @lid.
 * Fold those rows into one conversation so prior messages are not "lost".
 */
async function mergeConversations(keep, duplicates) {
    let unreadExtra = 0;
    for (const drop of duplicates) {
        if (String(drop._id) === String(keep._id)) continue;
        await InboxMessage.updateMany(
            { conversationId: drop._id },
            { $set: { conversationId: keep._id } }
        );
        unreadExtra += Number(drop.unreadCount) || 0;
        const dropLast = drop.lastMessageAt ? new Date(drop.lastMessageAt) : null;
        const keepLast = keep.lastMessageAt ? new Date(keep.lastMessageAt) : null;
        if (dropLast && (!keepLast || dropLast > keepLast)) {
            keep.lastMessageAt = drop.lastMessageAt;
            keep.lastMessageText = drop.lastMessageText;
            keep.lastMessageDirection = drop.lastMessageDirection;
        }
        if (!keep.contactName && drop.contactName) keep.contactName = drop.contactName;
        if (!keep.memberId && drop.memberId) keep.memberId = drop.memberId;
        if (!keep.assignedTo && drop.assignedTo) keep.assignedTo = drop.assignedTo;
        await InboxConversation.deleteOne({ _id: drop._id });
    }
    if (unreadExtra > 0) {
        keep.unreadCount = (Number(keep.unreadCount) || 0) + unreadExtra;
    }
    return keep;
}

async function upsertConversation({
    channel,
    contactId,
    contactName,
    contactJid,
    contactPhone,
    timestamp,
}) {
    const preferredExternal = String(contactPhone || contactId || "").trim();
    if (!preferredExternal) return null;

    const aliases = contactAliases({ contactId: preferredExternal, contactJid, contactPhone });
    const existing = aliases.length
        ? await InboxConversation.find({
            channelId: channel._id,
            contactExternalId: { $in: aliases },
        }).sort({ createdAt: 1 })
        : [];

    if (existing.length) {
        let keep = existing[0];
        if (existing.length > 1) {
            keep = await mergeConversations(keep, existing.slice(1));
        }
        keep.contactExternalId = preferredExternal;
        if (contactJid) keep.contactJid = String(contactJid).slice(0, 200);
        if (contactPhone) keep.contactPhone = String(contactPhone).slice(0, 32);
        if (contactName) keep.contactName = String(contactName).slice(0, 160);
        if (!keep.lastMessageAt) keep.lastMessageAt = timestamp;
        try {
            await keep.save();
        } catch (error) {
            // Unique race: another row already owns preferredExternal — use that row.
            if (error?.code !== 11000) throw error;
            const winner = await InboxConversation.findOne({
                channelId: channel._id,
                contactExternalId: preferredExternal,
            });
            if (!winner) throw error;
            keep = await mergeConversations(winner, [keep]);
            if (contactJid) keep.contactJid = String(contactJid).slice(0, 200);
            if (contactPhone) keep.contactPhone = String(contactPhone).slice(0, 32);
            if (contactName) keep.contactName = String(contactName).slice(0, 160);
            await keep.save();
        }
        return { conversation: keep, created: false };
    }

    const filter = { channelId: channel._id, contactExternalId: preferredExternal };
    const update = {
        $setOnInsert: {
            tenantId: channel.tenantId,
            channelType: channel.type,
            status: "open",
            lastMessageAt: timestamp,
            unreadCount: 0,
        },
        $set: {},
    };
    if (contactName) update.$set.contactName = String(contactName).slice(0, 160);
    if (contactJid) update.$set.contactJid = String(contactJid).slice(0, 200);
    if (contactPhone) update.$set.contactPhone = String(contactPhone).slice(0, 32);
    if (!Object.keys(update.$set).length) delete update.$set;

    // Two webhooks for a brand-new contact can race on the unique index.
    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            const result = await InboxConversation.findOneAndUpdate(filter, update, {
                upsert: true,
                new: true,
                setDefaultsOnInsert: true,
                includeResultMetadata: true,
            });
            return {
                conversation: result.value,
                created: Boolean(result.lastErrorObject?.upserted),
            };
        } catch (error) {
            if (error?.code === 11000 && attempt === 0) continue;
            throw error;
        }
    }
    return null;
}

async function linkMemberByPhone(conversation) {
    const contact = String(conversation.contactPhone || conversation.contactExternalId || "");
    // LID-only contacts have no phone to match.
    if (!contact || contact.includes("@")) {
        await InboxConversation.updateOne({ _id: conversation._id }, { $set: { memberLinkAttempted: true } });
        return null;
    }
    const candidates = phoneCandidates(contact);
    const member = candidates.length
        ? await Member.findOne({
            $or: [{ phoneKey: { $in: candidates } }, { phones: { $in: candidates } }],
        }).select("name").lean()
        : null;
    const set = { memberLinkAttempted: true };
    if (member) {
        set.memberId = member._id;
        if (!conversation.contactName && member.name) set.contactName = member.name;
    }
    await InboxConversation.updateOne({ _id: conversation._id }, { $set: set });
    return member;
}

async function ingestInTenant(input) {
    const {
        channel,
        contactExternalId,
        contactJid,
        contactPhone,
        contactName,
        direction,
        text,
        attachments,
        externalMessageId,
        timestamp,
        sentBy,
        countUnread,
    } = input;
    const contactId = String(contactExternalId || "").trim();
    if (!contactId) return null;

    const ts = toDate(timestamp);
    const cleanText = String(text || "").slice(0, MAX_TEXT_LENGTH);
    const files = cleanAttachments(attachments);
    if (!cleanText && !files.length) return null;
    // Default: live inbound bumps unread. History sync / echoes pass false.
    const shouldCountUnread = countUnread !== undefined
        ? Boolean(countUnread)
        : direction === "inbound";

    const upserted = await upsertConversation({
        channel,
        contactId,
        contactJid: contactJid || null,
        contactPhone: contactPhone || null,
        contactName: direction === "inbound" ? contactName : "",
        timestamp: ts,
    });
    const conversation = upserted.conversation;

    let message;
    try {
        message = await InboxMessage.create({
            conversationId: conversation._id,
            channelId: channel._id,
            channelType: channel.type,
            direction,
            text: cleanText,
            attachments: files,
            externalMessageId: externalMessageId ? String(externalMessageId) : null,
            status: direction === "inbound" ? "received" : "sent",
            sentBy: sentBy || null,
            timestamp: ts,
        });
    } catch (error) {
        if (error?.code === 11000) {
            // Own-send echoes often arrive with media keys after we already stored
            // the outbound row — fold waMedia in so the bubble becomes playable.
            if (files.some((file) => file.waMedia) && externalMessageId) {
                const existing = await InboxMessage.findOne({
                    channelId: channel._id,
                    externalMessageId: String(externalMessageId),
                }).select("attachments").lean();
                const hasMedia = (existing?.attachments || []).some((att) => att.waMedia);
                if (existing && !hasMedia) {
                    await InboxMessage.updateOne(
                        { _id: existing._id },
                        { $set: { attachments: files } }
                    );
                }
            }
            return { conversation, message: null, duplicate: true, created: false };
        }
        throw error;
    }

    const set = {};
    if (!conversation.lastMessageAt || ts >= conversation.lastMessageAt) {
        set.lastMessageText = snippetOf(cleanText, files);
        set.lastMessageDirection = direction;
    }
    const update = { $max: { lastMessageAt: ts } };
    if (direction === "inbound") {
        if (shouldCountUnread) update.$inc = { unreadCount: 1 };
        update.$max.lastInboundAt = ts;
        // A new message from the contact reopens a finished or snoozed thread.
        if (conversation.status !== "open") {
            set.status = "open";
            set.snoozedUntil = null;
        }
    }
    if (Object.keys(set).length) update.$set = set;
    const refreshed = await InboxConversation.findOneAndUpdate(
        { _id: conversation._id },
        update,
        { new: true }
    ).lean();

    if (refreshed && channel.type === "whatsapp" && !refreshed.memberId && !refreshed.memberLinkAttempted) {
        try {
            await linkMemberByPhone(refreshed);
        } catch (error) {
            logger.warn("inbox", "Member auto-link failed", { error: error.message });
        }
    }

    return {
        conversation: refreshed || conversation,
        message,
        duplicate: false,
        created: upserted.created,
    };
}

/**
 * Store one message from any channel. Safe to call from webhooks and sockets:
 * it enters the tenant context itself and ignores retries of the same message.
 */
async function ingestMessage(input) {
    const tenantId = String(input.channel.tenantId);
    return runWithTenant({ tenantId }, () => ingestInTenant(input));
}

/**
 * Record a reply a staff member just sent. Runs inside the request's tenant
 * context. If the channel's echo arrived first, the existing row is reused.
 */
async function recordOutbound({ conversation, text, userId, externalMessageId, attachments }) {
    const ts = new Date();
    const files = cleanAttachments(attachments);
    const cleanText = String(text || "").slice(0, MAX_TEXT_LENGTH);
    let messageId;
    try {
        const created = await InboxMessage.create({
            conversationId: conversation._id,
            channelId: conversation.channelId,
            channelType: conversation.channelType,
            direction: "outbound",
            text: cleanText,
            attachments: files,
            externalMessageId: externalMessageId ? String(externalMessageId) : null,
            status: "sent",
            sentBy: userId,
            timestamp: ts,
        });
        messageId = created._id;
    } catch (error) {
        if (error?.code !== 11000) throw error;
        const existing = await InboxMessage.findOneAndUpdate(
            { channelId: conversation.channelId, externalMessageId: String(externalMessageId) },
            {
                $set: {
                    sentBy: userId,
                    ...(files.length ? { attachments: files } : {}),
                    ...(cleanText ? { text: cleanText } : {}),
                },
            },
            { new: true }
        );
        messageId = existing?._id;
    }
    await InboxConversation.updateOne(
        { _id: conversation._id },
        {
            $set: {
                lastMessageText: snippetOf(cleanText, files),
                lastMessageDirection: "outbound",
                lastMessageAt: ts,
                unreadCount: 0,
                status: "open",
                snoozedUntil: null,
            },
        }
    );
    // Populate sender so the UI can render the bubble immediately after send.
    if (!messageId) return null;
    const { publicMessage } = require("./mediaProxy");
    const row = await InboxMessage.findById(messageId).populate("sentBy", "name").lean();
    return publicMessage(row);
}

async function listConversations({ filters = {}, userId, skip = 0, limit = 30 }) {
    // Snoozes expire lazily so no scheduler is needed.
    await InboxConversation.updateMany(
        { status: "snoozed", snoozedUntil: { $lte: new Date() } },
        { $set: { status: "open", snoozedUntil: null } }
    );

    const query = {};
    if (filters.channelType) query.channelType = filters.channelType;
    if (filters.channelId) query.channelId = filters.channelId;
    if (filters.status) query.status = filters.status;
    if (filters.assignedTo === "me") query.assignedTo = userId;
    else if (filters.assignedTo === "unassigned") query.assignedTo = null;
    else if (filters.assignedTo) query.assignedTo = filters.assignedTo;
    if (filters.unread) query.unreadCount = { $gt: 0 };
    if (filters.search) {
        const rx = { $regex: escapeRegex(filters.search), $options: "i" };
        query.$or = [
            { contactName: rx },
            { lastMessageText: rx },
            { contactExternalId: rx },
        ];
    }

    const [total, items] = await Promise.all([
        InboxConversation.countDocuments(query),
        InboxConversation.find(query)
            // Most recent activity first; _id breaks ties so the list stays stable.
            .sort({ lastMessageAt: -1, _id: -1 })
            .skip(skip)
            .limit(limit)
            .populate("assignedTo", "name")
            .populate("memberId", "name")
            .lean(),
    ]);
    return { total, items };
}

async function getConversationOrThrow(id) {
    if (!mongoose.Types.ObjectId.isValid(id)) throw new NotFoundError("Conversation not found");
    const conversation = await InboxConversation.findById(id);
    if (!conversation) throw new NotFoundError("Conversation not found");
    return conversation;
}

async function getMessages({ conversationId, before, limit = 50 }) {
    const { publicMessage } = require("./mediaProxy");
    await getConversationOrThrow(conversationId);
    const query = { conversationId };
    if (before) {
        const date = new Date(before);
        if (!Number.isNaN(date.getTime())) query.timestamp = { $lt: date };
    }
    // Newest-first fetch, then reverse for chronological UI. Secondary _id keeps
    // same-second messages stable so the latest page does not jitter on poll.
    const rows = await InboxMessage.find(query)
        .sort({ timestamp: -1, _id: -1 })
        .limit(limit + 1)
        .populate("sentBy", "name")
        .lean();
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return { messages: page.reverse().map(publicMessage), hasMore };
}

async function updateConversation({ id, patch }) {
    const conversation = await getConversationOrThrow(id);
    const set = {};

    if (patch.assignedTo !== undefined) {
        if (patch.assignedTo === null) {
            set.assignedTo = null;
        } else {
            const user = await User.findById(patch.assignedTo).select("_id").lean();
            if (!user) throw new ValidationError("That staff member does not exist in this gym.");
            set.assignedTo = user._id;
        }
    }
    if (patch.status) {
        set.status = patch.status;
        set.snoozedUntil = patch.status === "snoozed" ? patch.snoozedUntil || null : null;
        if (patch.status === "snoozed" && !set.snoozedUntil) {
            throw new ValidationError("Choose when the snooze should end.");
        }
    }
    if (patch.memberId !== undefined) {
        if (patch.memberId === null) {
            set.memberId = null;
        } else {
            const member = await Member.findById(patch.memberId).select("_id name").lean();
            if (!member) throw new ValidationError("That member does not exist in this gym.");
            set.memberId = member._id;
            set.memberLinkAttempted = true;
            if (!conversation.contactName && member.name) set.contactName = member.name;
        }
    }
    if (patch.markRead) set.unreadCount = 0;

    if (!Object.keys(set).length) return conversation.toObject();
    return InboxConversation.findOneAndUpdate({ _id: conversation._id }, { $set: set }, { new: true })
        .populate("assignedTo", "name")
        .populate("memberId", "name")
        .lean();
}

module.exports = {
    toDate,
    snippetOf,
    ingestMessage,
    recordOutbound,
    listConversations,
    getConversationOrThrow,
    getMessages,
    updateConversation,
};

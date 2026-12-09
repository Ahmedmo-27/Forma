const InboxChannel = require("../../models/InboxChannel");
const { runWithTenant } = require("../../context/tenantContext");
const { NotFoundError, ValidationError } = require("../../utils/errors");
const logger = require("../../utils/logger");

const inTenant = (tenantId, fn) => runWithTenant({ tenantId: String(tenantId) }, fn);
const maybeInTenant = (tenantId, fn) => (tenantId ? inTenant(tenantId, fn) : fn());

/**
 * Called when a Baileys session reaches "connected". Makes the linked number a
 * channel in the user's inbox, so it shows up before the first message arrives.
 */
async function ensureWhatsAppChannel({ tenantId, userId, phone }) {
    if (!userId) {
        throw new ValidationError("userId is required to link a WhatsApp channel.");
    }
    const externalId = String(phone || "").trim();
    if (!externalId) return null;
    return inTenant(tenantId, async () => {
        const channel = await InboxChannel.findOneAndUpdate(
            { type: "whatsapp", userId, externalId },
            {
                $set: {
                    userId,
                    connectedBy: userId,
                    status: "connected",
                    displayName: `+${externalId}`,
                    lastError: null,
                },
                $setOnInsert: { tenantId },
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        ).lean();
        // A user who relinked a different number no longer owns the old one.
        await InboxChannel.updateMany(
            { type: "whatsapp", userId, externalId: { $ne: externalId }, status: "connected" },
            { $set: { status: "disconnected" } }
        );
        return channel;
    });
}

async function markWhatsAppDisconnected({ tenantId, userId }) {
    if (!userId) return;
    return inTenant(tenantId, async () => {
        await InboxChannel.updateMany(
            { type: "whatsapp", userId, status: "connected" },
            { $set: { status: "disconnected" } }
        );
    });
}

/** Hook for the WhatsApp session manager. Never throws into the socket. */
async function syncWhatsAppSession({ tenantId, userId, status, phone }) {
    try {
        if (status === "connected" && phone) {
            await ensureWhatsAppChannel({ tenantId, userId, phone });
        } else if (status === "disconnected") {
            await markWhatsAppDisconnected({ tenantId, userId });
        }
    } catch (error) {
        logger.error("inbox", "Could not sync WhatsApp inbox channel", {
            error: error.message,
            userId: String(userId),
        });
    }
}

/** Public shape. */
function publicChannel(channel, liveStatus) {
    return {
        id: String(channel._id),
        type: channel.type,
        externalId: channel.externalId,
        displayName: channel.displayName || channel.externalId,
        status: liveStatus || channel.status,
        lastError: channel.lastError || null,
        connectedBy: channel.connectedBy ? String(channel.connectedBy) : null,
        createdAt: channel.createdAt,
    };
}

async function listChannels({ tenantId, userId } = {}) {
    if (!userId) return [];
    return maybeInTenant(tenantId, async () => {
        const channels = await InboxChannel.find({ userId }).sort({ createdAt: 1 }).lean();
        const { getSessionStatus } = require("../whatsapp/sessionManager");
        const result = [];
        for (const channel of channels) {
            if (!channel?.userId || String(channel.userId) !== String(userId)) continue;
            let live = null;
            if (channel.type === "whatsapp" && channel.status === "connected") {
                try {
                    const session = await getSessionStatus({
                        tenantId: String(channel.tenantId || tenantId),
                        userId: String(userId),
                    });
                    // "qr"/"connecting" mean the number is not usable right now.
                    live = session.status === "connected" ? "connected" : "disconnected";
                } catch {
                    live = null;
                }
            }
            result.push(publicChannel(channel, live));
        }
        return result;
    });
}

/**
 * Disconnect a channel owned by `userId`. Conversations stay for history.
 * WhatsApp: unlink the session.
 */
async function disconnectChannel({ channelId, tenantId, userId }) {
    if (!userId || !channelId) throw new NotFoundError("Channel not found");
    return maybeInTenant(tenantId, async () => {
        const channel = await InboxChannel.findOne({ _id: channelId, userId });
        if (!channel || !channel.userId || String(channel.userId) !== String(userId)) {
            throw new NotFoundError("Channel not found");
        }

        if (channel.type === "whatsapp") {
            const { logoutSession } = require("../whatsapp/sessionManager");
            await logoutSession({
                tenantId: String(tenantId || channel.tenantId),
                userId: String(userId),
            });
        }

        channel.status = "disconnected";
        await channel.save();
        return publicChannel(channel.toObject());
    });
}

/**
 * Soft-reconnect the caller's connected WhatsApp channel so RECENT history is
 * ingested again. Existing messages are not deleted (unique externalMessageId merge).
 */
async function resyncConnectedChannels({ tenantId, userId }) {
    if (!userId) {
        throw new NotFoundError("No connected WhatsApp channel to re-sync.");
    }
    return maybeInTenant(tenantId, async () => {
        const channels = await InboxChannel.find({
            type: "whatsapp",
            status: "connected",
            userId,
        }).lean();
        if (!channels.length) {
            throw new NotFoundError("No connected WhatsApp channel to re-sync.");
        }

        const { resyncHistory, WhatsAppSessionError } = require("../whatsapp/sessionManager");
        const { AppError } = require("../../utils/errors");
        const results = [];
        for (const channel of channels) {
            if (!channel?.userId || String(channel.userId) !== String(userId)) continue;
            try {
                const state = await resyncHistory({
                    tenantId: String(tenantId || channel.tenantId),
                    userId: String(userId),
                });
                results.push({
                    channelId: String(channel._id),
                    status: state?.status || "connecting",
                    phone: state?.phone || channel.externalId || null,
                    resync: state?.resync || null,
                });
            } catch (error) {
                if (error instanceof WhatsAppSessionError) {
                    throw new AppError(error.code, error.message, error.code === "WHATSAPP_NOT_CONNECTED" ? 409 : 502);
                }
                throw error;
            }
        }
        return { synced: results.length, channels: results };
    });
}

module.exports = {
    ensureWhatsAppChannel,
    markWhatsAppDisconnected,
    syncWhatsAppSession,
    publicChannel,
    listChannels,
    disconnectChannel,
    resyncConnectedChannels,
};

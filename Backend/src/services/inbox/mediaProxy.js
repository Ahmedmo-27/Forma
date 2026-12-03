const logger = require("../../utils/logger");

/** Attachment kinds that carry downloadable WhatsApp media. */
const DOWNLOADABLE_TYPES = new Set(["voice", "audio", "image", "document", "video", "sticker"]);

const MEDIA_CONTENT_KEYS = [
    "imageMessage",
    "videoMessage",
    "audioMessage",
    "documentMessage",
    "stickerMessage",
];

/** Fields Baileys needs to re-download from WhatsApp CDN. */
const MEDIA_FIELD_KEYS = [
    "url",
    "directPath",
    "mediaKey",
    "mimetype",
    "fileEncSha256",
    "fileSha256",
    "fileLength",
    "mediaKeyTimestamp",
    "seconds",
    "ptt",
    "fileName",
    "caption",
    "jpegThumbnail",
    "streamingSidecar",
    "scansSidecar",
    "scanLengths",
    "midQualityFileSha256",
];

const MAX_WAMEDIA_CHARS = 120_000;
const CACHE_TTL_MS = 90_000;
const CACHE_MAX = 40;

/** Short-lived in-process cache so scrubbing an audio doesn't re-hit WhatsApp CDN. */
const mediaCache = new Map();

function cacheKey(messageId, index) {
    return `${String(messageId)}:${Number(index)}`;
}

function getCachedMedia(messageId, index) {
    const key = cacheKey(messageId, index);
    const hit = mediaCache.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
        mediaCache.delete(key);
        return null;
    }
    return hit;
}

function setCachedMedia(messageId, index, entry) {
    if (mediaCache.size >= CACHE_MAX) {
        const oldest = mediaCache.keys().next().value;
        mediaCache.delete(oldest);
    }
    mediaCache.set(cacheKey(messageId, index), {
        ...entry,
        expiresAt: Date.now() + CACHE_TTL_MS,
    });
}

function toPlainBytes(value) {
    if (!value) return value;
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value);
    if (value?.type === "Buffer" && Array.isArray(value.data)) return Buffer.from(value.data);
    if (value?.type === "Buffer" && typeof value.data === "string") return Buffer.from(value.data, "base64");
    // protobuf Long / int64 fields (fileLength, mediaKeyTimestamp)
    if (typeof value?.toNumber === "function") {
        try {
            return value.toNumber();
        } catch {
            return Number(value);
        }
    }
    // protobufjs often exposes bytes as plain number objects / Long-like
    if (typeof value === "object" && value.buffer) {
        try {
            return Buffer.from(value);
        } catch {
            return value;
        }
    }
    return value;
}

/**
 * Proto media objects do not always JSON.stringify cleanly. Copy only the CDN
 * fields downloadMediaMessage needs into a plain object.
 */
function coerceMediaObject(media) {
    if (!media || typeof media !== "object") return null;
    if (typeof media.toJSON === "function") {
        try {
            const json = media.toJSON();
            if (json && typeof json === "object") return json;
        } catch {
            /* keep original */
        }
    }
    return media;
}

function pickMediaPayload(media) {
    const source = coerceMediaObject(media);
    if (!source) return null;
    const out = {};
    for (const key of MEDIA_FIELD_KEYS) {
        const value = source[key];
        if (value == null) continue;
        out[key] = toPlainBytes(value);
    }
    if (!out.mediaKey && !out.url && !out.directPath) return null;
    return out;
}

/** Prefer a browser-playable Content-Type for WhatsApp voice/audio. */
function responseContentType(buffer, att = {}) {
    const declared = String(att.mimeType || "").trim();
    const detected = require("../../utils/fileMagic").detectMimeFromBuffer(buffer);
    const kind = String(att.type || "");
    if (kind === "voice" || kind === "audio" || (declared && declared.startsWith("audio/"))) {
        if (detected === "audio/ogg" || declared.startsWith("audio/ogg") || !detected) {
            if (declared.includes("codecs")) return declared;
            return "audio/ogg; codecs=opus";
        }
        return declared || detected || "audio/ogg; codecs=opus";
    }
    return detected || (declared ? declared.split(";")[0].trim() : null) || "application/octet-stream";
}

/**
 * Serialize the Baileys media payload (keys + CDN path) for later on-demand download.
 * Uses BufferJSON so mediaKey / hashes survive Mongo JSON.
 */
function serializeWaMedia(rawMsg, unwrappedContent, BufferJSON) {
    if (!rawMsg?.key || !unwrappedContent || !BufferJSON) return null;
    let contentKey = null;
    for (const name of MEDIA_CONTENT_KEYS) {
        if (unwrappedContent[name]) {
            contentKey = name;
            break;
        }
    }
    if (!contentKey) return null;
    const media = pickMediaPayload(unwrappedContent[contentKey]);
    if (!media) return null;
    const payload = {
        key: {
            remoteJid: rawMsg.key.remoteJid,
            id: rawMsg.key.id,
            fromMe: Boolean(rawMsg.key.fromMe),
            participant: rawMsg.key.participant || undefined,
        },
        message: { [contentKey]: media },
    };
    try {
        const json = JSON.stringify(payload, BufferJSON.replacer);
        if (!json || json.length > MAX_WAMEDIA_CHARS) return null;
        return json;
    } catch (error) {
        logger.warn("inbox", "Could not serialize WhatsApp media ref", { error: error?.message });
        return null;
    }
}

/**
 * Attach serialized waMedia onto downloadable attachments (no download, no cloud store).
 */
function attachWaMediaRefs(rawMsg, attachments, BufferJSON) {
    if (!Array.isArray(attachments) || !attachments.length || !BufferJSON) return attachments;
    const { unwrap } = require("../whatsapp/inboundMessage");
    const content = unwrap(rawMsg?.message || {});
    const encoded = serializeWaMedia(rawMsg, content, BufferJSON);
    if (!encoded) {
        logger.warn("inbox", "WhatsApp media ref missing CDN fields", {
            types: attachments.map((a) => a?.type).filter(Boolean),
            messageId: rawMsg?.key?.id || null,
        });
        return attachments;
    }

    let assigned = false;
    return attachments.map((item) => {
        if (assigned || !DOWNLOADABLE_TYPES.has(item?.type)) return item;
        assigned = true;
        return { ...item, waMedia: encoded };
    });
}

function reviveWaMedia(waMediaJson, BufferJSON) {
    if (!waMediaJson || !BufferJSON) return null;
    try {
        const raw = typeof waMediaJson === "string" ? waMediaJson : JSON.stringify(waMediaJson);
        return JSON.parse(raw, BufferJSON.reviver);
    } catch {
        return null;
    }
}

/**
 * Public attachment shape for the inbox API: never leak waMedia keys to the browser.
 * `url: "proxy"` means the UI should fetch via the authenticated media endpoint.
 */
function publicAttachments(message) {
    const list = Array.isArray(message?.attachments) ? message.attachments : [];
    return list.map((att) => {
        let mimeType = att.mimeType || null;
        if ((att.type === "voice" || att.type === "audio") && mimeType) {
            if (String(mimeType).startsWith("audio/ogg") && !String(mimeType).includes("codecs")) {
                mimeType = "audio/ogg; codecs=opus";
            }
        } else if ((att.type === "voice" || att.type === "audio") && !mimeType) {
            mimeType = "audio/ogg; codecs=opus";
        }
        return {
            type: att.type || "file",
            mimeType,
            name: att.name || null,
            url: att.waMedia ? "proxy" : null,
            media: Boolean(att.waMedia),
            thumbnail: att.thumbnail || null,
        };
    });
}

function publicMessage(message) {
    if (!message) return message;
    return {
        ...message,
        attachments: publicAttachments(message),
    };
}

module.exports = {
    DOWNLOADABLE_TYPES,
    serializeWaMedia,
    attachWaMediaRefs,
    reviveWaMedia,
    publicAttachments,
    publicMessage,
    getCachedMedia,
    setCachedMedia,
    pickMediaPayload,
    responseContentType,
};

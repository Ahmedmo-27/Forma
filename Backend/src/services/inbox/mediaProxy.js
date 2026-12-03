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
    "mediaKeyDomain",
];

/** Byte fields that protobuf toJSON() often emits as base64 strings. */
const MEDIA_BYTE_FIELDS = [
    "mediaKey",
    "fileEncSha256",
    "fileSha256",
    "jpegThumbnail",
    "streamingSidecar",
    "scansSidecar",
    "midQualityFileSha256",
];

const DEF_MEDIA_HOST = "mmg.whatsapp.net";
const PLACEHOLDER_MEDIA_HOST = "a.whatsapp.net";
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

function clearCachedMedia(messageId, index) {
    if (index === undefined || index === null) {
        const prefix = `${String(messageId)}:`;
        for (const key of [...mediaCache.keys()]) {
            if (key.startsWith(prefix)) mediaCache.delete(key);
        }
        return;
    }
    mediaCache.delete(cacheKey(messageId, index));
}

/** True when buffer looks like a browser-playable audio container. */
function isPlayableAudioBuffer(buffer) {
    const detected = require("../../utils/fileMagic").detectMimeFromBuffer(buffer);
    return detected === "audio/ogg"
        || detected === "audio/mpeg"
        || detected === "audio/mp4"
        || detected === "video/webm";
}

/**
 * Prepare voice/audio for Chrome/Edge: prefer MP3 via ffmpeg when the payload
 * is Ogg/Opus (or undeclared). Returns { buffer, mimeType }.
 */
async function preparePlayableAudio(buffer, att = {}) {
    const kind = String(att.type || "");
    const declared = String(att.mimeType || "").trim();
    const isAudio = kind === "voice" || kind === "audio" || declared.startsWith("audio/");
    if (!isAudio || !Buffer.isBuffer(buffer) || !buffer.length) {
        return { buffer, mimeType: responseContentType(buffer, att) };
    }

    const detected = require("../../utils/fileMagic").detectMimeFromBuffer(buffer);
    if (!detected && !declared.startsWith("audio/")) {
        throw Object.assign(new Error("Downloaded media is not valid audio."), {
            code: "INBOX_MEDIA_INVALID",
            statusCode: 502,
        });
    }

    // Already browser-friendly.
    if (detected === "audio/mpeg") {
        return { buffer, mimeType: "audio/mpeg" };
    }
    if (detected === "audio/mp4") {
        return { buffer, mimeType: "audio/mp4" };
    }

    const wantsTranscode = !detected
        || detected === "audio/ogg"
        || detected === "video/webm"
        || declared.startsWith("audio/ogg")
        || declared.startsWith("audio/webm");

    if (wantsTranscode) {
        try {
            const { transcodeToMp3 } = require("./audioTranscode");
            const mp3 = await transcodeToMp3(buffer);
            if (mp3?.length) {
                return { buffer: mp3, mimeType: "audio/mpeg" };
            }
        } catch (error) {
            logger.warn("inbox", "Voice transcode threw", { error: error?.message || String(error) });
        }
    }

    if (detected === "audio/ogg" || (!detected && declared.startsWith("audio/ogg"))) {
        return { buffer, mimeType: "audio/ogg" };
    }
    if (detected === "video/webm" || declared.startsWith("audio/webm")) {
        return { buffer, mimeType: "audio/webm" };
    }
    return { buffer, mimeType: responseContentType(buffer, att) };
}

function toPlainBytes(value) {
    if (value == null) return value;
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
    // Numeric string Longs from protobuf toJSON()
    if (typeof value === "string" && /^\d+$/.test(value) && value.length <= 16) {
        const n = Number(value);
        if (Number.isFinite(n)) return n;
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
 * Prefer raw proto fields over toJSON(). Protobuf toJSON turns bytes into base64
 * strings and Longs into strings — harder to round-trip for downloadMediaMessage.
 */
function coerceMediaObject(media) {
    if (!media || typeof media !== "object") return null;
    return media;
}

/** Build a CDN url Baileys' downloadMediaMessage gate will accept. */
function ensureMediaUrl(media) {
    if (!media || typeof media !== "object") return media;
    const directPath = media.directPath ? String(media.directPath) : "";
    const path = directPath
        ? (directPath.startsWith("/") ? directPath : `/${directPath}`)
        : "";
    const current = media.url ? String(media.url) : "";
    const hostBad = !current
        || current.includes(PLACEHOLDER_MEDIA_HOST)
        || current === "https://mmg.whatsapp.net"
        || current === "http://mmg.whatsapp.net";
    if (path && hostBad) {
        media.url = `https://${DEF_MEDIA_HOST}${path}`;
    } else if (!media.url && path) {
        media.url = `https://${DEF_MEDIA_HOST}${path}`;
    }
    return media;
}

function asMediaBuffer(value) {
    if (!value) return value;
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value);
    if (typeof value === "string") {
        // Already-stored proto toJSON base64, or data-URI style.
        const raw = value.replace(/^data:.*?;base64,/, "");
        try {
            const buf = Buffer.from(raw, "base64");
            // Reject clearly-not-base64 tiny garbage; keep original otherwise.
            if (buf.length > 0) return buf;
        } catch {
            /* keep string */
        }
    }
    return toPlainBytes(value);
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
    // If coerce skipped toJSON but bytes somehow arrived as base64 strings, keep them
    // as Buffers so BufferJSON.replacer stores them correctly.
    for (const key of MEDIA_BYTE_FIELDS) {
        if (typeof out[key] === "string") {
            out[key] = asMediaBuffer(out[key]);
        }
    }
    ensureMediaUrl(out);
    if (!out.mediaKey && !out.url && !out.directPath) return null;
    return out;
}

/** Prefer a browser-playable Content-Type for WhatsApp voice/audio. */
function responseContentType(buffer, att = {}) {
    const declared = String(att.mimeType || "").trim();
    const detected = require("../../utils/fileMagic").detectMimeFromBuffer(buffer);
    const kind = String(att.type || "");
    if (kind === "voice" || kind === "audio" || (declared && declared.startsWith("audio/"))) {
        if (detected === "audio/mpeg") return "audio/mpeg";
        if (detected === "audio/mp4") return "audio/mp4";
        if (detected === "audio/ogg" || declared.startsWith("audio/ogg") || !detected) {
            // Keep codecs in the HTTP header; the UI Blob type may strip them.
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
            remoteJidAlt: rawMsg.key.remoteJidAlt || undefined,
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

/**
 * Revive a stored waMedia ref and normalize fields so Baileys download works:
 * - mediaKey / hashes as Buffers (even if stored as proto toJSON base64 strings)
 * - url always present when directPath exists (Baileys rejects directPath-only)
 * - placeholder a.whatsapp.net host rewritten to mmg.whatsapp.net
 */
function reviveWaMedia(waMediaJson, BufferJSON) {
    if (!waMediaJson || !BufferJSON) return null;
    try {
        const raw = typeof waMediaJson === "string" ? waMediaJson : JSON.stringify(waMediaJson);
        const parsed = JSON.parse(raw, BufferJSON.reviver);
        if (!parsed?.message || typeof parsed.message !== "object") return null;
        for (const contentKey of MEDIA_CONTENT_KEYS) {
            const media = parsed.message[contentKey];
            if (!media || typeof media !== "object") continue;
            for (const field of MEDIA_BYTE_FIELDS) {
                if (media[field] != null) media[field] = asMediaBuffer(media[field]);
            }
            for (const numField of ["fileLength", "mediaKeyTimestamp", "seconds"]) {
                if (typeof media[numField] === "string" && /^\d+$/.test(media[numField])) {
                    media[numField] = Number(media[numField]);
                }
            }
            ensureMediaUrl(media);
        }
        return parsed;
    } catch {
        return null;
    }
}

/** HTTP status from Boom or plain fetch errors. */
function mediaErrorStatus(error) {
    const status = error?.output?.statusCode ?? error?.status ?? error?.statusCode;
    return typeof status === "number" ? status : null;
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
    MEDIA_CONTENT_KEYS,
    DEF_MEDIA_HOST,
    serializeWaMedia,
    attachWaMediaRefs,
    reviveWaMedia,
    publicAttachments,
    publicMessage,
    getCachedMedia,
    setCachedMedia,
    clearCachedMedia,
    pickMediaPayload,
    responseContentType,
    ensureMediaUrl,
    mediaErrorStatus,
    asMediaBuffer,
    isPlayableAudioBuffer,
    preparePlayableAudio,
};

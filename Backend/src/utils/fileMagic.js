const fs = require("fs");

const ALLOWED = new Set([
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "application/pdf",
]);

const IMAGE_ONLY = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
]);

const MIME_TO_EXT = {
    "image/jpeg": [".jpg", ".jpeg"],
    "image/png": [".png"],
    "image/gif": [".gif"],
    "image/webp": [".webp"],
    "image/svg+xml": [".svg"],
    "application/pdf": [".pdf"],
    // WhatsApp inbox media (stored via R2; not part of staff upload ALLOWED set).
    "audio/ogg": [".ogg", ".opus"],
    "audio/mpeg": [".mp3"],
    "audio/mp4": [".m4a", ".mp4"],
    "audio/webm": [".webm"],
    "video/mp4": [".mp4", ".m4v"],
    "video/webm": [".webm"],
};

/** Types we may persist for WhatsApp inbox attachments (receive + outbound copies). */
const INBOX_MEDIA_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "application/pdf",
    "audio/ogg",
    "audio/mpeg",
    "audio/mp4",
    "audio/webm",
    "video/mp4",
    "video/webm",
]);

const LOGO_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/svg+xml",
]);

/**
 * Detect MIME from magic bytes — do not trust client Content-Type or extension alone.
 */
function detectMimeFromBuffer(buf) {
    if (!buf || buf.length < 4) return null;

    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return "image/gif";
    if (
        buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
        buf.length >= 12 &&
        buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
        return "image/webp";
    }
    if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
        return "application/pdf";
    }
    // Ogg container (WhatsApp PTT / Opus voice notes).
    if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
        return "audio/ogg";
    }
    // MP3 with ID3 tag or MPEG frame sync.
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return "audio/mpeg";
    if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return "audio/mpeg";
    // ISO BMFF (MP4 / M4A). Brand hints audio vs video when possible.
    if (buf.length >= 12 && buf.toString("ascii", 4, 8) === "ftyp") {
        const brand = buf.toString("ascii", 8, 12);
        if (brand === "M4A " || brand === "M4B " || brand === "M4P ") return "audio/mp4";
        return "video/mp4";
    }
    // EBML (WebM / Matroska) — WhatsApp rarely uses this; treat as video/webm.
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
        return "video/webm";
    }
    if (looksLikeSvg(buf)) return "image/svg+xml";
    return null;
}

/** Strip codec parameters from a WhatsApp Content-Type hint. */
function normalizeMimeHint(value) {
    const raw = String(value || "").split(";")[0].trim().toLowerCase();
    return raw || null;
}

/**
 * Resolve a durable MIME for inbox media: magic bytes win; WhatsApp hint is a
 * fallback when magic is ambiguous (e.g. audio/mp4 vs video/mp4).
 */
function resolveInboxMime(buffer, mimeHint, attachmentType) {
    const detected = detectMimeFromBuffer(buffer);
    const hint = normalizeMimeHint(mimeHint);
    if (detected === "video/mp4" && (hint === "audio/mp4" || attachmentType === "voice" || attachmentType === "audio")) {
        return "audio/mp4";
    }
    if (detected && INBOX_MEDIA_TYPES.has(detected)) return detected;
    if (hint && INBOX_MEDIA_TYPES.has(hint)) return hint;
    return detected && MIME_TO_EXT[detected] ? detected : null;
}

function looksLikeSvg(buf) {
    const sample = buf.slice(0, Math.min(buf.length, 512)).toString("utf8").replace(/^\uFEFF/, "").trim().toLowerCase();
    return sample.startsWith("<svg") || (sample.startsWith("<?xml") && sample.includes("<svg"));
}

function assertSafeSvg(buf) {
    const text = buf.toString("utf8");
    if (!looksLikeSvg(buf)) {
        const err = new Error("Logo must be a png, jpeg, webp, or svg image");
        err.statusCode = 400;
        throw err;
    }
    const withoutNamespaces = text.replace(
        /xmlns(?::[a-z0-9]+)?\s*=\s*["']https?:\/\/www\.w3\.org\/[^"']*["']/gi,
        ""
    );
    if (/<script|javascript:|data:\s*text\/html|\son[a-z]+\s*=|<\s*foreignobject|<\s*iframe|<\s*embed|<\s*object|<!doctype|<!entity|https?:\/\/|href\s*=\s*["']\s*\/\//i.test(withoutNamespaces)) {
        const err = new Error("SVG logos cannot contain scripts, event handlers, or external content");
        err.statusCode = 400;
        throw err;
    }
    return "image/svg+xml";
}

async function readUploadBuffer(fileOrPath) {
    if (fileOrPath && typeof fileOrPath === "object") {
        if (Buffer.isBuffer(fileOrPath.buffer)) return fileOrPath.buffer;
        if (fileOrPath.path) return fs.promises.readFile(fileOrPath.path);
        const err = new Error("Upload is missing file data");
        err.statusCode = 400;
        throw err;
    }
    return fs.promises.readFile(fileOrPath);
}

async function assertAllowedUpload(fileOrPath) {
    if (fileOrPath && typeof fileOrPath === "object") {
        if (Buffer.isBuffer(fileOrPath.buffer)) {
            const mime = detectMimeFromBuffer(fileOrPath.buffer);
            if (!mime || !ALLOWED.has(mime)) {
                const err = new Error("File content does not match allowed types (jpeg, png, gif, webp, pdf)");
                err.statusCode = 400;
                throw err;
            }
            return mime;
        }
        if (fileOrPath.path) return assertAllowedUpload(fileOrPath.path);
        const err = new Error("Upload is missing file data");
        err.statusCode = 400;
        throw err;
    }

    const fd = await fs.promises.open(fileOrPath, "r");
    try {
        const buf = Buffer.alloc(512);
        const { bytesRead } = await fd.read(buf, 0, 512, 0);
        const mime = detectMimeFromBuffer(buf.subarray(0, bytesRead));
        if (!mime || !ALLOWED.has(mime)) {
            const err = new Error("File content does not match allowed types (jpeg, png, gif, webp, pdf)");
            err.statusCode = 400;
            throw err;
        }
        return mime;
    } finally {
        await fd.close();
    }
}

/** Profile photos: jpeg/png/webp only (no GIF/PDF). */
async function assertAllowedImage(filePath) {
    const mime = await assertAllowedUpload(filePath);
    if (!IMAGE_ONLY.has(mime)) {
        const err = new Error("Profile photo must be an image (jpeg, png, webp)");
        err.statusCode = 400;
        throw err;
    }
    return mime;
}

/** Gym logos: png, jpeg, webp, or a script-free svg. */
async function assertAllowedLogo(fileOrPath) {
    const buf = await readUploadBuffer(fileOrPath);
    const mime = detectMimeFromBuffer(buf);
    if (mime === "image/svg+xml") return assertSafeSvg(buf);
    if (mime && LOGO_TYPES.has(mime)) return mime;
    const err = new Error("Logo must be a png, jpeg, webp, or svg image");
    err.statusCode = 400;
    throw err;
}

async function detectMimeFromFile(filePath) {
    const fd = await fs.promises.open(filePath, "r");
    try {
        const buf = Buffer.alloc(512);
        const { bytesRead } = await fd.read(buf, 0, 512, 0);
        return detectMimeFromBuffer(buf.subarray(0, bytesRead));
    } finally {
        await fd.close();
    }
}

module.exports = {
    detectMimeFromBuffer,
    detectMimeFromFile,
    assertAllowedUpload,
    assertAllowedImage,
    assertAllowedLogo,
    assertSafeSvg,
    normalizeMimeHint,
    resolveInboxMime,
    ALLOWED,
    IMAGE_ONLY,
    LOGO_TYPES,
    INBOX_MEDIA_TYPES,
    MIME_TO_EXT,
};

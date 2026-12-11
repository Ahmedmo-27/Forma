/**
 * Where exercise and equipment pictures live, and the URLs clients use for them.
 *
 *   platform  the shared library photos, stored once for every gym under platform/exercise-media/<key> and
 *             served publicly by GET /media/<key> (routes/mediaRoutes.js). Set EXERCISE_MEDIA_BASE_URL to a
 *             CDN or public bucket URL that serves the same keys to skip the API.
 *   upload    a picture a gym uploaded for its own exercise, kept in the gym's private storage and served
 *             only to signed-in staff by GET /api/exercises/custom/:id/images/:file.
 *
 * URLs that start with "/" are relative to the API's origin; the web app puts its API origin in front.
 */

// exercises/fedb/<dataset id>/<n>.webp, or another folder under exercises/ with the same shape.
const PLATFORM_KEY = /^exercises\/[a-z0-9_]+\/[a-z0-9_]+\/\d{1,2}\.webp$/;
const PLATFORM_PREFIX = "exercise-media";

function isPlatformMediaKey(key) {
    return typeof key === "string" && PLATFORM_KEY.test(key);
}

function platformStorageKey(key) {
    if (!isPlatformMediaKey(key)) throw new Error(`Invalid exercise media key: ${key}`);
    return `${PLATFORM_PREFIX}/${key}`;
}

function platformMediaUrl(key) {
    if (!isPlatformMediaKey(key)) return null;
    const base = (process.env.EXERCISE_MEDIA_BASE_URL || "").replace(/\/+$/, "");
    return base ? `${base}/${key}` : `/media/${key}`;
}

/** One stored picture → what the API returns: { url, position, source, auth }. */
function serializeImage(image, { exerciseId } = {}) {
    if (!image?.key) return null;
    if (image.source === "upload") {
        if (!exerciseId) return null;
        return {
            url: `/api/exercises/custom/${exerciseId}/images/${encodeURIComponent(image.key)}`,
            position: image.position || "demo",
            source: "upload",
            auth: true,
        };
    }
    const url = platformMediaUrl(image.key);
    return url ? { url, position: image.position || "demo", source: "platform", auth: false } : null;
}

module.exports = { isPlatformMediaKey, platformStorageKey, platformMediaUrl, serializeImage, PLATFORM_PREFIX };

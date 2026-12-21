const storageService = require("../services/storageService");
const logger = require("./logger");

/** How long a picture link handed to the app or dashboard stays valid. */
const IMAGE_URL_SECONDS = 24 * 60 * 60;

/** A time-limited link to a stored picture, or null (no key, or signing failed: the picture is skipped, not the page). */
async function signedImageUrl(tenantId, key) {
    if (!key || !tenantId) return null;
    try {
        return await storageService.getSignedUrl(String(tenantId), key, IMAGE_URL_SECONDS);
    } catch (error) {
        logger.error("storage", "Could not sign picture link", { key, error: error.message });
        return null;
    }
}

module.exports = { signedImageUrl, IMAGE_URL_SECONDS };

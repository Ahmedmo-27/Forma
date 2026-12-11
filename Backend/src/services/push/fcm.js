const logger = require("../../utils/logger");

/**
 * Firebase Cloud Messaging sender (Firebase project forma-app-member).
 *
 * Credentials come from FIREBASE_SERVICE_ACCOUNT: the service-account JSON
 * downloaded from Firebase console → Project settings → Service accounts,
 * either as raw JSON or base64 of it (easier in Railway/Render env vars).
 * Without it, push is off and sends are skipped, never thrown.
 */

let messaging = null;
let initialised = false;

function readServiceAccount(raw) {
    if (!raw) return null;
    const trimmed = raw.trim();
    const text = trimmed.startsWith("{") ? trimmed : Buffer.from(trimmed, "base64").toString("utf8").trim();
    if (!text.startsWith("{")) {
        // A common mistake: pasting only the private_key value (starts "MIIE" / "-----BEGIN").
        throw new Error(
            "FIREBASE_SERVICE_ACCOUNT must be the whole service-account JSON file (raw or base64), not only its private key"
        );
    }
    const json = JSON.parse(text);
    if (!json.project_id || !json.client_email || !json.private_key) {
        throw new Error("FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email or private_key");
    }
    return json;
}

/** The firebase-admin Messaging client, or null when push is not configured. */
function getMessaging() {
    if (initialised) return messaging;
    initialised = true;
    try {
        const account = readServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT);
        if (!account) {
            logger.info("push", "FIREBASE_SERVICE_ACCOUNT not set: push notifications are off");
            return null;
        }
        const { initializeApp, cert, getApps } = require("firebase-admin/app");
        const { getMessaging: adminMessaging } = require("firebase-admin/messaging");
        const app = getApps().find((a) => a.name === "forma-push")
            || initializeApp({ credential: cert(account), projectId: account.project_id }, "forma-push");
        messaging = adminMessaging(app);
        logger.info("push", "FCM ready", { projectId: account.project_id });
    } catch (error) {
        logger.error("push", "FCM could not start; push notifications are off", { error: error.message });
        messaging = null;
    }
    return messaging;
}

function isPushConfigured() {
    return getMessaging() !== null;
}

/** For tests: forget the cached client, or inject a fake one. */
function _setMessagingForTests(fake) {
    messaging = fake;
    initialised = fake !== undefined;
}

module.exports = { getMessaging, isPushConfigured, readServiceAccount, _setMessagingForTests };

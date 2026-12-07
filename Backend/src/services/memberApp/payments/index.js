/**
 * Online payment providers for the member app. Each gym brings its own
 * merchant account; the keys live encrypted in
 * Tenant.settings.memberApp.payments.online.<provider>.
 *
 * Every adapter offers: createCheckout, parseCallback, refund, testConnection,
 * credentialsReady. Geidea (Phase 7) plugs in here with the same shape.
 */
const { encryptSecret, decryptSecret } = require("../../../utils/tenantCrypto");
const paymob = require("./paymob");

const ADAPTERS = Object.freeze({ paymob });
const PROVIDERS = Object.keys(ADAPTERS);
/** Credential fields stored encrypted, per provider. */
const SECRET_FIELDS = Object.freeze({ paymob: ["secretKey", "hmacSecret"] });

function plain(value) {
    if (!value) return {};
    return typeof value.toObject === "function" ? value.toObject() : value;
}

function adapterFor(provider) {
    return ADAPTERS[provider] || null;
}

function onlineSettings(tenant) {
    return plain(plain(plain(tenant?.settings?.memberApp).payments).online);
}

/** Decrypted credentials for the gym's chosen provider, or null. */
function providerCredentials(tenant) {
    const online = onlineSettings(tenant);
    const provider = online.provider || "paymob";
    const adapter = adapterFor(provider);
    if (!adapter) return null;
    const stored = plain(online[provider]);
    const credentials = { ...stored };
    for (const field of SECRET_FIELDS[provider] || []) {
        credentials[field] = stored[field] ? decryptSecret(stored[field]) : null;
    }
    credentials.integrationIds = Array.isArray(stored.integrationIds) ? stored.integrationIds.map(Number).filter(Number.isFinite) : [];
    return { provider, adapter, credentials };
}

/** True when the gym's keys are complete (enabled is checked separately). */
function onlineConfigured(tenant) {
    const resolved = providerCredentials(tenant);
    return Boolean(resolved && resolved.adapter.credentialsReady(resolved.credentials));
}

function encryptCredential(provider, field, value) {
    return (SECRET_FIELDS[provider] || []).includes(field) ? encryptSecret(value) : value;
}

/** "…ab12": enough for the owner to recognise a saved key. */
function secretHint(encrypted) {
    const value = encrypted ? decryptSecret(encrypted) : null;
    return value ? `…${value.slice(-4)}` : null;
}

module.exports = {
    ADAPTERS,
    PROVIDERS,
    SECRET_FIELDS,
    adapterFor,
    onlineSettings,
    providerCredentials,
    onlineConfigured,
    encryptCredential,
    secretHint,
};

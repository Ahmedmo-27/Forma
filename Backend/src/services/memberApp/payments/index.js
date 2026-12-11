/**
 * Online payment providers for the member app. Each gym brings its own
 * merchant account; the keys live encrypted in
 * Tenant.settings.memberApp.payments.online.<provider>.
 *
 * Every adapter offers: createCheckout, parseCallback, refund, testConnection,
 * credentialsReady. parseCallback may be async (Geidea reads the order back
 * on the browser return), so callers await it.
 */
const { encryptSecret, decryptSecret } = require("../../../utils/tenantCrypto");
const paymob = require("./paymob");
const geidea = require("./geidea");
const { PaymentProviderError } = require("./errors");

const ADAPTERS = Object.freeze({ paymob, geidea });
const PROVIDERS = Object.keys(ADAPTERS);
/** Names shown to staff ("Refund it in Geidea"). */
const PROVIDER_LABELS = Object.freeze({ paymob: "Paymob", geidea: "Geidea" });
/** Every credential field the owner can save, per provider. */
const CREDENTIAL_FIELDS = Object.freeze({
    paymob: ["secretKey", "publicKey", "hmacSecret", "integrationIds"],
    geidea: ["publicKey", "apiPassword"],
});
/** Credential fields stored encrypted, per provider. */
const SECRET_FIELDS = Object.freeze({ paymob: ["secretKey", "hmacSecret"], geidea: ["apiPassword"] });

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
    if (provider === "paymob") {
        credentials.integrationIds = Array.isArray(stored.integrationIds) ? stored.integrationIds.map(Number).filter(Number.isFinite) : [];
    }
    return { provider, adapter, credentials };
}

/** True when the gym's keys are complete (enabled is checked separately). */
function onlineConfigured(tenant) {
    const resolved = providerCredentials(tenant);
    return Boolean(resolved && resolved.adapter.credentialsReady(resolved.credentials));
}

function providerLabel(provider) {
    return PROVIDER_LABELS[provider] || "your payment provider";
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
    PROVIDER_LABELS,
    CREDENTIAL_FIELDS,
    SECRET_FIELDS,
    PaymentProviderError,
    providerLabel,
    adapterFor,
    onlineSettings,
    providerCredentials,
    onlineConfigured,
    encryptCredential,
    secretHint,
};

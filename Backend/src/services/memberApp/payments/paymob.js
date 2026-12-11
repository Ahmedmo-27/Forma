/**
 * Paymob (Egypt) for member app card payments, on the gym's own merchant
 * account. Forma never holds the money: the gym's secret key creates a
 * checkout ("intention"), Paymob calls us back signed with the gym's HMAC
 * secret, and refunds go back through the gym's account.
 *
 *   createCheckout  POST /v1/intention/        → unified checkout URL
 *   parseCallback   POST transaction callback (JSON) or GET redirect (query)
 *   refund          POST /api/acceptance/void_refund/refund
 *   testConnection  creates a 1 EGP intention nobody pays, to check the keys
 *
 * PAYMOB_BASE_URL overrides https://accept.paymob.com (tests, e2e).
 */
const crypto = require("crypto");
const { PaymentProviderError } = require("./errors");

const PROVIDER = "paymob";
const TIMEOUT_MS = 15000;

/** Fields Paymob signs on a transaction, in this order (HMAC-SHA512, hex). */
const HMAC_FIELDS = [
    "amount_cents",
    "created_at",
    "currency",
    "error_occured",
    "has_parent_transaction",
    "id",
    "integration_id",
    "is_3d_secure",
    "is_auth",
    "is_capture",
    "is_refunded",
    "is_standalone_payment",
    "is_voided",
    "order.id",
    "owner",
    "pending",
    "source_data.pan",
    "source_data.sub_type",
    "source_data.type",
    "success",
];

class PaymobError extends PaymentProviderError {
    constructor(message, { status = 502, code = "PAYMOB_ERROR", detail = null } = {}) {
        super(message, { status, code, detail });
    }
}

function baseUrl() {
    return String(process.env.PAYMOB_BASE_URL || "https://accept.paymob.com").replace(/\/+$/, "");
}

/** A Paymob key's mode from its prefix: egy_sk_test_..., egy_pk_live_... */
function keyMode(key) {
    const m = /^[a-z]{3}_(?:sk|pk)_(test|live)_/i.exec(String(key || ""));
    return m ? m[1].toLowerCase() : null;
}

function getPath(obj, path) {
    return path.split(".").reduce((v, k) => (v == null ? undefined : v[k]), obj);
}

function hmacValue(value) {
    if (value === true) return "true";
    if (value === false) return "false";
    if (value == null) return "";
    return String(value);
}

/** The signature Paymob puts on a transaction object (nested, as in the POST callback). */
function signTransaction(obj, hmacSecret) {
    const text = HMAC_FIELDS.map((f) => hmacValue(getPath(obj, f))).join("");
    return crypto.createHmac("sha512", String(hmacSecret)).update(text, "utf8").digest("hex");
}

function safeEqualHex(a, b) {
    const x = Buffer.from(String(a || "").toLowerCase(), "utf8");
    const y = Buffer.from(String(b || "").toLowerCase(), "utf8");
    return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/**
 * The GET redirect carries the same fields flattened into the query string,
 * with `order` for order.id and dotted names for source_data.*. Rebuild the
 * nested shape so one signer covers both.
 */
function transactionFromQuery(query) {
    const raw = query || {};
    // The request sanitizer turns "." in query keys into "_": read either spelling.
    const q = new Proxy(raw, { get: (t, k) => (typeof k === "string" && t[k] === undefined ? t[k.replace(/\./g, "_")] : t[k]) });
    const bool = (v) => (v === "true" ? true : v === "false" ? false : v);
    return {
        amount_cents: q.amount_cents,
        created_at: q.created_at,
        currency: q.currency,
        error_occured: bool(q.error_occured),
        has_parent_transaction: bool(q.has_parent_transaction),
        id: q.id,
        integration_id: q.integration_id,
        is_3d_secure: bool(q.is_3d_secure),
        is_auth: bool(q.is_auth),
        is_capture: bool(q.is_capture),
        is_refunded: bool(q.is_refunded),
        is_standalone_payment: bool(q.is_standalone_payment),
        is_voided: bool(q.is_voided),
        order: { id: q.order, merchant_order_id: q.merchant_order_id },
        owner: q.owner,
        pending: bool(q.pending),
        source_data: { pan: q["source_data.pan"], sub_type: q["source_data.sub_type"], type: q["source_data.type"] },
        success: bool(q.success),
        "data.message": q["data.message"],
    };
}

/**
 * Check and read a Paymob transaction callback.
 * @returns {{ valid: boolean, event?: object }} event in Forma's provider-neutral shape
 */
function parseCallback({ method, body, query, credentials }) {
    const hmacSecret = credentials?.hmacSecret;
    if (!hmacSecret) return { valid: false };
    const isRedirect = String(method || "").toUpperCase() === "GET";
    const obj = isRedirect ? transactionFromQuery(query) : body?.obj;
    if (!obj || typeof obj !== "object") return { valid: false };
    // Only transaction callbacks are signed this way; token callbacks etc. are ignored.
    if (!isRedirect && body?.type && String(body.type).toUpperCase() !== "TRANSACTION") return { valid: false, ignored: true };
    const given = query?.hmac || body?.hmac;
    if (!safeEqualHex(signTransaction(obj, hmacSecret), given)) return { valid: false };

    const reference = String(obj.order?.merchant_order_id || obj.merchant_order_id || "");
    return {
        valid: true,
        event: {
            provider: PROVIDER,
            reference,
            transactionId: obj.id != null ? String(obj.id) : null,
            providerOrderId: obj.order?.id != null ? String(obj.order.id) : null,
            success: obj.success === true || obj.success === "true",
            pending: obj.pending === true || obj.pending === "true",
            refunded: obj.is_refunded === true || obj.is_refunded === "true",
            voided: obj.is_voided === true || obj.is_voided === "true",
            isRefundTransaction: obj.has_parent_transaction === true || obj.has_parent_transaction === "true",
            amountCents: Number(obj.amount_cents),
            currency: String(obj.currency || "").toUpperCase(),
            cardLast4: String(obj.source_data?.pan || "").replace(/\D/g, "").slice(-4) || null,
            message: String(obj.data?.message || obj["data.message"] || "").slice(0, 200) || null,
        },
    };
}

async function call(path, { method = "POST", secretKey, body }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res;
    try {
        res = await fetch(`${baseUrl()}${path}`, {
            method,
            headers: { "Content-Type": "application/json", Authorization: `Token ${secretKey}` },
            body: body ? JSON.stringify(body) : undefined,
            signal: controller.signal,
        });
    } catch (error) {
        throw new PaymobError("Could not reach Paymob. Try again.", { code: "PAYMOB_UNREACHABLE", detail: error?.message });
    } finally {
        clearTimeout(timer);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
        const detail = data ? JSON.stringify(data).slice(0, 300) : `HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) {
            throw new PaymobError("Paymob refused the secret key.", { status: 400, code: "PAYMOB_BAD_KEYS", detail });
        }
        throw new PaymobError("Paymob refused the request.", { status: 502, code: "PAYMOB_REJECTED", detail });
    }
    return data;
}

function splitName(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    return { first: parts[0] || "Member", last: parts.slice(1).join(" ") || "Member" };
}

/**
 * Start a hosted checkout for one order.
 * @returns {{ checkoutId, checkoutUrl }}
 */
async function createCheckout({ credentials, amountCents, currency = "EGP", reference, itemName, customer = {}, notificationUrl, redirectionUrl }) {
    const { first, last } = splitName(customer.name);
    const data = await call("/v1/intention/", {
        secretKey: credentials.secretKey,
        body: {
            amount: amountCents,
            currency,
            payment_methods: credentials.integrationIds.map(Number),
            items: [{ name: String(itemName || "Order").slice(0, 50), amount: amountCents, description: reference, quantity: 1 }],
            billing_data: {
                first_name: first,
                last_name: last,
                phone_number: customer.phone || "NA",
                email: customer.email || "member@forma.invalid",
                apartment: "NA", floor: "NA", street: "NA", building: "NA",
                city: "NA", country: "EG", state: "NA", postal_code: "NA",
            },
            special_reference: reference,
            notification_url: notificationUrl,
            redirection_url: redirectionUrl,
            expiration: 3600,
        },
    });
    if (!data?.client_secret) {
        throw new PaymobError("Paymob did not start the payment.", { detail: JSON.stringify(data || {}).slice(0, 300) });
    }
    const checkoutUrl = `${baseUrl()}/unifiedcheckout/?publicKey=${encodeURIComponent(credentials.publicKey)}&clientSecret=${encodeURIComponent(data.client_secret)}`;
    return { checkoutId: data.id != null ? String(data.id) : null, checkoutUrl };
}

/** Refund a captured transaction (full or part, in cents). */
async function refund({ credentials, transactionId, amountCents }) {
    const data = await call("/api/acceptance/void_refund/refund", {
        secretKey: credentials.secretKey,
        body: { transaction_id: Number(transactionId) || transactionId, amount_cents: amountCents },
    });
    const ok = data && (data.success === true || data.success === "true") && !(data.pending === true);
    if (!ok) {
        throw new PaymobError(String(data?.data?.message || "Paymob did not accept the refund."), {
            status: 409,
            code: "REFUND_REFUSED",
            detail: JSON.stringify(data || {}).slice(0, 300),
        });
    }
    return { refundTransactionId: data.id != null ? String(data.id) : null };
}

/** Check the keys by opening a 1 EGP checkout that nobody pays (it lapses). */
async function testConnection({ credentials, notificationUrl, redirectionUrl }) {
    const sk = keyMode(credentials.secretKey);
    const pk = keyMode(credentials.publicKey);
    if (sk && pk && sk !== pk) {
        throw new PaymobError("The secret key and public key are from different modes (test and live).", {
            status: 400,
            code: "PAYMOB_KEY_MODE_MISMATCH",
        });
    }
    await createCheckout({
        credentials,
        amountCents: 100,
        reference: `forma-test-${Date.now()}`,
        itemName: "Connection test",
        customer: { name: "Forma Test" },
        notificationUrl,
        redirectionUrl,
    });
    return { mode: sk || pk || null };
}

/** Owner-entered credentials are complete enough to take a payment. */
function credentialsReady(c) {
    return Boolean(c?.secretKey && c?.publicKey && c?.hmacSecret && Array.isArray(c.integrationIds) && c.integrationIds.length);
}

module.exports = {
    PROVIDER,
    HMAC_FIELDS,
    PaymobError,
    keyMode,
    signTransaction,
    transactionFromQuery,
    parseCallback,
    createCheckout,
    refund,
    testConnection,
    credentialsReady,
};

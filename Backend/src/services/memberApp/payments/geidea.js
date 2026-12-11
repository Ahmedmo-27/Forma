/**
 * Geidea (Egypt) for member app card payments, on the gym's own merchant
 * account. Same shape as paymob.js. Every call uses HTTP Basic auth with the
 * gym's merchant public key and API password; Forma never holds the money.
 *
 *   createCheckout  POST /payment-intent/api/v2/direct/session → hosted page URL
 *   parseCallback   POST callback: checked with the signature Geidea puts on it
 *                   GET return:    not signed by Geidea, so the order is read
 *                                  back from Geidea (server to server) instead
 *   refund          POST /pgw/api/v1/direct/refund
 *   testConnection  opens a 1 EGP session nobody pays (it lapses in 15 minutes)
 *
 * Signatures are HMAC-SHA256 keyed with the API password, Base64:
 *   session   publicKey + amount(2dp) + currency + merchantReferenceId + timestamp
 *   callback  publicKey + amount(2dp) + currency + orderId + status + merchantReferenceId + timeStamp
 *
 * GEIDEA_BASE_URL overrides https://api.merchant.geidea.net (tests, sandbox);
 * GEIDEA_HPP_URL overrides the hosted payment page the member is sent to.
 */
const crypto = require("crypto");
const { PaymentProviderError } = require("./errors");

const PROVIDER = "geidea";
const TIMEOUT_MS = 15000;
const OK = "000";
const SESSION_PATH = "/payment-intent/api/v2/direct/session";
const REFUND_PATH = "/pgw/api/v1/direct/refund";
const ORDER_PATH = "/pgw/api/v1/direct/order/";
const ORDER_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

class GeideaError extends PaymentProviderError {
    constructor(message, { status = 502, code = "GEIDEA_ERROR", detail = null } = {}) {
        super(message, { status, code, detail });
    }
}

function baseUrl() {
    return String(process.env.GEIDEA_BASE_URL || "https://api.merchant.geidea.net").replace(/\/+$/, "");
}

/** The hosted payment page; the session id goes on as the bare query string. */
function hppUrl(sessionId) {
    const base = String(process.env.GEIDEA_HPP_URL || "https://www.merchant.geidea.net/hpp/checkout/");
    return `${base.replace(/\?+$/, "")}?${encodeURIComponent(sessionId)}`;
}

/** Geidea signs amounts as decimals with two places: 900 → "900.00". */
function amountText(amount) {
    return Number(amount).toFixed(2);
}

/** "2026/12/11 09:05:03" (UTC), the format Geidea's own samples send. */
function timestampText(date = new Date()) {
    const p = (n) => String(n).padStart(2, "0");
    return `${date.getUTCFullYear()}/${p(date.getUTCMonth() + 1)}/${p(date.getUTCDate())} ${p(date.getUTCHours())}:${p(date.getUTCMinutes())}:${p(date.getUTCSeconds())}`;
}

function hmac(text, apiPassword) {
    return crypto.createHmac("sha256", String(apiPassword)).update(text, "utf8").digest("base64");
}

/** Signature for a new payment session. */
function signSession({ publicKey, amount, currency, merchantReferenceId, timestamp, apiPassword }) {
    return hmac(`${publicKey}${amountText(amount)}${currency}${merchantReferenceId}${timestamp}`, apiPassword);
}

/** Signature Geidea puts on a callback for one order. */
function signCallback({ publicKey, order, timeStamp, apiPassword }) {
    const text = [
        publicKey,
        amountText(order.amount),
        order.currency || "",
        order.orderId || "",
        order.status || "",
        order.merchantReferenceId || "",
        timeStamp || "",
    ].join("");
    return hmac(text, apiPassword);
}

function safeEqual(a, b) {
    const x = Buffer.from(String(a || ""), "utf8");
    const y = Buffer.from(String(b || ""), "utf8");
    return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

async function call(path, { method = "POST", credentials, body }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const auth = Buffer.from(`${credentials.publicKey}:${credentials.apiPassword}`, "utf8").toString("base64");
    let res;
    try {
        res = await fetch(`${baseUrl()}${path}`, {
            method,
            headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Basic ${auth}` },
            body: body ? JSON.stringify(body) : undefined,
            signal: controller.signal,
        });
    } catch (error) {
        throw new GeideaError("Could not reach Geidea. Try again.", { code: "GEIDEA_UNREACHABLE", detail: error?.message });
    } finally {
        clearTimeout(timer);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
        const detail = data ? JSON.stringify(data).slice(0, 300) : `HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) {
            throw new GeideaError("Geidea refused the public key or API password.", { status: 400, code: "GEIDEA_BAD_KEYS", detail });
        }
        throw new GeideaError("Geidea refused the request.", { status: 502, code: "GEIDEA_REJECTED", detail });
    }
    return data;
}

function splitName(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    return { first: parts[0] || "Member", last: parts.slice(1).join(" ") || "Member" };
}

/**
 * Start a hosted checkout for one order.
 * @returns {{ checkoutId, checkoutUrl, providerOrderId, reference }}
 */
async function createCheckout({ credentials, amountCents, currency = "EGP", reference, itemName, customer = {}, notificationUrl, redirectionUrl, now = new Date() }) {
    const amount = Number(amountText(amountCents / 100));
    const timestamp = timestampText(now);
    const { first, last } = splitName(customer.name);
    const body = {
        amount,
        currency,
        timestamp,
        merchantReferenceId: reference,
        signature: signSession({ publicKey: credentials.publicKey, amount, currency, merchantReferenceId: reference, timestamp, apiPassword: credentials.apiPassword }),
        paymentOperation: "Pay",
        callbackUrl: notificationUrl,
        returnUrl: redirectionUrl,
        language: "en",
        customer: {
            firstName: first,
            lastName: last,
            ...(customer.email ? { email: customer.email } : {}),
            ...(customer.phone ? { phoneNumber: String(customer.phone) } : {}),
        },
        order: { items: [{ merchantItemId: reference, name: String(itemName || "Order").slice(0, 50), count: 1, price: amount }] },
    };
    const data = await call(SESSION_PATH, { credentials, body });
    const sessionId = data?.session?.id;
    if (!sessionId || (data.responseCode != null && String(data.responseCode) !== OK)) {
        throw new GeideaError(String(data?.detailedResponseMessage || data?.responseMessage || "Geidea did not start the payment."), {
            detail: JSON.stringify(data || {}).slice(0, 300),
        });
    }
    return {
        checkoutId: String(sessionId),
        checkoutUrl: hppUrl(sessionId),
        providerOrderId: data.session.orderId ? String(data.session.orderId) : null,
        reference,
    };
}

const PAY_TYPES = /^(pay|sale|capture|authorizecapture)$/i;

/** One Geidea order (callback, fetch or refund reply) in Forma's provider-neutral shape. */
function eventFromOrder(order) {
    const txs = Array.isArray(order.transactions) ? order.transactions : [];
    const payTxs = txs.filter((t) => PAY_TYPES.test(String(t?.type || "")));
    const payTx = payTxs.find((t) => /^success$/i.test(String(t.status || ""))) || payTxs[payTxs.length - 1] || null;
    const lastTx = txs[txs.length - 1] || null;
    const status = String(order.status || "");
    const detailed = String(order.detailedStatus || "");
    const refunded = /refund/i.test(detailed) || Number(order.totalRefundedAmount) > 0;
    const voided = /void/i.test(detailed);
    const success = /^success$/i.test(status) && !refunded && !voided && (!detailed || /^(paid|captured)$/i.test(detailed));
    const codes = lastTx?.codes || {};
    const masked = payTx?.paymentMethod?.maskedCardNumber || order.paymentMethod?.maskedCardNumber || "";
    return {
        provider: PROVIDER,
        reference: String(order.merchantReferenceId || ""),
        transactionId: payTx?.transactionId ? String(payTx.transactionId) : order.orderId ? String(order.orderId) : null,
        providerOrderId: order.orderId ? String(order.orderId) : null,
        success,
        pending: !success && /^(initiated|inprogress|pending|authenticat)/i.test(status || detailed),
        refunded,
        voided,
        isRefundTransaction: /refund|void/i.test(String(lastTx?.type || "")),
        amountCents: Math.round(Number(order.amount) * 100),
        currency: String(order.currency || "").toUpperCase(),
        cardLast4: String(masked).replace(/\D/g, "").slice(-4) || null,
        message: String(codes.detailedResponseMessage || codes.responseMessage || detailed || "").slice(0, 200) || null,
    };
}

/** Read an order straight from Geidea; the answer is trusted because we asked. */
async function fetchOrder(orderId, credentials) {
    const data = await call(`${ORDER_PATH}${encodeURIComponent(orderId)}`, { method: "GET", credentials });
    if (!data?.order || (data.responseCode != null && String(data.responseCode) !== OK)) return null;
    return data.order;
}

/**
 * Check and read a Geidea callback.
 * @returns {Promise<{ valid: boolean, ignored?: boolean, event?: object }>}
 */
async function parseCallback({ method, body, query, credentials }) {
    if (!credentials?.publicKey || !credentials?.apiPassword) return { valid: false };

    if (String(method || "").toUpperCase() === "GET") {
        // The browser return is not signed: ask Geidea what happened to the order.
        const q = query || {};
        const orderId = String(q.orderId || q.OrderId || q.orderid || "");
        if (!ORDER_ID_RE.test(orderId)) return { valid: false, ignored: true };
        const order = await fetchOrder(orderId, credentials);
        if (!order) return { valid: false };
        return { valid: true, event: eventFromOrder(order) };
    }

    const payload = body && typeof body === "object" ? body : {};
    const order = payload.order && typeof payload.order === "object" ? payload.order : payload.orderId ? payload : null;
    if (!order) return { valid: false, ignored: true };
    const given = payload.signature || order.signature;
    const timeStamp = payload.timeStamp ?? payload.timestamp ?? order.timeStamp ?? order.timestamp;
    const expected = signCallback({ publicKey: credentials.publicKey, order, timeStamp, apiPassword: credentials.apiPassword });
    if (!safeEqual(expected, given)) return { valid: false };
    return { valid: true, event: eventFromOrder(order) };
}

/** Refund a paid order (full or part, in cents). Geidea refunds by order id. */
async function refund({ credentials, transactionId, providerOrderId, amountCents }) {
    const orderId = providerOrderId || transactionId;
    const data = await call(REFUND_PATH, {
        credentials,
        body: { orderId, refundAmount: Number(amountText(amountCents / 100)) },
    });
    if (!data || String(data.responseCode) !== OK) {
        throw new GeideaError(String(data?.detailedResponseMessage || data?.responseMessage || "Geidea did not accept the refund."), {
            status: 409,
            code: "REFUND_REFUSED",
            detail: JSON.stringify(data || {}).slice(0, 300),
        });
    }
    const txs = Array.isArray(data.order?.transactions) ? data.order.transactions : [];
    const refundTx = [...txs].reverse().find((t) => /refund/i.test(String(t?.type || "")));
    return { refundTransactionId: refundTx?.transactionId ? String(refundTx.transactionId) : String(data.order?.orderId || data.orderId || orderId) };
}

/** Check the keys by opening a 1 EGP session that nobody pays (it lapses). */
async function testConnection({ credentials, notificationUrl, redirectionUrl }) {
    await createCheckout({
        credentials,
        amountCents: 100,
        reference: `forma-test-${Date.now()}`,
        itemName: "Connection test",
        customer: { name: "Forma Test" },
        notificationUrl,
        redirectionUrl,
    });
    // Geidea keys carry no test/live marker.
    return { mode: null };
}

/** Owner-entered credentials are complete enough to take a payment. */
function credentialsReady(c) {
    return Boolean(c?.publicKey && c?.apiPassword);
}

module.exports = {
    PROVIDER,
    GeideaError,
    amountText,
    timestampText,
    signSession,
    signCallback,
    eventFromOrder,
    fetchOrder,
    parseCallback,
    createCheckout,
    refund,
    testConnection,
    credentialsReady,
};

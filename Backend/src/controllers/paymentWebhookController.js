/**
 * Payment provider callbacks for member app card payments (Phase 5).
 *
 *   POST /api/webhooks/:provider/:tenantSlug         server-to-server callback
 *   GET  /api/webhooks/:provider/:tenantSlug/return  where the payer's browser
 *        lands after paying; the app's in-app browser stops here and checks
 *        the order. Signed the same way, so it is recorded too (idempotent).
 *
 * No login: each request is trusted only when the gym's own secret verifies
 * its signature (or, for a Geidea return, when Geidea itself confirms the order). The tenant comes from the URL; everything after runs in that
 * tenant's context.
 */
const Tenant = require("../models/Tenant");
const logger = require("../utils/logger");
const { runAsPlatform, runWithTenant } = require("../context/tenantContext");
const { adapterFor, providerCredentials } = require("../services/memberApp/payments");
const { recordProviderEvent } = require("../services/memberApp/onlinePayments");

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

async function loadTenant(slug) {
    const clean = String(slug || "").toLowerCase();
    if (!SLUG_RE.test(clean)) return null;
    return runAsPlatform(
        () => Tenant.findOne({ slug: clean }).select("slug ownerUserId status settings.memberApp").lean().exec(),
        { reason: "payment_webhook" }
    );
}

/** Verify and apply one callback. Returns { status, outcome }. */
async function handle(req, method) {
    const adapter = adapterFor(req.params.provider);
    if (!adapter) return { status: 404, outcome: "unknown_provider" };
    const tenant = await loadTenant(req.params.tenantSlug);
    if (!tenant) return { status: 404, outcome: "unknown_gym" };
    const resolved = providerCredentials(tenant);
    if (!resolved || resolved.provider !== req.params.provider) return { status: 404, outcome: "provider_not_used" };

    const parsed = await adapter.parseCallback({ method, body: req.body, query: req.query, credentials: resolved.credentials });
    if (parsed.ignored) return { status: 200, outcome: "ignored" };
    if (!parsed.valid) {
        logger.warn("payment_webhook", "rejected callback with a bad signature", {
            provider: req.params.provider,
            tenant: tenant.slug,
            ip: req.ip,
        });
        return { status: 401, outcome: "bad_signature" };
    }
    const result = await runWithTenant({ tenantId: tenant._id, tenantSlug: tenant.slug }, () =>
        recordProviderEvent({ tenant, event: parsed.event })
    );
    logger.info("payment_webhook", "callback applied", {
        provider: req.params.provider,
        tenant: tenant.slug,
        outcome: result.outcome,
        orderId: result.order?._id ? String(result.order._id) : null,
    });
    return { status: 200, outcome: result.outcome, success: parsed.event.success };
}

const receiveCallback = async (req, res) => {
    try {
        const { status, outcome } = await handle(req, "POST");
        return res.status(status).json({ received: status === 200, outcome });
    } catch (error) {
        logger.error("payment_webhook", "callback failed", { error: error.message });
        // 500 lets the provider retry later.
        return res.status(500).json({ received: false });
    }
};

function page(title, text) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:90vh;margin:0;color:#111;text-align:center}main{max-width:22rem;padding:1.5rem}h1{font-size:1.3rem}p{color:#555}</style></head>
<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;
}

const returnPage = async (req, res) => {
    let success = false;
    try {
        const result = await handle(req, "GET");
        success = result.status === 200 && result.success === true;
    } catch (error) {
        logger.error("payment_webhook", "return page failed", { error: error.message });
    }
    res.set("Cache-Control", "no-store");
    res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
    return res.status(200).type("html").send(success
        ? page("Payment received", "You can go back to the app now.")
        : page("Payment not completed", "Go back to the app to try again."));
};

module.exports = { receiveCallback, returnPage };

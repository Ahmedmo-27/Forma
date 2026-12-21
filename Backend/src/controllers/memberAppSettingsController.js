/**
 * Owner settings for the member app: GET / PATCH /api/tenant/me/member-app.
 *
 * The owner can switch on only what Forma granted (feature keys app_*); trying
 * to switch on anything else is refused with 403 FEATURE_NOT_IN_PLAN. Switching
 * off is always allowed.
 */
const Tenant = require("../models/Tenant");
const { runAsPlatform } = require("../context/tenantContext");
const { populateEntitlement } = require("../utils/entitlementLoader");
const { scheduleLook } = require("../utils/classIcons");
const { writeAudit } = require("../utils/audit");
const {
    MODULE_KEYS,
    DEFAULT_HOLD_HOURS,
    DEFAULT_PROOF_HOURS,
    instapayHasDestination,
    memberAppEntitlements,
    trainingParts,
    resolveMemberAppConfig,
    unentitledSwitches,
} = require("../services/memberApp/config");
const {
    CREDENTIAL_FIELDS,
    PROVIDERS,
    encryptCredential,
    onlineConfigured,
    providerCredentials,
    secretHint,
    SECRET_FIELDS,
} = require("../services/memberApp/payments");
const { publicApiBase } = require("../services/memberApp/onlinePayments");

const SECTIONS = ["modules", "training", "guests", "catalog", "schedule", "home", "gallery", "booking"];

function plain(value) {
    if (!value) return {};
    return typeof value.toObject === "function" ? value.toObject() : { ...value };
}

function settingsView(tenant) {
    const raw = plain(tenant?.settings?.memberApp);
    const modules = plain(raw.modules);
    const catalog = plain(raw.catalog);
    const booking = plain(raw.booking);
    const atGym = plain(plain(raw.payments).atGym);
    const instapay = plain(plain(raw.payments).instapay);
    const online = plain(plain(raw.payments).online);
    const paymob = plain(online.paymob);
    const geidea = plain(online.geidea);
    return {
        modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, modules[key] === true])),
        training: trainingParts(raw.training),
        guests: { enabled: raw.guests?.enabled === true },
        catalog: {
            showPrices: catalog.showPrices !== false,
            contactWhatsapp: catalog.contactWhatsapp || "",
        },
        schedule: { look: scheduleLook(raw) },
        home: {
            showProgress: raw.home?.showProgress !== false,
            showClassOffer: raw.home?.showClassOffer !== false,
        },
        gallery: {
            enabled: raw.gallery?.enabled === true,
            locationIds: (raw.gallery?.locationIds || []).map(String),
        },
        booking: {
            windowDays: booking.windowDays ?? 7,
            cancelCutoffHours: booking.cancelCutoffHours ?? 2,
            maxActiveBookings: booking.maxActiveBookings ?? 3,
            ptCancelCutoffHours: booking.ptCancelCutoffHours ?? 12,
            ptPriorityDays: booking.ptPriorityDays ?? 2,
        },
        payments: {
            atGym: {
                enabled: atGym.enabled === true,
                holdHours: atGym.holdHours ?? DEFAULT_HOLD_HOURS,
            },
            instapay: {
                enabled: instapay.enabled === true,
                ipa: instapay.ipa || "",
                mobile: instapay.mobile || "",
                accountName: instapay.accountName || "",
                paymentLink: instapay.paymentLink || "",
                instructions: instapay.instructions || "",
                proofWithinHours: instapay.proofWithinHours ?? DEFAULT_PROOF_HOURS,
            },
            // Secrets never leave the server: only whether one is saved, and its last 4.
            online: {
                enabled: online.enabled === true,
                provider: online.provider || "paymob",
                paymob: {
                    publicKey: paymob.publicKey || "",
                    integrationIds: Array.isArray(paymob.integrationIds) ? paymob.integrationIds : [],
                    secretKeySet: Boolean(paymob.secretKey),
                    secretKeyHint: secretHint(paymob.secretKey),
                    hmacSecretSet: Boolean(paymob.hmacSecret),
                },
                geidea: {
                    publicKey: geidea.publicKey || "",
                    apiPasswordSet: Boolean(geidea.apiPassword),
                    apiPasswordHint: secretHint(geidea.apiPassword),
                },
                verifiedAt: online.verifiedAt || null,
                verifiedMode: online.verifiedMode || null,
            },
        },
    };
}

/** What each provider's owner must fill in before card payments can go on. */
const KEYS_REQUIRED_MESSAGES = {
    paymob: "Add your Paymob secret key, public key, HMAC secret and card integration ID before turning card payments on.",
    geidea: "Add your Geidea merchant public key and API password before turning card payments on.",
};
const SAVE_KEYS_FIRST = {
    paymob: "Save all your Paymob keys first.",
    geidea: "Save your Geidea public key and API password first.",
};

/** One provider's stored credentials, every field present. */
function storedCredentials(provider, value) {
    const before = plain(value);
    return Object.fromEntries((CREDENTIAL_FIELDS[provider] || []).map((field) => [
        field,
        field === "integrationIds"
            ? (Array.isArray(before.integrationIds) ? [...before.integrationIds] : [])
            : before[field] || "",
    ]));
}

/**
 * The stored online settings after applying the owner's changes (secrets
 * encrypted). Every provider's saved keys are kept, so switching provider and
 * back does not lose them.
 */
function mergeOnline(current, input) {
    const stored = plain(current);
    const provider = input?.provider || stored.provider || "paymob";
    const after = storedCredentials(provider, stored[provider]);
    let keysChanged = provider !== (stored.provider || "paymob");
    for (const [field, value] of Object.entries(plain(input?.[provider]))) {
        if (value === undefined) continue;
        if ((SECRET_FIELDS[provider] || []).includes(field)) {
            // Write-only: an empty value keeps the saved secret.
            if (!value) continue;
            after[field] = encryptCredential(provider, field, value);
            keysChanged = true;
        } else {
            const same = JSON.stringify(after[field]) === JSON.stringify(value);
            after[field] = value;
            if (!same) keysChanged = true;
        }
    }
    const others = Object.fromEntries(PROVIDERS
        .filter((p) => p !== provider && stored[p])
        .map((p) => [p, storedCredentials(p, stored[p])]));
    return {
        enabled: input?.enabled ?? stored.enabled === true,
        provider,
        ...others,
        [provider]: after,
        verifiedAt: keysChanged ? null : stored.verifiedAt || null,
        verifiedMode: keysChanged ? null : stored.verifiedMode || null,
    };
}


function responseFor(tenant) {
    return {
        settings: settingsView(tenant),
        entitlements: memberAppEntitlements(tenant),
        // What a member would get right now, so the panel can show it.
        effective: resolveMemberAppConfig(tenant, { viewer: "member" }),
    };
}

async function loadTenant(tenantId) {
    return runAsPlatform(() => populateEntitlement(Tenant.findById(tenantId)), {
        reason: "member_app_settings",
    });
}

const getMemberAppSettings = async (req, res, next) => {
    try {
        const tenant = await loadTenant(req.user.tenantId);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });
        return res.json(responseFor(tenant));
    } catch (error) {
        return next(error);
    }
};

const updateMemberAppSettings = async (req, res, next) => {
    try {
        const tenant = await loadTenant(req.user.tenantId);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });

        const body = req.body || {};
        const entitlements = memberAppEntitlements(tenant);
        const missing = unentitledSwitches(body.modules, entitlements, body.payments);
        if (missing.length) {
            return res.status(403).json({
                code: "FEATURE_NOT_IN_PLAN",
                features: missing,
                message: "Your plan does not include this yet. Ask Forma to add it.",
            });
        }

        const before = settingsView(tenant);
        const next = settingsView(tenant);
        for (const section of SECTIONS) {
            if (body[section]) next[section] = { ...next[section], ...body[section] };
        }
        for (const mode of ["atGym", "instapay"]) {
            if (body.payments?.[mode]) {
                next.payments = { ...next.payments, [mode]: { ...next.payments[mode], ...body.payments[mode] } };
            }
        }
        // Online keys are merged on the stored (encrypted) values, not the view.
        const online = mergeOnline(tenant.settings?.memberApp?.payments?.online, body.payments?.online);
        next.payments = { ...next.payments, online };
        if (online.enabled && !onlineConfigured({ settings: { memberApp: { payments: { online } } } })) {
            return res.status(400).json({
                code: "ONLINE_KEYS_REQUIRED",
                message: KEYS_REQUIRED_MESSAGES[online.provider] || KEYS_REQUIRED_MESSAGES.paymob,
            });
        }
        if (next.payments.instapay.enabled && !instapayHasDestination(next.payments.instapay)) {
            return res.status(400).json({
                code: "INSTAPAY_DETAILS_REQUIRED",
                message: "Add your InstaPay address, mobile number or payment link before turning InstaPay on.",
            });
        }

        // Write only this subdocument. A full tenant.save() re-validates the whole
        // gym, so an old value elsewhere would
        // block the owner from saving something unrelated.
        await runAsPlatform(
            () => Tenant.updateOne(
                { _id: tenant._id },
                { $set: { "settings.memberApp": next } },
                { runValidators: true }
            ).exec(),
            { reason: "member_app_settings" }
        );
        if (!tenant.settings) tenant.settings = {};
        tenant.settings.memberApp = next;

        await writeAudit({
            action: "member_app_settings_updated",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "tenant",
            targetId: tenant._id,
            meta: { before, after: settingsView(tenant) },
            req,
        });

        return res.json(responseFor(tenant));
    } catch (error) {
        return next(error);
    }
};

/**
 * POST /api/tenant/me/member-app/online/test: check the saved keys with the
 * provider (opens a 1 EGP checkout nobody pays) and remember that they work.
 */
const testOnlineConnection = async (req, res, next) => {
    try {
        const tenant = await loadTenant(req.user.tenantId);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });
        const resolved = providerCredentials(tenant);
        if (!resolved || !resolved.adapter.credentialsReady(resolved.credentials)) {
            return res.status(400).json({
                code: "ONLINE_KEYS_REQUIRED",
                message: SAVE_KEYS_FIRST[resolved?.provider] || SAVE_KEYS_FIRST.paymob,
            });
        }
        const base = publicApiBase(req);
        let result;
        try {
            result = await resolved.adapter.testConnection({
                credentials: resolved.credentials,
                notificationUrl: `${base}/api/webhooks/${resolved.provider}/${tenant.slug}`,
                redirectionUrl: `${base}/api/webhooks/${resolved.provider}/${tenant.slug}/return`,
            });
        } catch (error) {
            return res.status(error.statusCode && error.statusCode < 500 ? error.statusCode : 502).json({
                code: error.code || "ONLINE_TEST_FAILED",
                message: error.message || "The payment provider refused the keys.",
                detail: error.detail || null,
            });
        }
        const verifiedAt = new Date();
        await runAsPlatform(
            () => Tenant.updateOne(
                { _id: tenant._id },
                { $set: {
                    "settings.memberApp.payments.online.verifiedAt": verifiedAt,
                    "settings.memberApp.payments.online.verifiedMode": result.mode || null,
                } }
            ).exec(),
            { reason: "member_app_settings" }
        );
        tenant.settings.memberApp.payments.online.verifiedAt = verifiedAt;
        tenant.settings.memberApp.payments.online.verifiedMode = result.mode || null;
        await writeAudit({
            action: "member_app_online_verified",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "tenant",
            targetId: tenant._id,
            meta: { provider: resolved.provider, mode: result.mode || null },
            req,
        });
        return res.json({ ok: true, mode: result.mode || null, ...responseFor(tenant) });
    } catch (error) {
        return next(error);
    }
};

module.exports = { getMemberAppSettings, updateMemberAppSettings, testOnlineConnection, mergeOnline, settingsView };

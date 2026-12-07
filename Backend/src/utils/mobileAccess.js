/**
 * Member mobile app access.
 *
 * The Forma mobile app signs members in through the same member portal API as
 * the web portal. It identifies itself with `X-Forma-Client: mobile`; for those
 * requests the gym must hold the `mobile_app` entitlement (tenant type / plan
 * features, featureOverrides, or an active feature trial). A gym without it
 * keeps the web portal; only the app is refused.
 *
 * This is a product gate, not a security boundary: a client that leaves the
 * header out gets exactly the web portal access the member already has.
 */
const { getEffectiveFeatures } = require("../models/Tenant");
const { entitlementFromTenant } = require("./entitlementLoader");

const MOBILE_APP_FEATURE = "mobile_app";
const MOBILE_CLIENT_HEADER = "x-forma-client";

/** Tenant fields needed to compute effective features (plus the portal's own). */
const PORTAL_TENANT_FIELDS =
    "name slug status billing settings.branding settings.locale settings.memberApp settings.gymMode tenantTypeId planId featureOverrides featureTrials";

const MOBILE_APP_DENIED = {
    status: 403,
    code: "MOBILE_APP_NOT_ENABLED",
    message: "Your gym has not enabled the mobile app yet. You can still sign in on the web portal.",
};

function isMobileClient(req) {
    const value = req?.get?.(MOBILE_CLIENT_HEADER) ?? req?.headers?.[MOBILE_CLIENT_HEADER] ?? "";
    return String(value).trim().toLowerCase() === "mobile";
}

/** True when the gym's effective features include the mobile app. Expects a populated tenant. */
function tenantAllowsMobileApp(tenant, now = new Date()) {
    if (!tenant) return false;
    const features = getEffectiveFeatures(tenant, entitlementFromTenant(tenant), now);
    return features.includes(MOBILE_APP_FEATURE);
}

module.exports = {
    MOBILE_APP_FEATURE,
    MOBILE_CLIENT_HEADER,
    PORTAL_TENANT_FIELDS,
    MOBILE_APP_DENIED,
    isMobileClient,
    tenantAllowsMobileApp,
};

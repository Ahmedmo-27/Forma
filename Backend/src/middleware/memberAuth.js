const Tenant = require("../models/Tenant");
const Member = require("../models/Member");
const MemberPortalAccount = require("../models/MemberPortalAccount");
const logger = require("../utils/logger");
const { runWithTenant, runAsPlatform } = require("../context/tenantContext");
const { readMemberToken } = require("../utils/authCookies");
const { verifyMemberToken } = require("../utils/memberPortal");
const { tenantLoginDeniedPayload } = require("../utils/tenantLoginGate");
const { populateEntitlement } = require("../utils/entitlementLoader");
const {
    PORTAL_TENANT_FIELDS,
    MOBILE_APP_DENIED,
    isMobileClient,
    tenantAllowsMobileApp,
} = require("../utils/mobileAccess");
const { resolveMemberAppConfig, guestsAllowed } = require("../services/memberApp/config");
const { isFullMember } = require("../utils/memberPortal");

const GUEST_ACCESS_DISABLED = {
    code: "GUEST_ACCESS_DISABLED",
    message: "Guest accounts are turned off at your gym. Please ask reception.",
};

function unauthorized(res, code = "AUTH_MEMBER_SESSION_INVALID", message = "Please sign in again.") {
    return res.status(401).json({ code, message });
}

/**
 * Member portal auth. Accepts only member tokens (kind: "member"), so a staff
 * or platform session can never reach member routes and the other way round.
 *
 * Sets req.memberAuth = { memberId, tenantId, tenantSlug, accountId } and
 * req.tenant, then runs the rest of the request inside that gym's tenant context.
 */
async function protectMember(req, res, next) {
    const token = readMemberToken(req);
    if (!token) return unauthorized(res, "AUTH_MEMBER_NO_TOKEN", "Please sign in.");

    if (!process.env.JWT_SECRET) {
        return res.status(500).json({ message: "Server misconfigured: JWT_SECRET is missing" });
    }

    let decoded;
    try {
        decoded = verifyMemberToken(token);
    } catch {
        return unauthorized(res);
    }

    try {
        const mobile = isMobileClient(req);
        // Entitlement is always loaded: the member app config (modules, payment
        // modes) is worked out from it on every request, web and app alike.
        const tenant = await runAsPlatform(
            // populateEntitlement resolves the query itself; it returns a promise, not a query.
            () => populateEntitlement(Tenant.findById(decoded.tenantId).select(PORTAL_TENANT_FIELDS)),
            { reason: "member_portal_tenant_lookup" }
        );
        if (!tenant) return unauthorized(res);

        const denied = tenantLoginDeniedPayload(tenant);
        if (denied) {
            return res.status(denied.status).json({
                code: denied.code,
                message: denied.message,
                details: denied.details,
            });
        }

        // Turning the mobile app off for a gym also ends sessions already open in the app.
        if (mobile && !tenantAllowsMobileApp(tenant)) {
            return res.status(MOBILE_APP_DENIED.status).json({
                code: MOBILE_APP_DENIED.code,
                message: MOBILE_APP_DENIED.message,
            });
        }

        const tenantId = String(tenant._id);
        const tenantSlug = tenant.slug || null;

        // .exec() so the query runs inside the tenant context, not when awaited outside it.
        const [account, member] = await runWithTenant({ tenantId, tenantSlug }, () =>
            Promise.all([
                MemberPortalAccount.findOne({ member: decoded.id })
                    .select("tokenVersion disabled mustChangePassword")
                    .lean()
                    .exec(),
                Member.findById(decoded.id).select("status isMember memberId").lean().exec(),
            ])
        );
        if (!account || account.disabled || !member) return unauthorized(res);
        if ((Number(decoded.version) || 0) !== (Number(account.tokenVersion) || 0)) {
            return unauthorized(res, "AUTH_SESSION_REVOKED", "Your password was changed. Please sign in again.");
        }

        // Guests sign in only while the gym allows it; members always can.
        const viewer = isFullMember(member) ? "member" : "guest";
        if (viewer === "guest" && !guestsAllowed(tenant)) {
            return res.status(403).json({
                code: GUEST_ACCESS_DISABLED.code,
                message: GUEST_ACCESS_DISABLED.message,
            });
        }

        req.tenant = tenant;
        req.memberAppConfig = resolveMemberAppConfig(tenant, { viewer });
        req.memberAuth = {
            mobile,
            viewer,
            memberId: String(decoded.id),
            tenantId,
            tenantSlug,
            accountId: String(account._id),
            mustChangePassword: Boolean(account.mustChangePassword),
        };

        return runWithTenant({ tenantId, tenantSlug }, () => next());
    } catch (error) {
        logger.auth("error", "Member portal auth failed", { error: error.message });
        return res.status(500).json({ message: "Server error" });
    }
}

/**
 * Guards a member route behind a member app module (catalog, booking, ...).
 * The module must be granted by Forma AND switched on by the gym owner.
 * Use after protectMember.
 */
function requireMemberAppModule(moduleName) {
    return (req, res, next) => {
        if (req.memberAppConfig?.modules?.[moduleName] === true) return next();
        return res.status(403).json({
            code: "APP_MODULE_DISABLED",
            module: moduleName,
            message: "This is not available at your gym.",
        });
    };
}

/**
 * Mobile app only: the web member portal is read-only (QR, active package,
 * visits), so app modules (catalog, booking, ...) refuse web sessions with
 * 403 APP_ONLY. Use after protectMember.
 */
function requireMobileClient(req, res, next) {
    if (req.memberAuth?.mobile === true) return next();
    return res.status(403).json({
        code: "APP_ONLY",
        message: "This is available in the gym's mobile app.",
    });
}

/** Members only: guests (no member ID yet) get 403 MEMBERS_ONLY. Use after protectMember. */
function requireFullMember(req, res, next) {
    if (req.memberAuth?.viewer === "member") return next();
    return res.status(403).json({
        code: "MEMBERS_ONLY",
        message: "This is for members. Ask reception to subscribe.",
    });
}

module.exports = { protectMember, requireMemberAppModule, requireMobileClient, requireFullMember, GUEST_ACCESS_DISABLED };

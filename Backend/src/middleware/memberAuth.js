const Tenant = require("../models/Tenant");
const MemberPortalAccount = require("../models/MemberPortalAccount");
const logger = require("../utils/logger");
const { runWithTenant, runAsPlatform } = require("../context/tenantContext");
const { readMemberToken } = require("../utils/authCookies");
const { verifyMemberToken } = require("../utils/memberPortal");
const { tenantLoginDeniedPayload } = require("../utils/tenantLoginGate");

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
        const tenant = await runAsPlatform(
            () => Tenant.findById(decoded.tenantId).select("name slug status billing.deposit settings.branding settings.locale").exec(),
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

        const tenantId = String(tenant._id);
        const tenantSlug = tenant.slug || null;

        // .exec() so the query runs inside the tenant context, not when awaited outside it.
        const account = await runWithTenant({ tenantId, tenantSlug }, () =>
            MemberPortalAccount.findOne({ member: decoded.id })
                .select("tokenVersion disabled mustChangePassword")
                .lean()
                .exec()
        );
        if (!account || account.disabled) return unauthorized(res);
        if ((Number(decoded.version) || 0) !== (Number(account.tokenVersion) || 0)) {
            return unauthorized(res, "AUTH_SESSION_REVOKED", "Your password was changed. Please sign in again.");
        }

        req.tenant = tenant;
        req.memberAuth = {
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

module.exports = { protectMember };

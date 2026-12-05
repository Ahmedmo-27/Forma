const jwt = require("jsonwebtoken");
const Tenant = require("../models/Tenant");
const { runAsPlatform } = require("../context/tenantContext");
const {
    activeMembershipTenantIds,
    resolveMembership,
    withMembershipContext,
} = require("./staffMembership");
const { formatUserResponse } = require("./userAbilities");
const { setTenantAuthCookie } = require("./authCookies");
const { isCrossSiteAuthRequest } = require("./crossSiteAuth");
const { isTenantLoginBlocked, tenantLoginDeniedPayload } = require("./tenantLoginGate");

const SELECTION_TTL = "5m";
const SESSION_TTL = "8h";

function accessContextFor(tenant) {
    return {
        roleAccess: tenant?.roleAccess || null,
        planFeatures: null,
    };
}

/**
 * Active gym memberships for login picker (name, slug, role, status).
 * Hard-locked gyms (suspended / cancelled / deposit overdue) are omitted from
 * the picker; callers use `lockedMemberships` / `tenantLoginDeniedPayload` when
 * every membership is locked so login can return a clear subscription-expired error.
 *
 * @param {object} [options]
 * @param {boolean} [options.includeLocked=false] Include locked gyms with `locked: true`.
 */
async function loadLoginMemberships(user, options = {}) {
    const includeLocked = options.includeLocked === true;
    const ids = activeMembershipTenantIds(user);
    if (!ids.length) return [];

    const tenants = await runAsPlatform(
        () => Tenant.find({ _id: { $in: ids } })
            .select("name slug status billing.deposit")
            .lean(),
        { reason: "login membership tenant lookup" }
    );
    const byId = new Map(tenants.map((t) => [String(t._id), t]));
    const now = new Date();

    return ids
        .map((id) => {
            const tenant = byId.get(String(id));
            if (!tenant) return null;
            const locked = isTenantLoginBlocked(tenant, now);
            if (locked && !includeLocked) return null;
            const membership = resolveMembership(user, id);
            if (!membership) return null;
            return {
                tenantId: String(tenant._id),
                name: tenant.name || tenant.slug || "Gym",
                slug: tenant.slug || "",
                role: membership.role,
                locked: Boolean(locked),
                lockReason: locked ? (tenantLoginDeniedPayload(tenant, now)?.details?.reason || tenant.status) : null,
            };
        })
        .filter(Boolean);
}

function signSelectionToken(user) {
    return jwt.sign(
        {
            purpose: "tenant_selection",
            id: user._id.toString(),
            version: user.tokenVersion || 0,
        },
        process.env.JWT_SECRET,
        { expiresIn: SELECTION_TTL }
    );
}

function verifySelectionToken(token) {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.purpose !== "tenant_selection" || !decoded.id) {
        const error = new Error("Invalid selection token");
        error.statusCode = 401;
        throw error;
    }
    return decoded;
}

function signSessionToken(user, tenant, role) {
    return jwt.sign(
        {
            id: user._id.toString(),
            role,
            tenantId: String(tenant._id),
            tenantSlug: tenant.slug || null,
            version: user.tokenVersion || 0,
        },
        process.env.JWT_SECRET,
        { expiresIn: SESSION_TTL }
    );
}

function buildLoginResponse(req, res, user, tenant) {
    const contextual = withMembershipContext(user, tenant._id) || user;
    const role = contextual.role;
    const token = signSessionToken(user, tenant, role);
    const crossSite = isCrossSiteAuthRequest(req);
    setTenantAuthCookie(res, token, { crossSite });

    // Drop any poisoned in-memory auth entries (e.g. a failed mid-request
    // tokenVersion bump that never reached Mongo) so the fresh JWT is accepted.
    try {
        const { invalidateAuthContext } = require("../middleware/authContextCache");
        invalidateAuthContext({ userId: user._id });
    } catch {
        // Cache clear must never block login.
    }

    const formattedUser = formatUserResponse(contextual, {
        includeAccess: true,
        accessContext: accessContextFor(tenant),
        tenant,
    });
    formattedUser.tenantSlug = tenant.slug || null;
    formattedUser.tenantId = String(tenant._id);

    const body = {
        message: "Login successful",
        user: formattedUser,
    };
    if (crossSite) body.token = token;
    return body;
}

module.exports = {
    loadLoginMemberships,
    signSelectionToken,
    verifySelectionToken,
    signSessionToken,
    buildLoginResponse,
};

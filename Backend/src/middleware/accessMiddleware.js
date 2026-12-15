const {
    isRevoked,
    hasExplicitGrant,
    effectiveAreas,
    areaGrantKeys,
    explicitGrantKeys,
} = require("../utils/accessControl");
const { featureArea, isLegacyAccess } = require("../config/roleAccess");

function requestContext(req) {
    return {
        roleAccess: req.tenant?.roleAccess || null,
        planFeatures: Array.isArray(req.planFeatures) ? req.planFeatures : null,
    };
}

/**
 * 'deny'  — the role checklist removed this area and the user has no grant for the feature
 * 'allow' — the area is switched on in a way that turns on all its features
 *           (General Manager, an extra area for this role or user)
 * 'inherit' — keep the historical role allow-list
 *
 * This must agree with resolveEffectiveKeys, which builds the access list the
 * app shows. Otherwise a feature shows as on and the server answers 403.
 */
function roleAreaDecision(req, featureKey) {
    if (!req.user || req.user.role === "Owner") return "inherit";
    const area = featureArea(featureKey);
    if (!area) return "inherit";
    const context = requestContext(req);
    const legacy = isLegacyAccess({
        role: req.user.role,
        roleAccess: context.roleAccess,
        accessOverrides: req.user.accessOverrides,
    });
    if (legacy) return "inherit";
    const areas = effectiveAreas(req.user, context);
    if (!areas.includes(area)) {
        // A grant on the access page outlives the role checklist.
        return hasExplicitGrant(req.user, featureKey) ? "inherit" : "deny";
    }
    if (areaGrantKeys(req.user, context).includes(featureKey)) return "allow";
    return "inherit";
}

function featureDecision(req, featureKey, roles) {
    // Owner is the highest tenant role: every feature, regardless of route role lists.
    if (req.user?.role === "Owner") return "allow";
    if (isRevoked(req.user, featureKey)) return "deny";
    const gate = roleAreaDecision(req, featureKey);
    if (gate === "deny") return "deny";
    if (gate === "allow") return "allow";
    if (hasExplicitGrant(req.user, featureKey) || roles.includes(req.user.role)) return "allow";
    return "deny";
}

/**
 * Role check that also honors per-user grants and revokes, and the role checklist.
 */
function allowRoles(featureKey, ...roles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: "Not authorized" });
        }
        if (featureDecision(req, featureKey, roles) === "allow") return next();
        if (isRevoked(req.user, featureKey) || roleAreaDecision(req, featureKey) === "deny") {
            return res.status(403).json({
                message: "You do not have access to this feature",
                feature: featureKey,
            });
        }
        return res.status(403).json({
            message: `User role ${req.user.role} is not authorized to access this route`,
            feature: featureKey,
        });
    };
}

/**
 * Lets the request through when any listed feature is allowed.
 */
function allowAnyFeature(featureKeys, ...roles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: "Not authorized" });
        }
        const allowed = featureKeys.some((key) => featureDecision(req, key, roles) === "allow");
        if (allowed) return next();
        return res.status(403).json({
            message: "You do not have access to this feature",
            feature: featureKeys[0],
            features: featureKeys,
        });
    };
}

/**
 * Blocks a route group when a saved checklist, a per-user override, or the
 * General Manager default does not include this area. Untouched roles keep
 * their historical access.
 */
function requireAccess(area) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: "Not authorized" });
        }
        if (req.user.role === "Owner") return next();
        const context = requestContext(req);
        const legacy = isLegacyAccess({
            role: req.user.role,
            roleAccess: context.roleAccess,
            accessOverrides: req.user.accessOverrides,
        });
        if (legacy) return next();
        const areas = effectiveAreas(req.user, context);
        if (areas.includes(area)) return next();
        // A per-user grant inside this area still reaches its routes; each
        // route keeps its own feature check.
        if (explicitGrantKeys(req.user).some((key) => featureArea(key) === area)) return next();
        return res.status(403).json({
            message: "You do not have access to this feature",
            area,
        });
    };
}

/**
 * True when this person was given the feature beyond their role: a per-user
 * grant or an added area. Controllers that keep their own role list use this
 * so an extra given on the access page is not refused one layer down.
 */
function hasExtraAccess(req, featureKey) {
    if (!req?.user) return false;
    if (req.user.role === "Owner") return true;
    if (isRevoked(req.user, featureKey)) return false;
    const gate = roleAreaDecision(req, featureKey);
    if (gate === "deny") return false;
    return gate === "allow" || hasExplicitGrant(req.user, featureKey);
}

module.exports = { featureDecision, allowRoles, allowAnyFeature, requireAccess, roleAreaDecision, hasExtraAccess };

const { hasAccess, resolveEffectiveKeys, explicitGrantKeys, navExtrasFor, areaGrantKeys, effectiveAreas } = require("./accessControl");
const {
    userHasAllLocations,
    resolveAllowedLocationIds,
    toIdStrings,
} = require("./locationScope");

function resolveAbilities(user, context) {
    const commentKey = user?.role === "Coach" || user?.role === "Head Coach"
        ? "coach_notes"
        : "comments";
    const effective = context ? resolveEffectiveKeys(user, context) : null;
    const check = (key) => (effective ? effective.has(key) : hasAccess(user, key));
    return {
        canCommentOnMembers: check(commentKey),
        canRequestAssignment: check("request_assignment"),
        canRequestTakeover: check("request_takeover"),
        canSendWhatsAppTemplates: check("whatsapp_send"),
    };
}

function formatUserResponse(user, options = {}) {
    const context = options.accessContext || null;
    const tenant = options.tenant || context?.tenant || null;
    const base = {
        _id: user._id,
        name: user.name,
        email: user.email,
        username: user.username || null,
        mobile_number: user.mobile_number || null,
        role: user.role,
        monthlyTarget: user.monthlyTarget ?? 0,
        createdAt: user.createdAt,
        isBlocked: Boolean(user.isBlocked),
        restrictionType: user.restrictionType || null,
        suspendedUntil: user.suspendedUntil || null,
        blockedReason: user.blockedReason || null,
        blockedAt: user.blockedAt || null,
        mustChangePassword: Boolean(user.mustChangePassword),
        photo: user.photo || null,
    };

    if (user.role === "Sales" || user.role === "Coach" || user.role === "Head Coach") {
        base.abilities = resolveAbilities(user, context);
    }

    if (user.role === "Sales" || user.role === "Receptionist") {
        const effective = context ? resolveEffectiveKeys(user, context) : null;
        base.canViewPhones = effective ? effective.has("view_phones") : hasAccess(user, "view_phones");
    }

    if (options.includeAccess) {
        base.access = [...resolveEffectiveKeys(user, context)];
        base.grants = explicitGrantKeys(user);
        base.areaGrants = areaGrantKeys(user, context);
        base.effectiveAreas = context ? effectiveAreas(user, context) : undefined;
        base.navExtras = navExtrasFor(user, context);
    }

    if (user.accessOverrides) {
        base.accessOverrides = {
            add: user.accessOverrides.add || [],
            remove: user.accessOverrides.remove || [],
        };
    }

    const canAll = userHasAllLocations(user);
    base.canAccessAllLocations = canAll;
    base.allowedLocationIds = toIdStrings(user.allowedLocationIds);
    if (tenant || canAll) {
        const resolved = resolveAllowedLocationIds(user, tenant);
        base.resolvedLocationIds = resolved; // null = all
    }

    return base;
}

module.exports = { resolveAbilities, formatUserResponse };

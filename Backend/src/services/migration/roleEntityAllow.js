const { ENTITY_TYPES } = require("./entityRegistry");

/** Entity types each role may include during migration. */
const ROLE_ENTITY_ALLOW = {
    Sales: ["sales_ledger", "members", "contracts", "dropins"],
    "Sales Manager": [
        "sales_ledger", "members", "contracts", "dropins",
        "packages", "products", "retail_sales",
    ],
    "General Manager": [
        "sales_ledger", "members", "contracts", "dropins",
        "packages", "products", "retail_sales",
        "staff", "classes",
    ],
    Owner: [...ENTITY_TYPES],
};

function allowedEntityTypesForRole(role) {
    return ROLE_ENTITY_ALLOW[role] || ROLE_ENTITY_ALLOW.Sales;
}

function roleCanUseEntity(role, entityType) {
    if (!entityType || entityType === "unknown") return true;
    return allowedEntityTypesForRole(role).includes(entityType);
}

function applyRoleEntityGates(sections, role) {
    const allowed = new Set(allowedEntityTypesForRole(role));
    return (sections || []).map((section) => {
        if (!section.entityType || section.entityType === "unknown") return section;
        if (allowed.has(section.entityType)) return section;
        const issue = `Your role cannot import ${section.entityType} tables`;
        const rows = (section.rows || []).map((row) => ({
            ...row,
            include: false,
            status: "excluded",
            issues: [...new Set([...(row.issues || []), issue])],
        }));
        return {
            ...section,
            include: false,
            status: "excluded",
            rows,
            summary: {
                ...(section.summary || {}),
                included: 0,
                needsReview: 0,
                ready: 0,
            },
            roleBlocked: true,
            roleBlockReason: issue,
        };
    });
}

module.exports = {
    ROLE_ENTITY_ALLOW,
    allowedEntityTypesForRole,
    roleCanUseEntity,
    applyRoleEntityGates,
};

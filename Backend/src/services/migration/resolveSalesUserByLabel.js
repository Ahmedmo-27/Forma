const { resolveStaffUserByLabel } = require("./resolveStaffUserByLabel");

// Everyone a member can be assigned to as their sales rep (GM included).
const { SALES_ASSIGNEE_ROLES: SALES_ROLES } = require("../../utils/salesAssignment");

/**
 * Resolve a sheet salesman label to a Sales / Sales Manager user id (or pending staff entry).
 * Returns null when no confident match.
 */
async function resolveSalesUserByLabel(label, options = {}) {
    return resolveStaffUserByLabel(label, SALES_ROLES, options);
}

module.exports = {
    resolveSalesUserByLabel,
    SALES_ROLES,
};

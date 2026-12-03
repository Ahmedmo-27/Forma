const { resolveStaffUserByLabel } = require("./resolveStaffUserByLabel");

const SALES_ROLES = ["Sales", "Sales Manager"];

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

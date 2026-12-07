/**
 * Detectable migration entity types and their column/header fingerprints.
 */

const ENTITY_TYPES = [
    "sales_ledger",
    "members",
    "contracts",
    "packages",
    "locations",
    "staff",
    "dropins",
    "products",
    "retail_sales",
    "sessions",
    "unknown",
];

const COMMIT_ORDER = [
    "locations",
    "packages",
    "sessions",
    "staff",
    "products",
    "members",
    "contracts",
    "sales_ledger",
    "dropins",
    "retail_sales",
];

/** Roles that strongly signal each entity when present in columnMap / headers. */
const ENTITY_ROLE_WEIGHTS = {
    sales_ledger: { offer: 3, amount: 1.5, phone: 1.5, name: 1, date: 1, branch: 1 },
    members: { name: 2, phone: 2, gender: 1, source: 1, status: 0.5 },
    contracts: { name: 1, packageName: 2, startDate: 1.5, endDate: 1.5, amount: 1.5, phone: 0.5 },
    packages: { packageName: 2.5, duration: 2, amount: 1.5, freeze: 1, sessions: 1 },
    locations: { branch: 3, locationCode: 1.5, amount: 0.5 },
    staff: { name: 1.5, email: 3, role: 2, phone: 1 },
    dropins: { amount: 2, date: 1.5, branch: 1.5, name: 0.5, offer: 1 },
    products: { productName: 2.5, amount: 1.5, sku: 2, stock: 1, category: 1 },
    retail_sales: { receipt: 3, amount: 2, date: 1.5, paymentMethod: 1, items: 1.5 },
    sessions: { sessionName: 2.5, duration: 1.5, capacity: 1.5, category: 1 },
};

const SHEET_NAME_CUES = {
    sales_ledger: [/sales/i, /target/i, /ledger/i, /مبيعات/i, /اوردر/i],
    members: [/member/i, /guest/i, /client/i, /اعضاء/i, /أعضاء/i],
    contracts: [/contract/i, /subscription/i, /اشتراك/i],
    packages: [/package/i, /plan/i, /باق/i],
    locations: [/location/i, /branch/i, /فرع/i],
    staff: [/staff/i, /employee/i, /team/i, /موظ/i],
    dropins: [/drop[\s-]?in/i, /walk[\s-]?in/i],
    products: [/product/i, /inventory/i, /stock/i, /منتج/i],
    retail_sales: [/retail/i, /pos/i, /receipt/i, /فاتورة/i],
    sessions: [/^s*sessions?s*$/i, /class/i, /schedule/i, /حصة/i, /كلاس/i],
};

const ENTITY_THRESHOLD = 0.35;

function confidenceFromEntityScore(score) {
    if (score >= 0.65) return "high";
    if (score >= ENTITY_THRESHOLD) return "medium";
    return "low";
}

module.exports = {
    ENTITY_TYPES,
    COMMIT_ORDER,
    ENTITY_ROLE_WEIGHTS,
    SHEET_NAME_CUES,
    ENTITY_THRESHOLD,
    confidenceFromEntityScore,
};

/**
 * Seed built-in TenantTypes: Gym + Academy.
 * Idempotent: upserts by key.
 *
 * Usage:
 *   node src/scripts/seedTenantTypes.js [--dry-run]
 */

const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}

const { MODULE_KEYS, FEATURE_KEYS } = require("../config/featureRegistry");
const { ACCESS_CATALOG } = require("../config/accessCatalog");

const GYM_ROLES = [
    "Owner",
    "Receptionist",
    "Coach",
    "Head Coach",
    "Accountant",
    "Sales Manager",
    "Sales",
    "General Manager",
    "Retail",
];

const ACADEMY_ROLES = ["Owner", "General Manager", "Sales"];

/** Platinum-style full feature set for Gym. */
const GYM_FEATURES = [
    "members",
    "checkin",
    "packages",
    "shared_packages",
    "pt_tracking",
    "accounting",
    "exception_approvals",
    "sales_crm",
    "whatsapp",
    "excel_import",
    "exec_analytics",
    "funnels",
    "business_intelligence",
    "multi_branches",
    "inbox",
    ...MODULE_KEYS,
].filter((key) => FEATURE_KEYS.includes(key));

/** Focused Academy subset — no session-heavy / coach-heavy modules. */
const ACADEMY_FEATURES = [
    "members",
    "checkin",
    "packages",
    "shared_packages",
    "sales_crm",
    "whatsapp",
    "excel_import",
    "exception_approvals",
    "multi_branches",
    "inbox",
    "retail",
    "maintenance",
    "tasks",
    "reports_basic",
    "contacts",
    "staff_management",
    "access_control",
    "locations",
    "notifications",
].filter((key) => FEATURE_KEYS.includes(key));

const REVENUE_HEAVY_KEYS = new Set([
    "accounting_dashboard",
    "contracts",
    "refunds",
    "package_transfers",
    "retail_reports",
    "targets",
    "owner_dashboard",
]);

/** Catalog keys a Gym GM would inherit (near-owner, minus settings). */
function gymGmPrivilegeKeys() {
    return ACCESS_CATALOG.filter((f) => f.key !== "settings").map((f) => f.key);
}

/**
 * Academy GM: near-owner ops without full revenue / contracts / payments.
 */
function academyGmPrivilegeKeys() {
    return gymGmPrivilegeKeys().filter((key) => !REVENUE_HEAVY_KEYS.has(key));
}

function defaultOwnerKeys() {
    return ACCESS_CATALOG.filter((f) => f.defaultRoles.includes("Owner")).map((f) => f.key);
}

function defaultSalesKeys() {
    return ACCESS_CATALOG.filter((f) => f.defaultRoles.includes("Sales")).map((f) => f.key);
}

const DEFAULT_TENANT_TYPES = [
    {
        key: "gym",
        name: "Gym",
        description: "Full gym with sessions, schedule, and open-gym + session drop-ins.",
        features: GYM_FEATURES,
        allowedRoles: GYM_ROLES,
        defaultRoleAccess: {
            // Empty = use global defaults (Gym GM stays near-owner via accessCatalog).
        },
        limits: {
            maxMembers: 5000,
            maxStaff: 50,
            maxBranches: 10,
        },
        fairUseCaps: {
            storageGb: 50,
            whatsappMessagesMonthly: 5000,
        },
        behavior: {
            openGymDropIns: true,
            sessionDropIns: true,
            sessionsAndSchedule: true,
        },
        prices: [
            { periodMonths: 3, amount: 19500, currency: "EGP", isActive: true },
            { periodMonths: 6, amount: 36000, currency: "EGP", isActive: true },
            { periodMonths: 12, amount: 65000, currency: "EGP", isActive: true },
        ],
        visibility: "public",
        featured: true,
        sortOrder: 1,
        isActive: true,
        isBuiltIn: true,
    },
    {
        key: "academy",
        name: "Academy",
        description: "Academy / floor operations with Owner, GM, and Sales. Open-gym drop-ins only.",
        features: ACADEMY_FEATURES,
        allowedRoles: ACADEMY_ROLES,
        defaultRoleAccess: {
            Owner: defaultOwnerKeys(),
            "General Manager": academyGmPrivilegeKeys(),
            Sales: defaultSalesKeys(),
        },
        limits: {
            maxMembers: 1000,
            maxStaff: 15,
            maxBranches: 2,
        },
        fairUseCaps: {
            storageGb: 25,
            whatsappMessagesMonthly: 2000,
        },
        behavior: {
            openGymDropIns: true,
            sessionDropIns: false,
            sessionsAndSchedule: false,
        },
        prices: [
            { periodMonths: 3, amount: 10500, currency: "EGP", isActive: true },
            { periodMonths: 6, amount: 19000, currency: "EGP", isActive: true },
            { periodMonths: 12, amount: 35000, currency: "EGP", isActive: true },
        ],
        visibility: "public",
        featured: false,
        sortOrder: 2,
        isActive: true,
        isBuiltIn: true,
    },
];

async function seedTenantTypes(options = {}) {
    const isDryRun = options.isDryRun || process.argv.includes("--dry-run");
    console.log(`\n=== Seeding Tenant Types ${isDryRun ? "[DRY RUN]" : "[LIVE]"} ===\n`);

    const TenantType = require("../models/TenantType");
    const results = [];

    // Rename legacy plural key if present.
    if (!isDryRun) {
        const legacy = await TenantType.findOne({ key: "academies" });
        if (legacy) {
            const existingAcademy = await TenantType.findOne({ key: "academy" });
            if (!existingAcademy) {
                legacy.key = "academy";
                legacy.name = "Academy";
                await legacy.save();
                console.log("Renamed TenantType key academies → academy");
            } else {
                console.log("Both academies and academy exist; leaving academies for manual cleanup");
            }
        }
    }

    for (const typeDef of DEFAULT_TENANT_TYPES) {
        console.log(`Type [${typeDef.key}]: ${typeDef.name}`);
        console.log(`  Features (${typeDef.features.length}): ${typeDef.features.slice(0, 8).join(", ")}...`);
        console.log(`  Roles: ${typeDef.allowedRoles.join(", ")}`);
        console.log(
            `  Behavior: openGym=${typeDef.behavior.openGymDropIns} sessionDropIns=${typeDef.behavior.sessionDropIns} sessions=${typeDef.behavior.sessionsAndSchedule}`
        );
        console.log(
            `  Prices: ${typeDef.prices.map((p) => `${p.periodMonths}m=${p.amount}`).join(", ")}`
        );

        if (!isDryRun) {
            const doc = await TenantType.findOneAndUpdate(
                { key: typeDef.key },
                { $set: typeDef },
                { new: true, upsert: true, setDefaultsOnInsert: true }
            );
            results.push(doc);
        } else {
            results.push(typeDef);
        }
    }

    console.log(`\nSuccessfully processed ${results.length} tenant types.\n`);
    return results;
}

if (require.main === module) {
    const connectDB = require("../config/db");
    connectDB().then(async () => {
        try {
            await seedTenantTypes();
            process.exit(0);
        } catch (err) {
            console.error("TenantType seeding failed:", err);
            process.exit(1);
        }
    });
}

module.exports = {
    seedTenantTypes,
    DEFAULT_TENANT_TYPES,
    GYM_FEATURES,
    ACADEMY_FEATURES,
    ACADEMY_ROLES,
    GYM_ROLES,
    academyGmPrivilegeKeys,
};

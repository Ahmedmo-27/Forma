/**
 * Migrate tenants from Plan + gymMode → TenantType + periodMonths + priceOverride.
 *
 * Mapping:
 *   settings.gymMode === "gym_sessions" → type key "gym"
 *   else → type key "academy"
 *
 * Billing:
 *   monthly×3 → 3m, monthly×6 → 6m, yearly×1 → 12m; nearest otherwise
 *   snapshot charged amount into priceOverride when it differs from type template
 *
 * Features:
 *   preserve effective features via featureOverrides.add delta
 *
 * Usage:
 *   node src/scripts/migrateToTenantTypes.js [--dry-run]
 */

const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}

const { seedTenantTypes } = require("./seedTenantTypes");
const { retireLegacyPlans } = require("./retireLegacyPlans");
const {
    getEffectiveFeatures,
    resolvePeriodMonths,
} = require("../models/Tenant");
const { resolveTypePrice } = require("../models/TenantType");
const { applyDefaultRoleAccess, featureOverrideDelta } = require("../utils/tenantTypeAccess");
const { periodMonths: cycleToMonths } = require("../services/billing/billingDuration");

function nearestPeriod(months) {
    if (months == null || !Number.isFinite(Number(months))) return 12;
    const n = Number(months);
    if (n <= 4) return 3;
    if (n <= 9) return 6;
    return 12;
}

function mapPeriodFromBilling(billing) {
    if (!billing) return 12;
    const explicit = Number(billing.periodMonths);
    if (explicit === 3 || explicit === 6 || explicit === 12) return explicit;
    const months = cycleToMonths(billing.cycle, billing.intervalCount);
    return nearestPeriod(months);
}

function estimateLegacyAmount(tenant, plan) {
    const cycle = tenant.billing?.cycle;
    const count = Math.max(1, Math.floor(Number(tenant.billing?.intervalCount) || 1));
    if (cycle === "lifetime") {
        return tenant.billing?.lifetime?.amountPaid ?? null;
    }
    if (cycle === "yearly") {
        return (plan?.priceYearly ?? null) != null ? Number(plan.priceYearly) * count : null;
    }
    if (cycle === "monthly" && plan?.priceMonthly != null) {
        return Number(plan.priceMonthly) * count;
    }
    return null;
}

async function migrateToTenantTypes(options = {}) {
    const isDryRun = options.isDryRun || process.argv.includes("--dry-run");
    console.log(`\n=== Migrate to Tenant Types ${isDryRun ? "[DRY RUN]" : "[LIVE]"} ===\n`);

    const Tenant = require("../models/Tenant");
    const TenantType = require("../models/TenantType");
    const Plan = require("../models/Plan");

    await seedTenantTypes({ isDryRun });

    const gymType = await TenantType.findOne({ key: "gym" });
    const academyType = await TenantType.findOne({ key: "academy" });
    if (!isDryRun && (!gymType || !academyType)) {
        throw new Error("Built-in tenant types missing after seed");
    }

    const tenants = await Tenant.find({ isSoftDeleted: { $ne: true } }).populate("planId");
    let updated = 0;
    let skipped = 0;

    for (const tenant of tenants) {
        const gymMode = String(tenant.settings?.gymMode || "").toLowerCase();
        const typeKey = gymMode === "gym_sessions" ? "gym" : "academy";
        const tenantType = typeKey === "gym" ? gymType : academyType;

        if (!tenantType && !isDryRun) {
            console.warn(`Skip ${tenant.slug}: type ${typeKey} missing`);
            skipped += 1;
            continue;
        }

        const period = mapPeriodFromBilling(tenant.billing);
        const currentFeatures = getEffectiveFeatures(tenant, tenant.planId);
        const typeFeatures = (tenantType || { features: [] }).features || [];
        const delta = featureOverrideDelta(currentFeatures, typeFeatures);

        const existingAdd = new Set(tenant.featureOverrides?.add || []);
        delta.add.forEach((f) => existingAdd.add(f));

        const template = tenantType ? resolveTypePrice(tenantType, period) : null;
        const legacyAmount = estimateLegacyAmount(tenant, tenant.planId);
        let priceOverride = tenant.billing?.priceOverride || null;
        if (
            legacyAmount != null &&
            template &&
            Math.abs(Number(legacyAmount) - Number(template.amount)) > 0.009
        ) {
            priceOverride = {
                amount: Number(legacyAmount),
                currency: "EGP",
                note: "Migrated from legacy plan pricing",
                updatedAt: new Date(),
            };
        }

        console.log(
            `${tenant.slug}: gymMode=${gymMode || "gym"} → ${typeKey}, period=${period}m` +
                (delta.add.length ? `, preserveFeatures=+${delta.add.length}` : "") +
                (priceOverride ? `, priceOverride=${priceOverride.amount}` : "")
        );

        if (isDryRun) {
            updated += 1;
            continue;
        }

        tenant.tenantTypeId = tenantType._id;
        if (!tenant.billing) tenant.billing = {};
        tenant.billing.periodMonths = period;
        // Keep cycle/intervalCount readable for legacy code paths.
        if (period === 12) {
            tenant.billing.cycle = tenant.billing.cycle === "lifetime" ? "lifetime" : "yearly";
            tenant.billing.intervalCount = tenant.billing.cycle === "lifetime" ? 1 : 1;
        } else {
            if (tenant.billing.cycle !== "lifetime") {
                tenant.billing.cycle = "monthly";
                tenant.billing.intervalCount = period;
            }
        }
        if (priceOverride) tenant.billing.priceOverride = priceOverride;
        tenant.markModified("billing");

        tenant.featureOverrides = {
            add: [...existingAdd],
            remove: tenant.featureOverrides?.remove || [],
        };
        tenant.markModified("featureOverrides");

        applyDefaultRoleAccess(tenant, tenantType, { force: false });

        // Stop writing new meaning into gymMode; mirror for temporary read-compat.
        if (!tenant.settings) tenant.settings = {};
        tenant.settings.gymMode = typeKey === "gym" ? "gym_sessions" : "gym";
        tenant.markModified("settings");

        await tenant.save();
        updated += 1;
    }

    if (!isDryRun) {
        await retireLegacyPlans({ isDryRun: false });
    } else {
        await retireLegacyPlans({ isDryRun: true });
    }

    console.log(`\nDone. updated=${updated} skipped=${skipped}\n`);
    return { updated, skipped };
}

if (require.main === module) {
    const connectDB = require("../config/db");
    connectDB().then(async () => {
        try {
            await migrateToTenantTypes();
            process.exit(0);
        } catch (err) {
            console.error("Migration failed:", err);
            process.exit(1);
        }
    });
}

module.exports = { migrateToTenantTypes, mapPeriodFromBilling, nearestPeriod };

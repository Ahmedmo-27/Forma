/**
 * Point every tenant at the built-in Gym TenantType and delete the retired
 * settings.gymMode field, so the type is the only thing that decides what a gym can do.
 *
 * Dry run by default; pass --apply to write.
 *
 * Usage:
 *   node src/scripts/repointTenantsToGymType.js            # dev (test DB), dry run
 *   node src/scripts/repointTenantsToGymType.js --apply    # dev, write
 *   node src/scripts/repointTenantsToGymType.js --prod --apply
 */

const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
const isProd = process.argv.includes("--prod");
if (isProd) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}
require("dns").setServers(["1.1.1.1", "8.8.8.8"]);

const PROD_DB_NAME = "prod";
const RETIRED_FIELD = "settings.gymMode";

async function repointTenantsToGymType({ apply = false } = {}) {
    const mongoose = require("mongoose");
    const Tenant = require("../models/Tenant");
    const TenantType = require("../models/TenantType");
    const { seedTenantTypes } = require("./seedTenantTypes");
    const { applyDefaultRoleAccess } = require("../utils/tenantTypeAccess");

    const dbName = mongoose.connection.db.databaseName;
    if ((dbName === PROD_DB_NAME) !== isProd) {
        throw new Error(
            `Connected to "${dbName}" but --prod was ${isProd ? "given" : "not given"}. Refusing to run.`
        );
    }
    console.log(`\n=== Repoint tenants to Gym type on "${dbName}" ${apply ? "[APPLY]" : "[DRY RUN]"} ===\n`);

    await seedTenantTypes({ isDryRun: !apply });
    const gymType = await TenantType.findOne({ key: "gym" }).lean();
    if (!gymType) throw new Error('Built-in TenantType "gym" not found (run seedTenantTypes first)');

    const types = await TenantType.find({}).select("key").lean();
    const keyById = new Map(types.map((t) => [String(t._id), t.key]));

    // Read raw documents: the schema no longer knows settings.gymMode.
    const tenants = await Tenant.collection
        .find({}, { projection: { slug: 1, tenantTypeId: 1, roleAccess: 1, [RETIRED_FIELD]: 1 } })
        .toArray();

    let changed = 0;
    for (const tenant of tenants) {
        const currentId = tenant.tenantTypeId ? String(tenant.tenantTypeId) : null;
        const currentKey = currentId ? keyById.get(currentId) || `missing(${currentId})` : "none";
        const onGym = currentId === String(gymType._id);
        const hasRetired = tenant.settings && Object.prototype.hasOwnProperty.call(tenant.settings, "gymMode");
        if (onGym && !hasRetired) continue;

        const notes = [];
        if (!onGym) notes.push(`type ${currentKey} → gym`);
        if (hasRetired) notes.push(`drop gymMode "${tenant.settings.gymMode}"`);
        console.log(`${tenant.slug}: ${notes.join(", ")}`);
        changed += 1;
        if (!apply) continue;

        const update = { $unset: { [RETIRED_FIELD]: "" } };
        if (!onGym) {
            update.$set = { tenantTypeId: gymType._id };
            // Only fills role access for a tenant that never had any; existing grants stay.
            const probe = { roleAccess: tenant.roleAccess };
            if (applyDefaultRoleAccess(probe, gymType, { force: false })) {
                update.$set.roleAccess = probe.roleAccess;
            }
        }
        await Tenant.collection.updateOne({ _id: tenant._id }, update);
    }

    console.log(`\n${changed} of ${tenants.length} tenant(s) ${apply ? "updated" : "would change"}.`);
    if (apply && changed) {
        console.log("Restart the API (or wait for the tenant cache to expire) so the change is picked up.");
    }
    return { changed, total: tenants.length };
}

if (require.main === module) {
    const connectMongo = require("../config/connectMongo");
    connectMongo()
        .then(() => repointTenantsToGymType({ apply: process.argv.includes("--apply") }))
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("Repoint failed:", err.message);
            process.exit(1);
        });
}

module.exports = { repointTenantsToGymType };

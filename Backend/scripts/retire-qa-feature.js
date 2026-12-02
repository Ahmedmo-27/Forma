/**
 * One-shot: remove leftover qa_feature from catalog + entitlements.
 * Usage:
 *   node scripts/retire-qa-feature.js
 *   node scripts/retire-qa-feature.js --prod
 */
const path = require("path");
const dns = require("dns");
const dotenv = require("dotenv");

// Node SRV lookups sometimes fail on the system resolver; Google/Cloudflare work here.
dns.setServers(["8.8.8.8", "1.1.1.1"]);
dns.setDefaultResultOrder("ipv4first");

dotenv.config({ path: path.resolve(__dirname, "../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../prod.env"), override: true });
}

const mongoose = require("mongoose");

const KEY = "qa_feature";
const SNAPSHOT_PATH = "billing.lifetime.featureSnapshot";

async function main() {
    const uri = process.env.MONGO_URI;
    if (!uri) {
        throw new Error("MONGO_URI is missing (load .env or pass --prod)");
    }
    // Avoid printing credentials; show only db name / host hint.
    const safe = uri.replace(/\/\/([^:/@]+):([^@]+)@/, "//$1:***@");
    console.log("connecting:", safe);

    await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 30000,
    });
    const db = mongoose.connection.db;

    const before = await db.collection("features").findOne({ key: KEY });
    console.log("before:", before ? { key: before.key, name: before.name } : null);

    const deleted = await db.collection("features").deleteMany({ key: KEY });
    const plans = await db.collection("plans").updateMany(
        { features: KEY },
        { $pull: { features: KEY } }
    );
    const types = await db.collection("tenanttypes").updateMany(
        { features: KEY },
        { $pull: { features: KEY } }
    );
    const snaps = await db.collection("tenants").updateMany(
        { [SNAPSHOT_PATH]: KEY },
        { $pull: { [SNAPSHOT_PATH]: KEY } }
    );
    const overrides = await db.collection("tenants").updateMany(
        {
            $or: [
                { "featureOverrides.add": KEY },
                { "featureOverrides.remove": KEY },
            ],
        },
        {
            $pull: {
                "featureOverrides.add": KEY,
                "featureOverrides.remove": KEY,
            },
        }
    );

    const after = await db.collection("features").findOne({ key: KEY });
    console.log({
        deletedFeatures: deleted.deletedCount,
        plansModified: plans.modifiedCount,
        tenantTypesModified: types.modifiedCount,
        snapshotsModified: snaps.modifiedCount,
        overridesModified: overrides.modifiedCount,
        after,
    });

    await mongoose.disconnect();
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

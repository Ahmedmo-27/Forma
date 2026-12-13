/**
 * Backfill: give old subscriptions the package snapshot they were never saved with.
 *
 * Reports and the member list filter by packageSnapshot.activityType and read a
 * missing value as "gym". Subscriptions sold before snapshots existed (or
 * imported without one) have packageSnapshot null, so a sessions package with
 * no snapshot was hidden under Type = Sessions. This script:
 *   - packageSnapshot null       → builds the snapshot from the linked package
 *   - snapshot without activityType → copies activityType/categoryId from the package
 * Rows whose package no longer exists are left alone and counted. Idempotent.
 *
 * Usage:
 *   node src/scripts/backfillSnapshotActivityType.js [--dry-run] [--tenant=<slug|id>] [--prod]
 *   npm run migrate:snapshot-activity-type -- [--dry-run]
 *
 * --prod loads MONGO_URI from repo-root prod.env (override).
 */

const path = require("path");
const dns = require("dns");
const dotenv = require("dotenv");
const mongoose = require("mongoose");

// Atlas SRV lookups fail on some local resolvers.
dns.setServers(["8.8.8.8", "1.1.1.1"]);

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}

const Tenant = require("../models/Tenant");
const Member = require("../models/Member");
const Package = require("../models/Package");
const { runAsPlatform } = require("../context/tenantContext");
const { buildPackageSnapshot } = require("../utils/packageSnapshot");

function parseArgs(argv = process.argv.slice(2)) {
    const options = { isDryRun: false, tenant: null };
    for (const arg of argv) {
        if (arg === "--dry-run") options.isDryRun = true;
        else if (arg.startsWith("--tenant=")) options.tenant = arg.slice("--tenant=".length).trim();
    }
    return options;
}

function needsBackfill(sub) {
    if (!sub?.package) return false;
    return !sub.packageSnapshot || sub.packageSnapshot.activityType == null;
}

/** The $set for one subscription, or null when its package is gone. */
function subscriptionFix(sub, pkg) {
    if (!pkg) return null;
    if (!sub.packageSnapshot) {
        return { "subscriptions.$[s].packageSnapshot": buildPackageSnapshot(pkg) };
    }
    const activityType = pkg.activityType || "gym";
    return {
        "subscriptions.$[s].packageSnapshot.activityType": activityType,
        "subscriptions.$[s].packageSnapshot.categoryId":
            activityType === "sessions" ? (pkg.categoryId || null) : null,
    };
}

async function backfillSnapshotActivityType(options = parseArgs()) {
    const { isDryRun } = options;
    console.log(`\n=== Backfill subscription snapshot activity type ${isDryRun ? "[DRY RUN]" : "[LIVE]"} ===\n`);

    return runAsPlatform(async () => {
        let tenants = await Tenant.find().select("_id slug name").sort({ createdAt: 1 }).lean();
        if (options.tenant) {
            tenants = tenants.filter((t) => t.slug === options.tenant || String(t._id) === options.tenant);
            if (!tenants.length) throw new Error(`Tenant not found: ${options.tenant}`);
        }

        const totals = { fixed: 0, byType: {}, missingPackage: 0 };

        for (const tenant of tenants) {
            const members = await Member.collection.find({
                tenantId: tenant._id,
                subscriptions: {
                    $elemMatch: {
                        package: { $ne: null },
                        $or: [{ packageSnapshot: null }, { "packageSnapshot.activityType": null }],
                    },
                },
            }, { projection: { subscriptions: 1 } }).toArray();
            if (!members.length) continue;

            const pkgIds = new Set();
            for (const m of members) {
                for (const sub of m.subscriptions || []) {
                    if (needsBackfill(sub)) pkgIds.add(String(sub.package));
                }
            }
            const packages = await Package.collection
                .find({ _id: { $in: [...pkgIds].map((id) => new mongoose.Types.ObjectId(id)) } })
                .toArray();
            const pkgById = new Map(packages.map((p) => [String(p._id), p]));

            const ops = [];
            for (const m of members) {
                for (const sub of m.subscriptions || []) {
                    if (!needsBackfill(sub)) continue;
                    const pkg = pkgById.get(String(sub.package));
                    const set = subscriptionFix(sub, pkg);
                    if (!set) {
                        totals.missingPackage += 1;
                        continue;
                    }
                    const type = pkg.activityType || "gym";
                    totals.byType[type] = (totals.byType[type] || 0) + 1;
                    totals.fixed += 1;
                    ops.push({
                        updateOne: {
                            filter: { _id: m._id, tenantId: tenant._id },
                            update: { $set: set },
                            arrayFilters: [{ "s._id": sub._id }],
                        },
                    });
                }
            }

            console.log(`-- ${tenant.name || tenant.slug}: ${ops.length} subscription(s)`);
            if (isDryRun) continue;
            for (let i = 0; i < ops.length; i += 500) {
                await Member.collection.bulkWrite(ops.slice(i, i + 500), { ordered: false });
            }
        }

        console.log(`\nDone: ${totals.fixed} subscription(s) ${isDryRun ? "would be " : ""}fixed`, totals.byType);
        if (totals.missingPackage) console.log(`Skipped ${totals.missingPackage} whose package no longer exists.`);
        return totals;
    }, { reason: "backfill_snapshot_activity_type" });
}

if (require.main === module) {
    const connectDB = require("../config/db");
    connectDB().then(async () => {
        try {
            await backfillSnapshotActivityType();
            await mongoose.disconnect();
            process.exit(0);
        } catch (err) {
            console.error("[FATAL] Backfill failed:", err.message);
            try { await mongoose.disconnect(); } catch (_) { /* ignore */ }
            process.exit(1);
        }
    });
}

module.exports = { backfillSnapshotActivityType, subscriptionFix, needsBackfill, parseArgs };

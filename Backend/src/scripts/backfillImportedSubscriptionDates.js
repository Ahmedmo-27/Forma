/**
 * Backfill: date imported contracts by their sale date, not their import date.
 *
 * Contracts brought in through the sheet import used to be saved with
 * subscription.createdAt = the moment of the import. Reports that read
 * createdAt (today's sales, the contracts list, exports) then counted that
 * revenue on the import day. The import now stamps createdAt = startDate;
 * this script fixes the contracts imported before that change.
 *
 * A subscription is treated as imported when all of these hold:
 *   - it was created during a sales-sheet MigrationJob run (createdAt inside
 *     the job's createdAt…updatedAt window),
 *   - by the user who ran that job (subscription.createdBy = job.createdBy),
 *   - on a member whose userlog has a "Migration import" entry in that window.
 * Its createdAt / updatedAt are then set to its startDate. Idempotent.
 *
 * Usage:
 *   node src/scripts/backfillImportedSubscriptionDates.js [--dry-run] [--tenant=<slug|id>] [--prod]
 *   npm run migrate:imported-subscription-dates -- [--dry-run]
 *
 * --prod loads MONGO_URI from repo-root prod.env (override).
 */

const path = require("path");
const dotenv = require("dotenv");
const mongoose = require("mongoose");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}

const Tenant = require("../models/Tenant");
const Member = require("../models/Member");
const MigrationJob = require("../models/MigrationJob");
const { runAsPlatform, runWithTenant } = require("../context/tenantContext");

const WINDOW_SLACK_MS = 60 * 1000;
const SAME_DAY_MS = 24 * 60 * 60 * 1000;
const IMPORT_LOG_RE = /^Migration (shared )?import/;

function parseArgs(argv = process.argv.slice(2)) {
    const options = { isDryRun: false, tenant: null };
    for (const arg of argv) {
        if (arg === "--dry-run") options.isDryRun = true;
        else if (arg.startsWith("--tenant=")) options.tenant = arg.slice("--tenant=".length).trim();
    }
    return options;
}

function inWindow(date, from, to) {
    const ms = date ? new Date(date).getTime() : NaN;
    return Number.isFinite(ms) && ms >= from && ms <= to;
}

/** Subscription fixes for one tenant: [{ memberId, subId, startDate }]. */
async function findImportedSubscriptions() {
    const jobs = await MigrationJob.find({ type: "sales_sheet" })
        .select("createdAt updatedAt createdBy")
        .lean();
    const fixes = new Map();

    for (const job of jobs) {
        const from = new Date(job.createdAt).getTime() - WINDOW_SLACK_MS;
        const to = new Date(job.updatedAt || job.createdAt).getTime() + WINDOW_SLACK_MS;
        const importer = String(job.createdBy);

        const members = await Member.find({
            subscriptions: {
                $elemMatch: {
                    createdBy: job.createdBy,
                    createdAt: { $gte: new Date(from), $lte: new Date(to) },
                },
            },
        })
            .select("_id subscriptions._id subscriptions.createdAt subscriptions.createdBy subscriptions.startDate userlog.text userlog.createdAt")
            .lean();

        for (const member of members) {
            const importedHere = (member.userlog || []).some(
                (log) => IMPORT_LOG_RE.test(String(log.text || "")) && inWindow(log.createdAt, from, to),
            );
            if (!importedHere) continue;

            for (const sub of member.subscriptions || []) {
                if (String(sub.createdBy) !== importer) continue;
                if (!inWindow(sub.createdAt, from, to)) continue;
                if (!sub.startDate) continue;
                const drift = Math.abs(new Date(sub.createdAt).getTime() - new Date(sub.startDate).getTime());
                if (drift < SAME_DAY_MS) continue;
                fixes.set(String(sub._id), { memberId: member._id, subId: sub._id, startDate: new Date(sub.startDate) });
            }
        }
    }
    return [...fixes.values()];
}

async function backfillImportedSubscriptionDates(options = {}) {
    const cli = parseArgs();
    const isDryRun = Boolean(options.isDryRun ?? cli.isDryRun);
    const tenantTarget = options.tenant || cli.tenant || null;

    console.log(`\nBACKFILL: imported subscription dates — ${isDryRun ? "DRY RUN" : "LIVE"}`);

    return runAsPlatform(async () => {
        let tenants;
        if (tenantTarget) {
            const query = mongoose.Types.ObjectId.isValid(tenantTarget)
                ? { $or: [{ _id: tenantTarget }, { slug: tenantTarget }] }
                : { slug: tenantTarget };
            const matched = await Tenant.findOne(query).select("_id slug name").lean();
            if (!matched) throw new Error(`Tenant "${tenantTarget}" not found`);
            tenants = [matched];
        } else {
            tenants = await Tenant.find().select("_id slug name").sort({ createdAt: 1 }).lean();
        }

        let total = 0;
        for (const tenant of tenants) {
            const fixes = await runWithTenant(
                { tenantId: String(tenant._id), tenantSlug: tenant.slug },
                findImportedSubscriptions,
            );
            if (!fixes.length) continue;
            total += fixes.length;
            console.log(`  ${tenant.slug}: ${fixes.length} imported subscription(s) ${isDryRun ? "would be" : "are being"} re-dated`);
            if (isDryRun) continue;

            const ops = fixes.map((fix) => ({
                updateOne: {
                    filter: { _id: fix.memberId, tenantId: tenant._id },
                    update: {
                        $set: {
                            "subscriptions.$[s].createdAt": fix.startDate,
                            "subscriptions.$[s].updatedAt": fix.startDate,
                        },
                    },
                    arrayFilters: [{ "s._id": fix.subId }],
                },
            }));
            for (let i = 0; i < ops.length; i += 500) {
                await Member.collection.bulkWrite(ops.slice(i, i + 500), { ordered: false });
            }
        }

        console.log(`Done: ${total} subscription(s) ${isDryRun ? "would be" : ""} re-dated.\n`);
        return { total };
    }, { reason: "backfill_imported_subscription_dates" });
}

if (require.main === module) {
    const connectDB = require("../config/db");
    connectDB().then(async () => {
        try {
            await backfillImportedSubscriptionDates();
            await mongoose.disconnect();
            process.exit(0);
        } catch (err) {
            console.error("[FATAL] Backfill failed:", err.message);
            try { await mongoose.disconnect(); } catch (_) { /* ignore */ }
            process.exit(1);
        }
    });
}

module.exports = { backfillImportedSubscriptionDates, findImportedSubscriptions, parseArgs };

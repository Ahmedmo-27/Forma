/**
 * Migration: specialty activityType values → activityType "sessions" + SessionCategory.
 *
 * Maps:
 *   gym → activityType=gym, categoryId=null
 *   crossfit|box|mma|kickboxing|calisthenics → activityType=sessions + matching SessionCategory
 *
 * Also:
 *   - Seeds SessionCategory docs per tenant for specialty names (idempotent)
 *   - Rewrites Tenant.settings.enabledActivities to gym|sessions only
 *   - Updates Package, Member.subscriptions.packageSnapshot, SharedPackageGroup,
 *     PackageExceptionRequest
 *
 * Usage:
 *   node src/scripts/migrateActivityTypesToCategories.js [--dry-run] [--prod]
 *   npm run migrate:activity-categories -- [--dry-run]
 *   npm run migrate:activity-categories:prod -- [--dry-run]
 *
 * --prod loads MONGO_URI from repo-root prod.env (override).
 */

const path = require("path");
const dns = require("dns");
const dotenv = require("dotenv");
const mongoose = require("mongoose");

dns.setServers(["8.8.8.8", "1.1.1.1"]);

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}

const { runAsPlatform, runWithTenant } = require("../context/tenantContext");

const SPECIALTY_TYPES = ["crossfit", "box", "mma", "kickboxing", "calisthenics"];
const SPECIALTY_SET = new Set(SPECIALTY_TYPES);
const ACTIVITY_LINE_TYPES = new Set(["gym", "sessions"]);

const CATEGORY_DISPLAY_NAMES = {
    crossfit: "Crossfit",
    box: "Box",
    mma: "MMA",
    kickboxing: "Kickboxing",
    calisthenics: "Calisthenics",
};

function normalizeActivitySlug(value) {
    return String(value || "").trim().toLowerCase();
}

function mapEnabledActivities(list) {
    const source = Array.isArray(list) ? list : [];
    const next = [];
    let hadSpecialty = false;
    for (const raw of source) {
        const slug = normalizeActivitySlug(raw);
        if (slug === "gym") {
            if (!next.includes("gym")) next.push("gym");
        } else if (slug === "sessions") {
            if (!next.includes("sessions")) next.push("sessions");
        } else if (SPECIALTY_SET.has(slug)) {
            hadSpecialty = true;
        }
    }
    if (hadSpecialty && !next.includes("sessions")) next.push("sessions");
    if (!next.length) return ["gym", "sessions"];
    return next;
}

async function ensureSpecialtyCategories(createdBy) {
    const SessionCategory = require("../models/SessionCategory");
    const existing = await SessionCategory.find({}).select("_id name").lean();
    const byName = new Map(
        existing.map((row) => [normalizeActivitySlug(row.name), row])
    );
    const map = {};

    for (const slug of SPECIALTY_TYPES) {
        const display = CATEGORY_DISPLAY_NAMES[slug];
        let row = byName.get(slug) || byName.get(normalizeActivitySlug(display));
        if (!row) {
            row = await SessionCategory.create({
                name: display,
                description: `Migrated from activity type "${slug}"`,
                isActive: true,
                createdBy,
            });
            byName.set(slug, row);
            console.log(`    + SessionCategory "${display}" (${row._id})`);
        }
        map[slug] = row._id;
    }
    return map;
}

function resolveMappedLine(activityType, categoryMap) {
    const slug = normalizeActivitySlug(activityType);
    if (!slug || slug === "gym") {
        return { activityType: "gym", categoryId: null, changed: slug !== "gym" && slug !== "" };
    }
    if (slug === "sessions") {
        return { activityType: "sessions", categoryId: undefined, changed: false };
    }
    if (SPECIALTY_SET.has(slug)) {
        return {
            activityType: "sessions",
            categoryId: categoryMap[slug],
            changed: true,
        };
    }
    // Unknown legacy value — leave as-is but flag
    return { activityType: slug, categoryId: undefined, changed: false, unknown: true };
}

async function migratePackages(categoryMap, isDryRun, summary) {
    const Package = require("../models/Package");
    const packages = await Package.find({}).select("_id name activityType categoryId").lean();
    for (const pkg of packages) {
        const mapped = resolveMappedLine(pkg.activityType, categoryMap);
        if (mapped.unknown) {
            console.log(`    ! Package ${pkg.name}: unknown activityType "${pkg.activityType}"`);
            continue;
        }
        const nextCategoryId = mapped.categoryId === undefined
            ? (pkg.categoryId || null)
            : mapped.categoryId;
        const needsCategory = mapped.activityType === "sessions" && !nextCategoryId;
        const categoryChanged = String(pkg.categoryId || "") !== String(nextCategoryId || "");
        const typeChanged = normalizeActivitySlug(pkg.activityType) !== mapped.activityType;
        if (!typeChanged && !categoryChanged && !needsCategory) continue;

        console.log(
            `    Package ${pkg.name}: ${pkg.activityType} → ${mapped.activityType}`
            + (nextCategoryId ? ` / category ${nextCategoryId}` : "")
        );
        summary.packages += 1;
        if (!isDryRun) {
            await Package.updateOne(
                { _id: pkg._id },
                {
                    $set: {
                        activityType: mapped.activityType,
                        categoryId: mapped.activityType === "sessions" ? nextCategoryId : null,
                    },
                }
            );
        }
    }
}

async function migrateExceptionRequests(categoryMap, isDryRun, summary) {
    const PackageExceptionRequest = require("../models/PackageExceptionRequest");
    const rows = await PackageExceptionRequest.find({})
        .select("_id name activityType categoryId")
        .lean();
    for (const row of rows) {
        const mapped = resolveMappedLine(row.activityType, categoryMap);
        if (mapped.unknown) continue;
        const nextCategoryId = mapped.categoryId === undefined
            ? (row.categoryId || null)
            : mapped.categoryId;
        const typeChanged = normalizeActivitySlug(row.activityType) !== mapped.activityType;
        const categoryChanged = String(row.categoryId || "") !== String(nextCategoryId || "");
        if (!typeChanged && !categoryChanged) continue;
        summary.exceptions += 1;
        if (!isDryRun) {
            await PackageExceptionRequest.updateOne(
                { _id: row._id },
                {
                    $set: {
                        activityType: mapped.activityType,
                        categoryId: mapped.activityType === "sessions" ? nextCategoryId : null,
                    },
                }
            );
        }
    }
}

async function migrateSharedGroups(categoryMap, isDryRun, summary) {
    const SharedPackageGroup = require("../models/SharedPackageGroup");
    const groups = await SharedPackageGroup.find({})
        .select("_id packageSnapshot")
        .lean();
    for (const group of groups) {
        const snap = group.packageSnapshot;
        if (!snap) continue;
        const mapped = resolveMappedLine(snap.activityType, categoryMap);
        if (mapped.unknown) continue;
        const nextCategoryId = mapped.categoryId === undefined
            ? (snap.categoryId || null)
            : mapped.categoryId;
        const typeChanged = normalizeActivitySlug(snap.activityType) !== mapped.activityType;
        const categoryChanged = String(snap.categoryId || "") !== String(nextCategoryId || "");
        if (!typeChanged && !categoryChanged) continue;
        summary.sharedGroups += 1;
        if (!isDryRun) {
            await SharedPackageGroup.updateOne(
                { _id: group._id },
                {
                    $set: {
                        "packageSnapshot.activityType": mapped.activityType,
                        "packageSnapshot.categoryId":
                            mapped.activityType === "sessions" ? nextCategoryId : null,
                    },
                }
            );
        }
    }
}

async function migrateMemberSnapshots(categoryMap, isDryRun, summary) {
    const Member = require("../models/Member");
    const members = await Member.find({ "subscriptions.0": { $exists: true } })
        .select("_id subscriptions")
        .lean();

    for (const member of members) {
        let touched = false;
        const nextSubs = (member.subscriptions || []).map((sub) => {
            const snap = sub.packageSnapshot;
            if (!snap) return sub;
            const mapped = resolveMappedLine(snap.activityType, categoryMap);
            if (mapped.unknown) return sub;
            const nextCategoryId = mapped.categoryId === undefined
                ? (snap.categoryId || null)
                : mapped.categoryId;
            const typeChanged = normalizeActivitySlug(snap.activityType) !== mapped.activityType;
            const categoryChanged = String(snap.categoryId || "") !== String(nextCategoryId || "");
            if (!typeChanged && !categoryChanged) return sub;
            touched = true;
            return {
                ...sub,
                packageSnapshot: {
                    ...snap,
                    activityType: mapped.activityType,
                    categoryId: mapped.activityType === "sessions" ? nextCategoryId : null,
                },
            };
        });
        if (!touched) continue;
        summary.members += 1;
        if (!isDryRun) {
            await Member.updateOne(
                { _id: member._id },
                { $set: { subscriptions: nextSubs } }
            );
        }
    }
}

async function migrateActivityTypesToCategories(options = {}) {
    const isDryRun = options.isDryRun || process.argv.includes("--dry-run");
    console.log(`\n=== Migrate activity types → gym/sessions + SessionCategory ${isDryRun ? "[DRY RUN]" : "[LIVE]"} ===\n`);

    const Tenant = require("../models/Tenant");
    const User = require("../models/User");

    return runAsPlatform(async () => {
        const summary = {
            tenants: 0,
            categoriesSeeded: 0,
            packages: 0,
            members: 0,
            sharedGroups: 0,
            exceptions: 0,
            enabledActivities: 0,
        };

        const tenants = await Tenant.find({}).select("_id name slug settings.enabledActivities").lean();
        console.log(`Found ${tenants.length} tenant(s)`);

        for (const tenant of tenants) {
            const tenantId = tenant._id;
            console.log(`\n-- Tenant ${tenant.name || tenant.slug || tenantId} --`);

            await runWithTenant({ tenantId: String(tenantId), tenantSlug: tenant.slug }, async () => {
                const owner = await User.findOne({ tenantId, role: "Owner" })
                    .select("_id")
                    .lean();
                const anyUser = owner || await User.findOne({ tenantId }).select("_id").lean();
                if (!anyUser) {
                    console.log("  Skipping — no users to own seeded categories");
                    return;
                }

                let categoryMap = {};
                if (isDryRun) {
                    // Dry-run: use existing categories if present; do not create.
                    const SessionCategory = require("../models/SessionCategory");
                    const existing = await SessionCategory.find({}).select("_id name").lean();
                    const byName = new Map(
                        existing.map((row) => [normalizeActivitySlug(row.name), row._id])
                    );
                    for (const slug of SPECIALTY_TYPES) {
                        const display = CATEGORY_DISPLAY_NAMES[slug];
                        categoryMap[slug] = byName.get(slug)
                            || byName.get(normalizeActivitySlug(display))
                            || new mongoose.Types.ObjectId();
                        if (!byName.get(slug) && !byName.get(normalizeActivitySlug(display))) {
                            summary.categoriesSeeded += 1;
                            console.log(`    would seed SessionCategory "${display}"`);
                        }
                    }
                } else {
                    const before = await require("../models/SessionCategory").countDocuments({});
                    categoryMap = await ensureSpecialtyCategories(anyUser._id);
                    const after = await require("../models/SessionCategory").countDocuments({});
                    summary.categoriesSeeded += Math.max(0, after - before);
                }

                await migratePackages(categoryMap, isDryRun, summary);
                await migrateExceptionRequests(categoryMap, isDryRun, summary);
                await migrateSharedGroups(categoryMap, isDryRun, summary);
                await migrateMemberSnapshots(categoryMap, isDryRun, summary);

                const currentEnabled = tenant.settings?.enabledActivities || [];
                const nextEnabled = mapEnabledActivities(currentEnabled);
                const enabledChanged = JSON.stringify(currentEnabled) !== JSON.stringify(nextEnabled)
                    || currentEnabled.some((v) => !ACTIVITY_LINE_TYPES.has(normalizeActivitySlug(v)));
                if (enabledChanged) {
                    console.log(
                        `    enabledActivities: [${currentEnabled.join(", ")}] → [${nextEnabled.join(", ")}]`
                    );
                    summary.enabledActivities += 1;
                    if (!isDryRun) {
                        await Tenant.updateOne(
                            { _id: tenantId },
                            { $set: { "settings.enabledActivities": nextEnabled } }
                        );
                    }
                }

                summary.tenants += 1;
            });
        }

        console.log("\n=== Summary ===");
        console.log(`  Tenants processed:     ${summary.tenants}`);
        console.log(`  Categories seeded:     ${summary.categoriesSeeded}`);
        console.log(`  Packages updated:      ${summary.packages}`);
        console.log(`  Members updated:       ${summary.members}`);
        console.log(`  Shared groups updated: ${summary.sharedGroups}`);
        console.log(`  Exceptions updated:    ${summary.exceptions}`);
        console.log(`  Tenant settings:       ${summary.enabledActivities}`);
        if (isDryRun) console.log("  (dry-run — no writes)");
        return summary;
    });
}

async function main() {
    const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
    if (!uri) {
        console.error("MONGODB_URI / MONGO_URI is required");
        process.exit(1);
    }
    const dbName = (() => {
        try {
            return new URL(uri.replace(/^mongodb(\+srv)?:\/\//, "http://")).pathname.replace(/^\//, "") || "(default)";
        } catch {
            return "(unknown)";
        }
    })();
    console.log(`Target database: ${dbName}${process.argv.includes("--prod") ? " (prod.env)" : " (Backend/.env)"}`);
    await mongoose.connect(uri);
    try {
        await migrateActivityTypesToCategories();
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error(err);
        process.exit(1);
    });
}

module.exports = {
    migrateActivityTypesToCategories,
    mapEnabledActivities,
    SPECIALTY_TYPES,
};

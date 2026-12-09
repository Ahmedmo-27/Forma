/**
 * Schema-Driven Safe Index Migration & Drift Verification Script
 *
 * PRODUCTION ZERO-DOWNTIME ORDER OF OPERATIONS:
 * 1. Load every Mongoose model in `Backend/src/models` so schema definitions are the single source of truth.
 * 2. CREATE new/missing compound & partial indexes FIRST while legacy indexes remain in place.
 * 3. Detect option conflicts (e.g. TTL or partialFilterExpression changes) — rebuild only with `--rebuild-conflicts`.
 * 4. DROP retired legacy / redundant indexes AFTER replacement indexes exist.
 *
 * Usage:
 *   node src/scripts/migrateIndexes.js [--dry-run] [--verify] [--drop-stale] [--rebuild-conflicts]
 */

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const MODELS_DIR = path.resolve(__dirname, "../models");
const SKIPPED_MODEL_FILES = new Set(["forceEgp.js", "ttlRetention.js"]);

/**
 * Legacy and explicitly retired redundant indexes safe to drop once replacement
 * schema indexes are verified present.
 */
const LEGACY_INDEXES_TO_DROP = {
    users: ["tenantId_1_email_1", "tenantId_1_username_1"],
    members: [
        "systemId_1",
        "memberId_1",
        "barcode_1",
        "phoneKey_1",
        "status_1_systemId_1",
        "assignedSales_1_status_1",
        "current_couch_1",
        "name_text_phones_text",
        "isBlocked_1",
        "name_1",
        "phones_1",
        "assignedSales_1_systemId_1",
        "subscriptions.startDate_1",
        "tenantId_1_locationId_1",
        "tenantId_1_locationId_1_status_1",
        "tenantId_1_locationIds_1",
    ],
    packageexceptionrequests: ["member_1_status_1"],
    auditlogs: ["targetId_1_createdAt_-1", "scope_1", "tenantId_1"],
    notifications: ["recipient_1_read_1_createdAt_-1"],
    tenantmetricsnapshots: ["tenantId_1_grain_1_localDate_1"],
    invoices: ["status_1"],
    manualpayments: ["status_1"],
    billingevents: ["tenantId_1", "type_1"],
    tenants: ["status_1", "isSoftDeleted_1", "shortCode_1"],
    platformmetricsnapshots: ["snapshotDate_1", "period_1"],
    passwordsetuptokens: ["userId_1"],
    crosstenantstaffrequests: ["status_1"],
    featuretrialrequests: ["status_1"],
    planprices: ["planId_1", "planId_1_cycle_1_isActive_1"],
    counters: ["name_1"],
    announcements: ["isActive_1"],
    inboxchannels: ["tenantId_1_type_1_externalId_1"],
    securityevents: [
        "threatJourneyId_1",
        "sessionId_1",
        "ip_1",
        "userId_1",
        "userEmail_1",
        "tenantId_1",
        "category_1",
        "severity_1",
        "action_1",
        "endpoint_1",
        "statusCode_1",
        "isMalicious_1",
        "status_1",
    ],
};

function keysSignature(keys) {
    return JSON.stringify(Object.entries(keys || {}));
}

function indexMatchSignature(keys, options = {}) {
    const partial = options?.partialFilterExpression
        ? JSON.stringify(stableNormalize(options.partialFilterExpression))
        : "";
    return `${keysSignature(keys)}|${partial}`;
}

function stableNormalize(value) {
    if (Array.isArray(value)) {
        return value.map(stableNormalize);
    }
    if (value && typeof value === "object") {
        const out = {};
        for (const key of Object.keys(value).sort()) {
            out[key] = stableNormalize(value[key]);
        }
        return out;
    }
    return value;
}

function normalizeIndexSpec(keys, rawOptions = {}) {
    const cleanOptions = {};
    if (rawOptions.name) cleanOptions.name = rawOptions.name;
    if (rawOptions.unique) cleanOptions.unique = true;
    if (rawOptions.sparse) cleanOptions.sparse = true;
    if (rawOptions.expireAfterSeconds !== undefined) {
        cleanOptions.expireAfterSeconds = rawOptions.expireAfterSeconds;
    }
    if (rawOptions.partialFilterExpression) {
        cleanOptions.partialFilterExpression = rawOptions.partialFilterExpression;
    }
    return { keys, options: cleanOptions };
}

function criticalOptionsEqual(schemaOpts = {}, existingIdx = {}) {
    if (Boolean(schemaOpts.unique) !== Boolean(existingIdx.unique)) return false;
    if (Boolean(schemaOpts.sparse) !== Boolean(existingIdx.sparse)) return false;

    const schemaTtl = schemaOpts.expireAfterSeconds;
    const existingTtl = existingIdx.expireAfterSeconds;
    if ((schemaTtl !== undefined) !== (existingTtl !== undefined)) return false;
    if (schemaTtl !== undefined && Number(schemaTtl) !== Number(existingTtl)) return false;

    const schemaPartial = schemaOpts.partialFilterExpression
        ? JSON.stringify(stableNormalize(schemaOpts.partialFilterExpression))
        : null;
    const existingPartial = existingIdx.partialFilterExpression
        ? JSON.stringify(stableNormalize(existingIdx.partialFilterExpression))
        : null;
    if (schemaPartial !== existingPartial) return false;

    return true;
}

/**
 * Pure planner comparing Mongoose schema indexes against live MongoDB indexes.
 */
function diffCollectionIndexes(schemaIndexes, existingIndexes, legacyDropNames = []) {
    const schemaSpecs = schemaIndexes.map(([keys, opts]) => normalizeIndexSpec(keys, opts));
    const schemaMatchSigs = new Set(schemaSpecs.map((spec) => indexMatchSignature(spec.keys, spec.options)));
    const existingByMatchSig = new Map(
        existingIndexes.map((idx) => [indexMatchSignature(idx.key, idx), idx])
    );
    const existingByKeysSig = new Map();
    for (const idx of existingIndexes) {
        const kSig = keysSignature(idx.key);
        if (!existingByKeysSig.has(kSig)) existingByKeysSig.set(kSig, []);
        existingByKeysSig.get(kSig).push(idx);
    }
    const legacySet = new Set(legacyDropNames);

    const existing = [];
    const toCreate = [];
    const conflicts = [];

    for (const spec of schemaSpecs) {
        const mSig = indexMatchSignature(spec.keys, spec.options);
        const exact = existingByMatchSig.get(mSig);
        if (exact) {
            if (!criticalOptionsEqual(spec.options, exact)) {
                conflicts.push({ desired: spec, current: exact });
            } else {
                existing.push({ spec, currentName: exact.name });
            }
            continue;
        }

        // Only treat as conflict if there is an unmatched existing index with the same keys
        // AND it doesn't belong to another schema spec (e.g., partial vs non-partial coexistence).
        const candidates = existingByKeysSig.get(keysSignature(spec.keys)) || [];
        const unmatchedSameKeys = candidates.find(
            (idx) => !schemaMatchSigs.has(indexMatchSignature(idx.key, idx))
        );
        if (unmatchedSameKeys) {
            conflicts.push({ desired: spec, current: unmatchedSameKeys });
        } else {
            toCreate.push(spec);
        }
    }

    const conflictNames = new Set(conflicts.map((c) => c.current.name));
    const toDropLegacy = [];
    const stale = [];
    for (const idx of existingIndexes) {
        if (idx.name === "_id_") continue;
        if (conflictNames.has(idx.name)) continue;
        const mSig = indexMatchSignature(idx.key, idx);
        if (schemaMatchSigs.has(mSig)) continue;
        if (legacySet.has(idx.name)) {
            toDropLegacy.push(idx);
        } else {
            stale.push(idx);
        }
    }

    return { existing, toCreate, conflicts, toDropLegacy, stale };
}

function loadAllModels(modelsDir = MODELS_DIR) {
    const entries = fs.readdirSync(modelsDir).sort();
    const byCollection = new Map();

    for (const file of entries) {
        if (!file.endsWith(".js") || file.endsWith(".test.js") || SKIPPED_MODEL_FILES.has(file)) {
            continue;
        }
        const exported = require(path.join(modelsDir, file));
        if (!exported || !exported.schema || !exported.collection?.collectionName) {
            continue;
        }
        const collectionName = exported.collection.collectionName;
        const usesTenantPlugin = exported.schema.statics?.bulkWrite?.name === "tenantScopedBulkWrite";
        if (!byCollection.has(collectionName)) {
            byCollection.set(collectionName, {
                collection: collectionName,
                modelNames: [exported.modelName],
                usesTenantPlugin,
                schemaIndexes: [...exported.schema.indexes()],
            });
        } else {
            const entry = byCollection.get(collectionName);
            entry.modelNames.push(exported.modelName);
            entry.usesTenantPlugin = entry.usesTenantPlugin || usesTenantPlugin;
            const seen = new Set(entry.schemaIndexes.map(([k, o]) => indexMatchSignature(k, o)));
            for (const idx of exported.schema.indexes()) {
                if (!seen.has(indexMatchSignature(idx[0], idx[1]))) {
                    entry.schemaIndexes.push(idx);
                    seen.add(indexMatchSignature(idx[0], idx[1]));
                }
            }
        }
    }

    return [...byCollection.values()];
}

async function migrateIndexes(options = {}) {
    const argv = process.argv;
    const isDryRun = Boolean(options.isDryRun || argv.includes("--dry-run") || argv.includes("--verify"));
    const verifyOnly = Boolean(options.verifyOnly || argv.includes("--verify"));
    const dropStale = Boolean(options.dropStale || argv.includes("--drop-stale"));
    const rebuildConflicts = Boolean(options.rebuildConflicts || argv.includes("--rebuild-conflicts"));

    console.log(
        `\n=== Running Schema-Driven Index Migration ${verifyOnly ? "[VERIFY]" : isDryRun ? "[DRY RUN]" : "[LIVE]"} ===\n`
    );

    const db = mongoose.connection.db;
    const collections = loadAllModels();
    let missingCount = 0;
    let conflictCount = 0;
    let legacyPendingCount = 0;

    for (const item of collections) {
        console.log(`\nProcessing collection: ${item.collection} (${item.modelNames.join(", ")})`);
        const coll = db.collection(item.collection);

        if (item.collection === "counters" && !isDryRun) {
            const legacyDeleted = await coll.deleteMany({
                $or: [{ tenantId: { $exists: false } }, { tenantId: null }],
            });
            if (legacyDeleted.deletedCount > 0) {
                console.log(`  [CLEANUP] Removed ${legacyDeleted.deletedCount} legacy unscoped counter documents.`);
            }
        }

        const existingIndexes = await coll.indexes().catch(() => []);
        const legacyNames = LEGACY_INDEXES_TO_DROP[item.collection] || [];
        const plan = diffCollectionIndexes(item.schemaIndexes, existingIndexes, legacyNames);

        for (const ok of plan.existing) {
            console.log(`  [EXISTS] ${ok.currentName} (${JSON.stringify(ok.spec.keys)})`);
        }

        // Step 1: Create new/missing indexes first
        for (const spec of plan.toCreate) {
            missingCount += 1;
            console.log(`  [CREATE] ${JSON.stringify(spec.keys)} options=${JSON.stringify(spec.options)}`);
            if (!isDryRun) {
                try {
                    await coll.createIndex(spec.keys, spec.options);
                    console.log(`  [CREATED] ${spec.options.name || JSON.stringify(spec.keys)}`);
                } catch (err) {
                    if (err.code === 85 || err.code === 86) {
                        console.warn(`  [CONFLICT] Could not create ${JSON.stringify(spec.keys)}: ${err.message}`);
                        conflictCount += 1;
                    } else {
                        throw err;
                    }
                }
            }
        }

        // Step 2: Handle option conflicts (TTL / partial / unique changes)
        for (const conflict of plan.conflicts) {
            conflictCount += 1;
            console.warn(
                `  [CONFLICT] ${conflict.current.name} (${JSON.stringify(conflict.desired.keys)}) options differ from schema.`
            );
            if (!isDryRun && rebuildConflicts) {
                console.log(`  [REBUILD] Dropping and recreating ${conflict.current.name}...`);
                await coll.dropIndex(conflict.current.name);
                await coll.createIndex(conflict.desired.keys, conflict.desired.options);
                console.log(`  [REBUILT] ${conflict.current.name}`);
            }
        }

        // Step 3: Drop retired legacy indexes after replacement indexes exist
        for (const legacyIdx of plan.toDropLegacy) {
            legacyPendingCount += 1;
            console.log(`  [DROP LEGACY] ${legacyIdx.name} (${JSON.stringify(legacyIdx.key)})`);
            if (!isDryRun) {
                await coll.dropIndex(legacyIdx.name);
                console.log(`  [DROPPED] ${legacyIdx.name}`);
            }
        }

        // Step 4: Report (or optionally drop) any other unlisted stale indexes
        for (const staleIdx of plan.stale) {
            console.log(`  [STALE] ${staleIdx.name} (${JSON.stringify(staleIdx.key)}) is not in Mongoose schema.`);
            if (!isDryRun && dropStale) {
                await coll.dropIndex(staleIdx.name);
                console.log(`  [DROPPED STALE] ${staleIdx.name}`);
            }
        }
    }

    if (verifyOnly && (missingCount > 0 || conflictCount > 0 || legacyPendingCount > 0)) {
        throw new Error(
            `Index verification failed: ${missingCount} missing, ${conflictCount} conflicts, ${legacyPendingCount} legacy drops pending.`
        );
    }

    console.log("\nIndex migration completed successfully.\n");
    return { missingCount, conflictCount, legacyPendingCount };
}

if (require.main === module) {
    const connectDB = require("../config/db");
    connectDB().then(async () => {
        try {
            await migrateIndexes();
            process.exit(0);
        } catch (err) {
            console.error("Index migration failed:", err);
            process.exit(1);
        }
    });
}

module.exports = {
    migrateIndexes,
    LEGACY_INDEXES_TO_DROP,
    diffCollectionIndexes,
    loadAllModels,
    normalizeIndexSpec,
    keysSignature,
    indexMatchSignature,
};

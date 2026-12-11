/**
 * Load the reference food database (ReferenceFood) from the reviewed seed files in src/data/foods.
 *
 * Idempotent: upserts on (sourceRef.source, sourceRef.externalId). Re-running updates names and nutrients.
 * It never resets a review a person has already done (review is only set when a food is inserted).
 * Every food is validated against the model before anything is written, and the run stops if any food is
 * invalid.
 *
 * Usage:
 *   node src/scripts/seedFoods.js [--dry-run] [--prune] [--prod]
 *   --prune  archives reference foods from these sources that are no longer in the seed files. Plans keep
 *            their snapshot.
 *   --prod   loads ../prod.env (production database). Run with --dry-run first.
 *
 * See Backend/scripts/foods/README.md to rebuild the seed files, and src/data/foods/SOURCES.md for licences.
 */

const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}

const ReferenceFood = require("../models/ReferenceFood");
const { coerceCategory } = require("../models/foodSchemas");
const { buildFoodSearchTokens } = require("../utils/foodSearchText");

const DATA_DIR = path.resolve(__dirname, "../data/foods");
const SEED_FILES = ["usda_basics.json", "egypt_dishes.json", "off_egypt.json"];
const BATCH_SIZE = 500;

function readSeedFile(file) {
    const full = path.join(DATA_DIR, file);
    return JSON.parse(fs.readFileSync(full, "utf8"));
}

/** Turns a seed record into ReferenceFood fields. Pure function, so it can be tested without a database. */
function prepareReferenceFood(raw) {
    const servings = (raw.servings || [])
        .filter((s) => Number(s?.grams) > 0)
        .slice(0, 12)
        .map((s) => ({
            label: { en: s.label?.en || null, ar: s.label?.ar || null },
            grams: Number(s.grams),
        }));
    const doc = {
        sourceRef: {
            source: raw.sourceRef.source,
            externalId: String(raw.sourceRef.externalId),
            dataset: raw.sourceRef.dataset || null,
            url: raw.sourceRef.url || null,
        },
        name: { en: raw.name?.en || null, ar: raw.name?.ar || null },
        aliases: { en: raw.aliases?.en || [], ar: raw.aliases?.ar || [] },
        brand: raw.brand || null,
        category: coerceCategory(raw.category),
        per100g: raw.per100g,
        servings,
        verified: Boolean(raw.verified),
        recipe: raw.recipe || null,
        imageUrl: raw.imageUrl || null,
        archived: false,
    };
    doc.searchTokens = buildFoodSearchTokens(doc);
    return { doc, review: { status: raw.review?.status || "needs_review", reasons: raw.review?.reasons || [] } };
}

/** Validates every record. Returns { prepared, errors }, where errors are human-readable lines. */
async function validateAll(records) {
    const prepared = [];
    const errors = [];
    const seen = new Set();
    for (const raw of records) {
        const id = `${raw?.sourceRef?.source}:${raw?.sourceRef?.externalId}`;
        if (seen.has(id)) {
            errors.push(`${id}: duplicate in seed files`);
            continue;
        }
        seen.add(id);
        const { doc, review } = prepareReferenceFood(raw);
        try {
            await new ReferenceFood({ ...doc, review }).validate();
        } catch (err) {
            const messages = err?.errors ? Object.values(err.errors).map((e) => e.message) : [err.message];
            errors.push(`${id}: ${messages.join("; ")}`);
            continue;
        }
        prepared.push({ doc, review });
    }
    return { prepared, errors };
}

async function seedFoods(options = {}) {
    const isDryRun = options.isDryRun ?? process.argv.includes("--dry-run");
    const prune = options.prune ?? process.argv.includes("--prune");
    const files = options.files || SEED_FILES;
    console.log(`\n=== Seeding reference foods ${isDryRun ? "[DRY RUN]" : "[LIVE]"} ===\n`);

    const records = files.flatMap((file) => {
        const rows = readSeedFile(file);
        console.log(`${file}: ${rows.length} foods`);
        return rows;
    });

    const { prepared, errors } = await validateAll(records);
    if (errors.length) {
        console.error(`\n${errors.length} invalid food(s); nothing written:`);
        errors.slice(0, 50).forEach((line) => console.error(`  - ${line}`));
        throw new Error(`Food seed has ${errors.length} invalid record(s).`);
    }
    console.log(`All ${prepared.length} foods are valid.`);

    // Guard: Backend/.env has pointed at the production database before. Never write to a database named
    // "prod" without an explicit --prod.
    const dbName = ReferenceFood.db?.name || "(not connected)";
    console.log(`Database: ${dbName}`);
    const allowProd = options.allowProd ?? process.argv.includes("--prod");
    if (!isDryRun && /prod/i.test(dbName) && !allowProd) {
        throw new Error(`Refusing to write to "${dbName}" without --prod. Run with --dry-run, or pass --prod on purpose.`);
    }

    if (isDryRun) {
        const existing = await ReferenceFood.countDocuments({});
        console.log(`Dry run: the database has ${existing} reference foods now. Nothing written.\n`);
        return { upserted: 0, modified: 0, archived: 0, total: prepared.length, dryRun: true };
    }

    let upserted = 0;
    let modified = 0;
    for (let i = 0; i < prepared.length; i += BATCH_SIZE) {
        const ops = prepared.slice(i, i + BATCH_SIZE).map(({ doc, review }) => ({
            updateOne: {
                filter: { "sourceRef.source": doc.sourceRef.source, "sourceRef.externalId": doc.sourceRef.externalId },
                update: { $set: doc, $setOnInsert: { review } },
                upsert: true,
            },
        }));
        const res = await ReferenceFood.bulkWrite(ops, { ordered: false });
        upserted += res.upsertedCount || 0;
        modified += res.modifiedCount || 0;
    }

    let archived = 0;
    if (prune) {
        const sources = [...new Set(prepared.map((p) => p.doc.sourceRef.source))];
        const keep = new Set(prepared.map((p) => `${p.doc.sourceRef.source}:${p.doc.sourceRef.externalId}`));
        const current = await ReferenceFood.find({ "sourceRef.source": { $in: sources }, archived: false })
            .select("sourceRef")
            .lean();
        const stale = current.filter((f) => !keep.has(`${f.sourceRef.source}:${f.sourceRef.externalId}`));
        if (stale.length) {
            const res = await ReferenceFood.updateMany(
                { _id: { $in: stale.map((f) => f._id) } },
                { $set: { archived: true } }
            );
            archived = res.modifiedCount || 0;
        }
    }

    console.log(`Inserted ${upserted}, updated ${modified}, archived ${archived}.\n`);
    return { upserted, modified, archived, total: prepared.length, dryRun: false };
}

if (require.main === module) {
    const connectDB = require("../config/db");
    connectDB().then(async () => {
        try {
            await seedFoods();
            process.exit(0);
        } catch (err) {
            console.error("Food seeding failed:", err.message);
            process.exit(1);
        }
    });
}

module.exports = { seedFoods, prepareReferenceFood, validateAll, SEED_FILES };

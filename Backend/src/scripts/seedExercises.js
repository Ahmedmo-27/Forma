/**
 * Load the reference exercise library (ReferenceExercise) and the equipment catalog (ReferenceEquipment) from
 * src/data/exercises/reference_exercises.json and reference_equipment.json. Rebuild those files with
 * scripts/exercises/build_library.py, and upload their photos with src/scripts/uploadExerciseMedia.js.
 *
 * Idempotent: upserts on `slug`. It never resets a review a person has already done (review is only set on
 * insert). Every exercise is validated before anything is written.
 *
 * Usage:
 *   node src/scripts/seedExercises.js [--dry-run] [--prune] [--prod]
 *   --prune  archives reference exercises that are no longer in the seed file. Plans keep their snapshot.
 *   --prod   loads ../prod.env (production database). Run with --dry-run first.
 */

const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}

const ReferenceExercise = require("../models/ReferenceExercise");
const ReferenceEquipment = require("../models/ReferenceEquipment");
const { buildFoodSearchTokens } = require("../utils/foodSearchText");
const { classifyExercise } = require("../utils/exerciseTaxonomy");

const SEED_FILE = path.resolve(__dirname, "../data/exercises/reference_exercises.json");
const EQUIPMENT_FILE = path.resolve(__dirname, "../data/exercises/reference_equipment.json");

function readSeed(file = SEED_FILE) {
    return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** Equipment seed record → ReferenceEquipment fields, with the muscle groups and count of its exercises. */
function prepareReferenceEquipment(raw, exercises = []) {
    const mine = exercises.filter((e) => e.equipmentKey === raw.slug);
    const counts = new Map();
    for (const e of mine) counts.set(e.muscleGroup, (counts.get(e.muscleGroup) || 0) + 1);
    const doc = {
        slug: String(raw.slug),
        name: { en: raw.name?.en || null, ar: raw.name?.ar || null },
        aliases: { en: raw.aliases?.en || [], ar: raw.aliases?.ar || [] },
        kind: raw.kind,
        equipmentType: raw.equipmentType,
        image: { key: raw.image?.key || null },
        muscleGroups: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g).filter(Boolean),
        exerciseCount: mine.length,
        archived: false,
    };
    doc.searchTokens = buildFoodSearchTokens(doc);
    return { doc, review: { status: raw.review?.status || "needs_review", reasons: raw.review?.reasons || [] } };
}

/** Seed record → ReferenceExercise fields. Pure, so it can be tested without a database. */
function prepareReferenceExercise(raw) {
    const doc = {
        slug: String(raw.slug),
        name: { en: raw.name?.en || null, ar: raw.name?.ar || null },
        aliases: { en: raw.aliases?.en || [], ar: raw.aliases?.ar || [] },
        primaryMuscle: raw.primaryMuscle,
        secondaryMuscles: raw.secondaryMuscles || [],
        movement: raw.movement,
        equipmentType: raw.equipmentType,
        trackingType: raw.trackingType || "reps_weight",
        level: raw.level || "beginner",
        unilateral: Boolean(raw.unilateral),
        equipmentKey: raw.equipmentKey || null,
        category: raw.category || "strength",
        mechanic: raw.mechanic || null,
        force: raw.force || null,
        cues: { en: raw.cues?.en || [], ar: raw.cues?.ar || [] },
        instructions: { en: raw.instructions?.en || [], ar: raw.instructions?.ar || [] },
        images: (raw.images || []).map((i) => ({ key: i.key, source: "platform", position: i.position || "demo" })),
        mediaUrl: raw.mediaUrl || null,
        sourceRef: {
            source: raw.sourceRef?.source || "forma",
            externalId: raw.sourceRef?.externalId || null,
            datasetId: raw.sourceRef?.datasetId || null,
        },
        popular: Boolean(raw.popular),
        archived: false,
    };
    doc.searchTokens = buildFoodSearchTokens(doc);
    Object.assign(doc, classifyExercise(doc));
    return { doc, review: { status: raw.review?.status || "needs_review", reasons: raw.review?.reasons || [] } };
}

async function validateAll(records) {
    const prepared = [];
    const errors = [];
    const seen = new Set();
    for (const raw of records) {
        const id = raw?.slug;
        if (seen.has(id)) {
            errors.push(`${id}: duplicate slug`);
            continue;
        }
        seen.add(id);
        const { doc, review } = prepareReferenceExercise(raw);
        try {
            await new ReferenceExercise({ ...doc, review }).validate();
        } catch (err) {
            const messages = err?.errors ? Object.values(err.errors).map((e) => e.message) : [err.message];
            errors.push(`${id}: ${messages.join("; ")}`);
            continue;
        }
        prepared.push({ doc, review });
    }
    return { prepared, errors };
}

async function seedExercises(options = {}) {
    const isDryRun = options.isDryRun ?? process.argv.includes("--dry-run");
    const prune = options.prune ?? process.argv.includes("--prune");
    const records = options.records || readSeed();
    const equipmentRecords = options.equipmentRecords || (options.records ? [] : readSeed(EQUIPMENT_FILE));
    console.log(`\n=== Seeding reference exercises ${isDryRun ? "[DRY RUN]" : "[LIVE]"} === ${records.length} in file`);

    const { prepared, errors } = await validateAll(records);
    const equipmentKeys = new Set(equipmentRecords.map((q) => q.slug));
    if (equipmentRecords.length) {
        for (const { doc } of prepared) {
            if (doc.equipmentKey && !equipmentKeys.has(doc.equipmentKey)) errors.push(`${doc.slug}: unknown equipment "${doc.equipmentKey}"`);
        }
    }
    const equipment = [];
    for (const raw of equipmentRecords) {
        const prep = prepareReferenceEquipment(raw, prepared.map((p) => p.doc));
        try {
            await new ReferenceEquipment({ ...prep.doc, review: prep.review }).validate();
            equipment.push(prep);
        } catch (err) {
            const messages = err?.errors ? Object.values(err.errors).map((e) => e.message) : [err.message];
            errors.push(`equipment ${raw.slug}: ${messages.join("; ")}`);
        }
    }
    if (errors.length) {
        console.error(`\n${errors.length} invalid exercise(s); nothing written:`);
        errors.slice(0, 50).forEach((line) => console.error(`  - ${line}`));
        throw new Error(`Exercise seed has ${errors.length} invalid record(s).`);
    }

    // Same guard as seedFoods: never write to a database named "prod" without an explicit --prod.
    const dbName = ReferenceExercise.db?.name || "(not connected)";
    console.log(`Database: ${dbName}`);
    const allowProd = options.allowProd ?? process.argv.includes("--prod");
    if (!isDryRun && /prod/i.test(dbName) && !allowProd) {
        throw new Error(`Refusing to write to "${dbName}" without --prod. Run with --dry-run, or pass --prod on purpose.`);
    }
    if (isDryRun) {
        const existing = await ReferenceExercise.countDocuments({});
        const existingEquipment = await ReferenceEquipment.countDocuments({});
        console.log(`Dry run: ${prepared.length} exercises and ${equipment.length} equipment types valid; the database has ${existing} and ${existingEquipment} now. Nothing written.\n`);
        return { upserted: 0, modified: 0, archived: 0, total: prepared.length, equipment: equipment.length, dryRun: true };
    }

    const res = await ReferenceExercise.bulkWrite(
        prepared.map(({ doc, review }) => ({
            updateOne: { filter: { slug: doc.slug }, update: { $set: doc, $setOnInsert: { review } }, upsert: true },
        })),
        { ordered: false }
    );

    if (equipment.length) {
        await ReferenceEquipment.bulkWrite(
            equipment.map(({ doc, review }) => ({
                updateOne: { filter: { slug: doc.slug }, update: { $set: doc, $setOnInsert: { review } }, upsert: true },
            })),
            { ordered: false }
        );
    }

    let archived = 0;
    if (prune) {
        const keep = prepared.map((p) => p.doc.slug);
        const r = await ReferenceExercise.updateMany({ slug: { $nin: keep }, archived: false }, { $set: { archived: true } });
        archived = r.modifiedCount || 0;
        if (equipment.length) {
            await ReferenceEquipment.updateMany({ slug: { $nin: equipment.map((q) => q.doc.slug) }, archived: false }, { $set: { archived: true } });
        }
    }
    const out = { upserted: res.upsertedCount || 0, modified: res.modifiedCount || 0, archived, total: prepared.length, equipment: equipment.length, dryRun: false };
    console.log(`Inserted ${out.upserted}, updated ${out.modified}, archived ${archived}; ${equipment.length} equipment types.\n`);
    return out;
}

if (require.main === module) {
    const connectDB = require("../config/db");
    connectDB().then(async () => {
        try {
            await seedExercises();
            process.exit(0);
        } catch (err) {
            console.error("Exercise seeding failed:", err.message);
            process.exit(1);
        }
    });
}

module.exports = { seedExercises, prepareReferenceExercise, prepareReferenceEquipment, validateAll, SEED_FILE, EQUIPMENT_FILE };

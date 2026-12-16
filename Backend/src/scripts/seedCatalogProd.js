/**
 * Seed the exercise library, equipment and food database into the production database (../prod.env).
 * Both catalogs are validated before either is written. Safe to re-run: the seeders upsert.
 *
 * Usage:
 *   npm run seed:catalog:prod -- --dry-run   validates and counts only, writes nothing
 *   npm run seed:catalog:prod
 */
const isDryRun = process.argv.includes("--dry-run");
// The seeders load ../prod.env when they see this flag, so it must be set before they are required.
if (!process.argv.includes("--prod")) process.argv.push("--prod");
// autoIndex would create collections and indexes on connect, even in a dry run.
if (isDryRun) process.env.MONGO_AUTO_INDEX = "false";

const mongoose = require("mongoose");
const { seedExercises } = require("./seedExercises");
const { seedFoods } = require("./seedFoods");
// Not config/db: connectDB also updates the Basic plan.
const connectMongo = require("../config/connectMongo");

async function main() {
    await connectMongo();
    const dbName = mongoose.connection.name;
    if (dbName !== "prod") throw new Error(`Expected the "prod" database but connected to "${dbName}". Check prod.env.`);

    await seedExercises({ isDryRun: true });
    await seedFoods({ isDryRun: true });
    if (isDryRun) return;

    await seedExercises({ isDryRun: false });
    await seedFoods({ isDryRun: false });
}

main()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error("Catalog seeding failed:", err.message);
        process.exit(1);
    });

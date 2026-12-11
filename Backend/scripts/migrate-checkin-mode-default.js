/**
 * One-shot: branches saved with checkInMode "QR" got it from the old schema
 * default, not from a choice. Clear it so they follow the gym default
 * (Tenant.settings.defaultCheckInMode, QR unless the gym picks otherwise).
 * Branches set to ACCESS_CARD keep it as their own pick.
 *
 * Usage:
 *   node scripts/migrate-checkin-mode-default.js          (dry run)
 *   node scripts/migrate-checkin-mode-default.js --apply
 *   node scripts/migrate-checkin-mode-default.js --prod --apply
 */
const path = require("path");
const dns = require("dns");
const dotenv = require("dotenv");

dns.setServers(["8.8.8.8", "1.1.1.1"]);
dns.setDefaultResultOrder("ipv4first");

dotenv.config({ path: path.resolve(__dirname, "../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../prod.env"), override: true });
}

const mongoose = require("mongoose");

async function main() {
    const uri = process.env.MONGO_URI;
    if (!uri) throw new Error("MONGO_URI is missing (load .env or pass --prod)");
    console.log("connecting:", uri.replace(/\/\/([^:/@]+):([^@]+)@/, "//$1:***@"));
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 30000 });
    const db = mongoose.connection.db;

    const filter = { checkInMode: "QR" };
    const count = await db.collection("locations").countDocuments(filter);
    const cards = await db.collection("locations").countDocuments({ checkInMode: "ACCESS_CARD" });
    console.log(`branches on QR (will follow the default): ${count}; branches on access card (kept): ${cards}`);

    if (!process.argv.includes("--apply")) {
        console.log("dry run: pass --apply to write");
        return;
    }
    const res = await db.collection("locations").updateMany(filter, { $set: { checkInMode: null } });
    console.log("updated:", res.modifiedCount);
}

main()
    .catch((err) => {
        console.error(err);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());

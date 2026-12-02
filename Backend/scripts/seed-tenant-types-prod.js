/**
 * Seed Gym/Academy tenant types using prod.env.
 * Usage: node scripts/seed-tenant-types-prod.js
 */
const path = require("path");
const dns = require("dns");
const dotenv = require("dotenv");

dns.setServers(["8.8.8.8", "1.1.1.1"]);
dns.setDefaultResultOrder("ipv4first");

dotenv.config({ path: path.resolve(__dirname, "../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../prod.env"), override: true });

const mongoose = require("mongoose");
const { seedTenantTypes } = require("../src/scripts/seedTenantTypes");

async function main() {
    const uri = process.env.MONGO_URI;
    if (!uri) throw new Error("MONGO_URI missing");
    console.log("connecting:", uri.replace(/\/\/([^:/@]+):([^@]+)@/, "//$1:***@"));
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 30000 });
    await seedTenantTypes();
    await mongoose.disconnect();
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

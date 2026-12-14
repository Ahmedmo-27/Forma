/**
 * Backfill: remove spaces inside stored phone numbers ("0100 340 2952" -> "01003402952")
 * on Member.phones and User.mobile_number. New saves are already stripped by the
 * schema setters. phoneKey is already digits-only, so it is not touched. Idempotent.
 *
 * Values that would turn into a digit run longer than 13 (two numbers separated
 * only by a space) are skipped and listed, to be fixed by hand.
 *
 * Usage:
 *   node src/scripts/stripPhoneSpaces.js [--dry-run] [--prod]
 *   npm run migrate:strip-phone-spaces -- [--dry-run]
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

const Member = require("../models/Member");
const User = require("../models/User");
const { stripPhoneSpaces } = require("../utils/stripPhoneSpaces");

const MAX_DIGITS = 13; // longest real number, e.g. 00201012345678 minus the 00 prefix

/** The cleaned value, or null when it would merge two numbers into one. */
function cleanPhone(value) {
    const cleaned = stripPhoneSpaces(value);
    const longestRun = Math.max(0, ...(cleaned.match(/\d+/g) || []).map((d) => d.length));
    return longestRun > MAX_DIGITS ? null : cleaned;
}

async function fixField(Model, field, isDryRun) {
    // Raw collection: no tenant scoping, so every gym is covered in one pass.
    const docs = await Model.collection
        .find({ [field]: { $regex: /\d\s+\d/ } }, { projection: { [field]: 1 } })
        .toArray();

    const ops = [];
    const skipped = [];
    for (const doc of docs) {
        const cleaned = cleanPhone(doc[field]);
        if (cleaned === null) {
            skipped.push(doc);
            continue;
        }
        if (ops.length < 5) console.log(`  ${field}: "${doc[field]}" -> "${cleaned}"`);
        ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set: { [field]: cleaned } } } });
    }

    if (!isDryRun) {
        for (let i = 0; i < ops.length; i += 500) {
            await Model.collection.bulkWrite(ops.slice(i, i + 500), { ordered: false });
        }
    }

    console.log(`${Model.modelName}.${field}: ${ops.length} ${isDryRun ? "would be " : ""}fixed`);
    for (const doc of skipped) console.log(`  skipped ${doc._id}: "${doc[field]}" (looks like two numbers)`);
    return { fixed: ops.length, skipped: skipped.length };
}

async function stripPhoneSpacesBackfill({ isDryRun = process.argv.includes("--dry-run") } = {}) {
    console.log(`\n=== Strip spaces from phone numbers ${isDryRun ? "[DRY RUN]" : "[LIVE]"} ===\n`);
    const members = await fixField(Member, "phones", isDryRun);
    const users = await fixField(User, "mobile_number", isDryRun);
    return { members, users };
}

if (require.main === module) {
    const connectDB = require("../config/db");
    connectDB().then(async () => {
        try {
            await stripPhoneSpacesBackfill();
            await mongoose.disconnect();
            process.exit(0);
        } catch (err) {
            console.error("[FATAL] Backfill failed:", err.message);
            try { await mongoose.disconnect(); } catch (_) { /* ignore */ }
            process.exit(1);
        }
    });
}

module.exports = { stripPhoneSpacesBackfill, cleanPhone };

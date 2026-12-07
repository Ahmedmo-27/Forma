/**
 * One-time migration: rename "class" vocabulary to "session" in stored data.
 *
 * The code now calls a class a "Session" and one scheduled occurrence a
 * "SessionSlot". Collections keep their old names (classes, classcategories,
 * classseries, classsessions), so only field names and enum values change:
 *
 *   sessionId (ref to an occurrence) -> slotId     (members.userlog, dropins)
 *   classId / className / classCredits / opensClassIds / ... -> session*
 *   "classes" activity / enabledActivities           -> "sessions"
 *   "gym_classes" gymMode                            -> "gym_sessions"
 *   "class" drop-in kind / check-in type             -> "session"
 *   "class_credits" promotion type                   -> "session_credits"
 *
 * Run once against each database right before deploying this code:
 *   node src/scripts/migrateClassesToSessions.js            (dry run)
 *   node src/scripts/migrateClassesToSessions.js --apply
 *
 * Safe to re-run: documents already migrated have nothing left to rename.
 */
require("dotenv").config();
const mongoose = require("mongoose");

const APPLY = process.argv.includes("--apply");

// Collections whose documents carry class vocabulary (any depth).
const COLLECTIONS = [
    "classes", "classcategories", "classseries", "classsessions",
    "members", "dropins", "packages", "sharedpackagegroups", "packageexceptionrequests",
    "tenants", "tenanttypes", "locations", "migrationjobs", "migrationdrafts",
];
// In these collections "sessionId" pointed at a ClassSession and becomes "slotId".
const SLOT_REF_COLLECTIONS = new Set(["members", "dropins"]);

const VALUE_KEYS = {
    activityType: { classes: "sessions" },
    assignActivityType: { classes: "sessions" },
    enabledActivities: { classes: "sessions" },
    gymMode: { gym_classes: "gym_sessions" },
    kind: { class: "session" },
    checkInType: { class: "session" },
    type: { class_credits: "session_credits" },
    entityType: { classes: "sessions" },
    offerKind: { class: "session" },
};

const swapWord = (s) => s.replace(/CLASSES|Classes|classes|CLASS|Class|class/g, (m) => ({
    CLASSES: "SESSIONS", Classes: "Sessions", classes: "sessions",
    CLASS: "SESSION", Class: "Session", class: "session",
}[m]));

function renameKey(key, slotRefs) {
    if (slotRefs && key === "sessionId") return "slotId"; // caller only passes slotRefs for unmigrated objects
    if (!/class/i.test(key) || /classif/i.test(key)) return key;
    return swapWord(key);
}

function mapValue(key, value) {
    const table = VALUE_KEYS[key];
    if (!table) return value;
    if (typeof value === "string") return table[value] ?? value;
    if (Array.isArray(value)) return value.map((v) => (typeof v === "string" ? table[v] ?? v : v));
    return value;
}

/** Returns a rewritten copy, or the same reference when nothing changed. */
function rewrite(node, slotRefs) {
    if (Array.isArray(node)) {
        let changed = false;
        const out = node.map((v) => {
            const n = rewrite(v, slotRefs);
            if (n !== v) changed = true;
            return n;
        });
        return changed ? out : node;
    }
    if (!node || typeof node !== "object" || node instanceof Date || node instanceof mongoose.Types.ObjectId
        || node._bsontype) {
        return node;
    }
    let changed = false;
    const out = {};
    // An occurrence ref only sits beside a classId; once migrated, "sessionId" means the session itself.
    const unmigratedSlotRef = slotRefs && Object.prototype.hasOwnProperty.call(node, "classId");
    for (const [k, v] of Object.entries(node)) {
        const nk = renameKey(k, unmigratedSlotRef);
        let nv = rewrite(v, slotRefs);
        nv = mapValue(nk, nv);
        if (nk !== k || nv !== v) changed = true;
        if (Object.prototype.hasOwnProperty.call(out, nk)) {
            throw new Error(`Key clash: "${k}" -> "${nk}" already exists`);
        }
        out[nk] = nv;
    }
    return changed ? out : node;
}

async function migrateCollection(db, name) {
    const exists = await db.listCollections({ name }).hasNext();
    if (!exists) return { name, scanned: 0, changed: 0 };
    const col = db.collection(name);
    const slotRefs = SLOT_REF_COLLECTIONS.has(name);
    let scanned = 0;
    let changed = 0;
    let ops = [];
    const flush = async () => {
        if (APPLY && ops.length) await col.bulkWrite(ops, { ordered: false });
        ops = [];
    };
    for await (const doc of col.find({})) {
        scanned++;
        const next = rewrite(doc, slotRefs);
        if (next === doc) continue;
        changed++;
        ops.push({ replaceOne: { filter: { _id: doc._id }, replacement: next } });
        if (ops.length >= 500) await flush();
    }
    await flush();
    return { name, scanned, changed };
}

/** Indexes on renamed fields; new ones are built by Mongoose on startup. */
async function dropStaleIndexes(db) {
    const dropped = [];
    for (const name of COLLECTIONS) {
        const exists = await db.listCollections({ name }).hasNext();
        if (!exists) continue;
        const indexes = await db.collection(name).indexes();
        for (const idx of indexes) {
            const keys = Object.keys(idx.key || {});
            const stale = keys.some((k) => /class/i.test(k) && !/classif/i.test(k))
                || (SLOT_REF_COLLECTIONS.has(name) && keys.some((k) => k === "sessionId" || k.endsWith(".sessionId")));
            if (!stale || idx.name === "_id_") continue;
            dropped.push(`${name}.${idx.name}`);
            if (APPLY) await db.collection(name).dropIndex(idx.name);
        }
    }
    return dropped;
}

async function main() {
    const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) throw new Error("Set MONGO_URI (or MONGODB_URI)");
    await mongoose.connect(uri);
    const db = mongoose.connection.db;
    console.log(APPLY ? "Applying migration" : "Dry run (pass --apply to write)");
    for (const name of COLLECTIONS) {
        const r = await migrateCollection(db, name);
        console.log(`${r.name}: ${r.changed}/${r.scanned} documents ${APPLY ? "updated" : "would change"}`);
    }
    const dropped = await dropStaleIndexes(db);
    console.log(`${APPLY ? "Dropped" : "Would drop"} ${dropped.length} stale indexes${dropped.length ? `: ${dropped.join(", ")}` : ""}`);
    await mongoose.disconnect();
}

if (require.main === module) {
    main().catch((err) => {
        console.error(err);
        process.exit(1);
    });
}

module.exports = { rewrite, renameKey, mapValue };

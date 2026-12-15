/**
 * Migration: members and guests are no longer tied to a branch.
 *
 * Before: Member.locationId (home branch) + Member.locationIds (linked branches)
 * decided which staff could see a member, which packages could be sold to them, and
 * which branch their sales and legacy check-ins were reported under.
 *
 * After: members are gym-wide. A package's own locationScope / eligibleLocationIds
 * decides where it can be used; each subscription records the branch it was sold at
 * (subscriptions.locationId); check-ins are stamped with the desk branch.
 *
 * So branch reports keep the numbers they showed before, this script copies each
 * member's old home branch onto:
 *   - subscriptions without a sale branch          → subscriptions[].locationId
 *   - check-in / PT check-in logs without a branch  → userlog[].locationId
 *   - package requests without a desk branch        → PackageExceptionRequest.locationId
 *   - the member, as the branch they were first added at → createdLocationId
 *     (lists guests at that branch)
 * then removes Member.locationId / Member.locationIds and their indexes. Idempotent.
 *
 * Usage:
 *   node src/scripts/migrateMembersOffBranches.js [--dry-run] [--prod]
 *   npm run migrate:members-off-branches -- [--dry-run]
 *
 * --prod loads MONGO_URI from repo-root prod.env (override). Without --prod the script
 * refuses to run against a database named "prod".
 */

const path = require("path");
const dotenv = require("dotenv");
const mongoose = require("mongoose");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
const IS_PROD = process.argv.includes("--prod");
if (IS_PROD) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}

const STAMPED_LOG_TYPES = ["check-in", "pt-session"];
const OLD_MEMBER_INDEXES = [
    { tenantId: 1, locationId: 1 },
    { tenantId: 1, locationId: 1, status: 1 },
    { tenantId: 1, locationIds: 1 },
];

function homeBranchOf(member) {
    if (member.locationId) return member.locationId;
    const linked = Array.isArray(member.locationIds) ? member.locationIds.filter(Boolean) : [];
    return linked[0] || null;
}

/** One bulk op per member that has a home branch: stamp unstamped sales/check-ins, drop the fields. */
function buildMemberOps(members) {
    const ops = [];
    for (const member of members) {
        const home = homeBranchOf(member);
        const update = { $unset: { locationId: "", locationIds: "" } };
        const arrayFilters = [];
        if (home) {
            const needsSub = (member.subscriptions || []).some((sub) => !sub.locationId);
            const needsLog = (member.userlog || []).some(
                (log) => STAMPED_LOG_TYPES.includes(log.type) && !log.locationId,
            );
            if (needsSub || needsLog || !member.createdLocationId) update.$set = {};
            if (!member.createdLocationId) update.$set.createdLocationId = home;
            if (needsSub) {
                update.$set["subscriptions.$[s].locationId"] = home;
                arrayFilters.push({ "s.locationId": null });
            }
            if (needsLog) {
                update.$set["userlog.$[l].locationId"] = home;
                arrayFilters.push({ "l.type": { $in: STAMPED_LOG_TYPES }, "l.locationId": null });
            }
        }
        ops.push({
            updateOne: {
                filter: { _id: member._id },
                update,
                ...(arrayFilters.length ? { arrayFilters } : {}),
            },
        });
    }
    return ops;
}

async function migrateMembersOffBranches({ isDryRun = process.argv.includes("--dry-run") } = {}) {
    const db = mongoose.connection.db;
    const members = db.collection("members");
    const requests = db.collection("packageexceptionrequests");

    console.log(`\nMIGRATE: members off branches — ${isDryRun ? "DRY RUN" : "LIVE"} — db "${db.databaseName}"`);

    const withBranch = { $or: [{ locationId: { $exists: true } }, { locationIds: { $exists: true } }] };
    const total = await members.countDocuments(withBranch);
    console.log(`  Members still carrying a branch: ${total}`);

    let subsStamped = 0;
    let logsStamped = 0;
    let requestsStamped = 0;
    const cursor = members.find(withBranch, {
        projection: {
            locationId: 1,
            locationIds: 1,
            createdLocationId: 1,
            "subscriptions.locationId": 1,
            "userlog.type": 1,
            "userlog.locationId": 1,
        },
    });

    let batch = [];
    const flush = async () => {
        if (!batch.length) return;
        for (const member of batch) {
            const home = homeBranchOf(member);
            if (!home) continue;
            subsStamped += (member.subscriptions || []).filter((s) => !s.locationId).length;
            logsStamped += (member.userlog || [])
                .filter((l) => STAMPED_LOG_TYPES.includes(l.type) && !l.locationId).length;
            const res = isDryRun
                ? { modifiedCount: await requests.countDocuments({ member: member._id, locationId: null }) }
                : await requests.updateMany({ member: member._id, locationId: null }, { $set: { locationId: home } });
            requestsStamped += res.modifiedCount || 0;
        }
        if (!isDryRun) await members.bulkWrite(buildMemberOps(batch), { ordered: false });
        batch = [];
    };
    for await (const member of cursor) {
        batch.push(member);
        if (batch.length >= 500) await flush();
    }
    await flush();

    let droppedIndexes = 0;
    const existing = await members.indexes();
    for (const key of OLD_MEMBER_INDEXES) {
        const match = existing.find((ix) => JSON.stringify(ix.key) === JSON.stringify(key));
        if (!match) continue;
        droppedIndexes += 1;
        if (!isDryRun) await members.dropIndex(match.name);
    }
    if (!isDryRun) await members.createIndex({ tenantId: 1, "subscriptions.locationId": 1 });

    const verb = isDryRun ? "would be" : "were";
    console.log(`  Subscriptions stamped with sale branch: ${subsStamped} ${verb} updated`);
    console.log(`  Check-in logs stamped with branch:      ${logsStamped} ${verb} updated`);
    console.log(`  Package requests stamped with branch:   ${requestsStamped} ${verb} updated`);
    console.log(`  Members cleared of branch fields:       ${total} ${verb} updated`);
    console.log(`  Old member branch indexes dropped:      ${droppedIndexes}`);
    if (!isDryRun) {
        const left = await members.countDocuments(withBranch);
        console.log(`  Members still carrying a branch after:  ${left}`);
    }
    return { total, subsStamped, logsStamped, requestsStamped, droppedIndexes };
}

if (require.main === module) {
    require("dns").setServers(["1.1.1.1", "8.8.8.8"]);
    (async () => {
        try {
            await mongoose.connect(process.env.MONGO_URI);
            const name = mongoose.connection.db.databaseName;
            if (name === "prod" && !IS_PROD) {
                throw new Error('Refusing to run against the "prod" database without --prod');
            }
            await migrateMembersOffBranches();
            await mongoose.disconnect();
            process.exit(0);
        } catch (err) {
            console.error("[FATAL] Migration failed:", err.message);
            try { await mongoose.disconnect(); } catch (_) { /* ignore */ }
            process.exit(1);
        }
    })();
}

module.exports = { migrateMembersOffBranches, buildMemberOps, homeBranchOf };

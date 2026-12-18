const Lead = require("../models/Lead");
const Member = require("../models/Member");
const Notification = require("../models/Notification");
const Tenant = require("../models/Tenant");
const { getEffectiveFeatures } = require("../models/Tenant");
const { entitlementFromTenant } = require("../utils/entitlementLoader");
const { runAsPlatform, runWithTenant } = require("../context/tenantContext");
const { localDateKey, addLocalDays, zonedParts } = require("./bi/time");
const logger = require("../utils/logger");

const { OPEN_STAGES } = Lead;
/** Days until the first follow-up, per lead type. */
const FOLLOW_UP_DAYS = { new_guest: 1, referral: 1, pt_interest: 1, renewal: 2, upgrade: 3, win_back: 3 };
/** These leads are about someone who has not bought yet; every other type but PT needs a past member. */
const GUEST_TYPES = ["new_guest", "referral"];
/** Gym time: a morning reminder, then an afternoon one for whoever is still waiting. */
const MORNING_HOUR = 8;
const AFTERNOON_HOUR = 16;
const REMINDER_NAMES = 3;
/** One reply instead of 101 rows per round trip: each trip to the database costs ~180 ms. */
const ONE_REPLY = 20000;
/** Older guests become leads only when someone adds them by hand. */
const GUEST_MAX_AGE_DAYS = 90;

const gymTimeZone = (tenant) => tenant?.settings?.locale?.timezone || "Africa/Cairo";
const gymToday = (tenant, now = new Date()) => localDateKey(now, gymTimeZone(tenant));
const defaultNextStep = (type, today) => addLocalDays(today, FOLLOW_UP_DAYS[type]);

/** When this lead was won: the first sale made since it opened, or null. */
function wonAt(lead, member, now = new Date()) {
    const sales = lead.type === "pt_interest" ? member.pt_subscriptions : member.subscriptions;
    const since = new Date(lead.createdAt).getTime();
    const times = (sales || [])
        .filter((s) => s.createdAt && !s.refunded && !s.cancelled && s.reviewStatus !== "denied")
        .map((s) => new Date(s.createdAt).getTime())
        .filter((at) => at >= since);
    if (times.length) return new Date(Math.min(...times));
    // An import can turn a guest into a member with backdated sales.
    return GUEST_TYPES.includes(lead.type) && member.status !== "guest" ? now : null;
}

const isDuplicateOnly = (error) => {
    const errors = error?.writeErrors || [];
    return errors.length ? errors.every((e) => (e.code ?? e.err?.code) === 11000) : error?.code === 11000;
};

/**
 * Bring the pipeline in line with the member records (call inside a tenant context):
 * recent guests who never had a lead get one, open leads follow the member's sales rep,
 * a sale closes the lead as won, and leads of deleted members go away.
 * Reading the records covers every way a guest, transfer or sale is made.
 *
 * shortcut: reads every recent guest and open lead on each call, throttle it if a gym passes ~20k guests.
 */
async function syncLeads(today, now = new Date()) {
    const [guests, known, open] = await Promise.all([
        Member.find({
            status: "guest",
            isBlocked: { $ne: true },
            createdAt: { $gte: new Date(now.getTime() - GUEST_MAX_AGE_DAYS * 86400000) },
        }).select("_id assignedSales").batchSize(ONE_REPLY).lean(),
        Lead.distinct("member"),
        Lead.find({ stage: { $in: OPEN_STAGES } }).select("member type owner createdAt")
            .populate({
                path: "member",
                select: [
                    "status assignedSales",
                    ...["subscriptions", "pt_subscriptions"].flatMap((list) => ["createdAt", "refunded", "cancelled", "reviewStatus"].map((f) => `${list}.${f}`)),
                ].join(" "),
                options: { batchSize: ONE_REPLY },
            })
            .batchSize(ONE_REPLY)
            .lean(),
    ]);

    const hadLead = new Set(known.map(String));
    const ops = guests.filter((g) => !hadLead.has(String(g._id))).map((g) => ({
        insertOne: { document: { member: g._id, type: "new_guest", owner: g.assignedSales || null, nextStepOn: defaultNextStep("new_guest", today) } },
    }));
    for (const lead of open) {
        const filter = { _id: lead._id, stage: { $in: OPEN_STAGES } };
        if (!lead.member) {
            ops.push({ deleteOne: { filter } });
            continue;
        }
        const owner = lead.member.assignedSales || null;
        const closedAt = wonAt(lead, lead.member, now);
        if (closedAt) {
            ops.push({ updateOne: { filter, update: {
                $set: { stage: "won", owner, closedAt, nextStepOn: null },
                $push: { activities: { kind: "stage", stage: "won", by: null, at: closedAt } },
            } } });
        } else if (String(owner) !== String(lead.owner || null)) {
            ops.push({ updateOne: { filter, update: { $set: { owner } } } });
        }
    }
    if (!ops.length) return 0;
    try {
        await Lead.bulkWrite(ops, { ordered: false });
    } catch (error) {
        // Two boards opened at once both add the same guest; the unique index keeps one.
        if (!isDuplicateOnly(error)) throw error;
    }
    return ops.length;
}

/** One reminder per rep each morning and afternoon, however many leads are due. It names the ones waiting longest. */
async function remindCurrentTenant(today, hour) {
    if (hour < MORNING_HOUR) return 0;
    const afternoon = hour >= AFTERNOON_HOUR;
    const due = await Lead.aggregate([
        { $match: { stage: { $in: OPEN_STAGES }, nextStepOn: { $lte: today }, owner: { $ne: null } } },
        { $sort: { nextStepOn: 1, _id: 1 } },
        { $group: { _id: "$owner", count: { $sum: 1 }, members: { $push: "$member" } } },
        { $project: { count: 1, members: { $slice: ["$members", REMINDER_NAMES] } } },
    ]);
    if (!due.length) return 0;
    const people = await Member.find({ _id: { $in: due.flatMap((d) => d.members) } }).select("name").lean();
    const nameOf = new Map(people.map((m) => [String(m._id), m.name]));
    let created = 0;
    for (const { _id: recipient, count, members } of due) {
        const names = members.map((id) => nameOf.get(String(id))).filter(Boolean);
        try {
            await Notification.create({
                recipient,
                type: "lead_followups_due",
                title: afternoon ? "Still waiting for a follow-up today" : "Follow-ups due today",
                message: `${count}: ${names.join(", ")}${count > names.length ? "…" : ""}`,
                metadata: { count, names, afternoon },
                dedupeKey: `lead_followups:${today}${afternoon ? ":pm" : ""}`,
            });
            created += 1;
        } catch (error) {
            if (error?.code !== 11000) throw error;
        }
    }
    return created;
}

/** Hourly: sync every gym with the sales CRM, and remind reps in the morning and afternoon, gym time. One gym failing never blocks the rest. */
async function runLeadFollowUps(now = new Date()) {
    const tenants = await runAsPlatform(
        () => Tenant.find({ status: { $nin: ["suspended", "cancelled"] } })
            .select("_id slug planId tenantTypeId featureOverrides featureTrials billing settings.locale")
            .populate("tenantTypeId planId", "features")
            .lean(),
        { reason: "lead_followups" }
    );
    const totals = { tenants: 0, reminded: 0, failed: 0 };
    for (const tenant of tenants) {
        const base = entitlementFromTenant(tenant);
        if (!base || !getEffectiveFeatures(tenant, base).includes("sales_crm")) continue;
        try {
            await runWithTenant({ tenantId: String(tenant._id), tenantSlug: tenant.slug }, async () => {
                const today = gymToday(tenant, now);
                await syncLeads(today, now);
                totals.reminded += await remindCurrentTenant(today, zonedParts(now, gymTimeZone(tenant)).hour);
            });
            totals.tenants += 1;
        } catch (error) {
            totals.failed += 1;
            logger.error("sales", "Lead follow-ups failed for tenant", { tenantId: String(tenant._id), error: error.message });
        }
    }
    return totals;
}

module.exports = { GUEST_TYPES, gymToday, defaultNextStep, wonAt, syncLeads, remindCurrentTenant, runLeadFollowUps };

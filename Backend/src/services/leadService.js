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
const REMINDER_HOUR = 8;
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

/** One reminder per rep per day, however many leads are due. */
async function remindCurrentTenant(today) {
    const due = await Lead.aggregate([
        { $match: { stage: { $in: OPEN_STAGES }, nextStepOn: { $lte: today }, owner: { $ne: null } } },
        { $group: { _id: "$owner", count: { $sum: 1 } } },
    ]);
    let created = 0;
    for (const { _id: recipient, count } of due) {
        try {
            await Notification.create({
                recipient,
                type: "lead_followups_due",
                title: "Follow-ups due today",
                message: `Leads that need a follow-up today: ${count}`,
                metadata: { count },
                dedupeKey: `lead_followups:${today}`,
            });
            created += 1;
        } catch (error) {
            if (error?.code !== 11000) throw error;
        }
    }
    return created;
}

/** Hourly: sync every gym with the sales CRM, and remind reps from 8:00 gym time. One gym failing never blocks the rest. */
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
                if (zonedParts(now, gymTimeZone(tenant)).hour >= REMINDER_HOUR) totals.reminded += await remindCurrentTenant(today);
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

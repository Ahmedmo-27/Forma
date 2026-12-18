const Member = require("../models/Member");
const logger = require("./logger");
const { frozenPackage, extendForFreeze } = require("./memberFreeze");
const { coveringSubscriptionMatch } = require("./subscriptionUtils");
const { runAsPlatform, runWithTenant } = require("../context/tenantContext");
const { runExclusive } = require("./schedulerLock");
const { recordStart, recordFinish } = require("./jobRuns");
const monitoring = require("../services/monitoring");

/**
 * Keep member status in step with coverage: active members with no open
 * package spanning now become expired, and expired members covered again
 * (end date edited, queued renewal started) become active.
 * Frozen members are left alone: their end date only moves when the freeze
 * ends (processFreezeCycles / check-in), which then expires them if needed.
 */
async function processExpiryCycles() {
    return runAsPlatform(async () => {
        const covering = { $elemMatch: coveringSubscriptionMatch(new Date()) };
        try {
            const expired = await Member.updateMany(
                { status: "active", "subscriptions.0": { $exists: true }, subscriptions: { $not: covering } },
                { $set: { status: "expired" } }
            );
            const reactivated = await Member.updateMany(
                { status: "expired", subscriptions: covering },
                { $set: { status: "active", isMember: true } }
            );
            if (expired.modifiedCount > 0 || reactivated.modifiedCount > 0) {
                logger.info("scheduler", "Expiry cycle processed", {
                    expiredCount: expired.modifiedCount,
                    reactivatedCount: reactivated.modifiedCount,
                });
            }
        } catch (error) {
            logger.error("scheduler", "Expiry cycle error", { error: error.message });
        }
    }, { reason: "scheduled_expiry_cycle" });
}

/**
 * Unfreeze members whose freeze end date has passed.
 * Also handles future-scheduled freezes that should now start.
 */
async function processFreezeCycles() {
    return runAsPlatform(async () => {
        const now = new Date();

        try {
            // 1. Unfreeze: members with status "frozen" whose latest freeze endDate <= now
            // Skip members whose open freezes all end later, and never load userlog:
            // it grows with every check-in. The log line is pushed separately below.
            const frozenMembers = await Member.find({
                status: "frozen",
                $or: [
                    { freeze: { $not: { $elemMatch: { endedBy: null } } } },
                    { freeze: { $elemMatch: { endedBy: null, endDate: { $lte: now } } } },
                ],
            }).select("tenantId status freeze subscriptions assignedSales createdBy");

            let unfrozenCount = 0;
            for (const member of frozenMembers) {
                const activeFreeze = member.freeze
                    .filter(f => !f.endedBy)
                    .sort((a, b) => new Date(b.startDate) - new Date(a.startDate))[0];

                if (!activeFreeze) {
                    member.status = frozenPackage(member, null) ? "active" : "expired";
                    await member.save();
                    unfrozenCount++;
                    continue;
                }

                const freezeEnd = new Date(activeFreeze.endDate);
                if (freezeEnd <= now) {
                    const currentSub = frozenPackage(member, activeFreeze);
                    if (!currentSub) {
                        member.status = "expired";
                        await member.save();
                        unfrozenCount++;
                        continue;
                    }

                    // Freeze period has ended — reactivate
                    member.status = "active";

                    // Extend subscription by the freeze duration
                    const frozenDays = Math.ceil((freezeEnd - new Date(activeFreeze.startDate)) / 86400000);
                    extendForFreeze(currentSub, frozenDays, now);

                    await member.save();

                    const actorId = member.assignedSales || member.createdBy || activeFreeze.createdBy;
                    if (actorId) {
                        await Member.updateOne({ _id: member._id }, {
                            $push: {
                                userlog: {
                                    type: "other",
                                    text: `Freeze ended automatically. Subscription extended.`,
                                    createdBy: actorId,
                                    createdAt: new Date(),
                                },
                            },
                        });
                    }
                    unfrozenCount++;
                }
            }

            // 2. Start scheduled freezes: active members with a freeze running now.
            // Match the running freeze in the query: old freezes stay in the array forever.
            const activeMembers = await Member.find({
                status: "active",
                freeze: { $elemMatch: { startDate: { $lte: now }, endDate: { $gt: now }, endedBy: null } },
            }).select("tenantId status freeze");

            let frozenCount = 0;
            for (const member of activeMembers) {
                // Find a freeze that started but hasn't ended yet (no endedBy) and member is still active
                const pendingFreeze = member.freeze
                    .filter(f => !f.endedBy && new Date(f.startDate) <= now && new Date(f.endDate) > now)
                    .sort((a, b) => new Date(b.startDate) - new Date(a.startDate))[0];

                if (pendingFreeze && member.status === "active") {
                    member.status = "frozen";
                    await member.save();
                    frozenCount++;
                }
            }

            if (unfrozenCount > 0 || frozenCount > 0) {
                logger.info("scheduler", "Freeze cycle processed", { unfrozenCount, frozenCount });
            }
        } catch (error) {
            logger.error("scheduler", "Freeze cycle error", { error: error.message });
        }
    }, { reason: "scheduled_freeze_cycle" });
}

/**
 * Lift timed suspensions whose suspendedUntil has passed (members + staff).
 */
async function processSuspensionLifts() {
    const { clearRestrictionFields: clearMemberRestriction } = require("./memberRestriction");
    const { clearRestrictionFields: clearStaffRestriction } = require("./staffRestriction");
    const { bumpTokenVersion } = require("./passwordUtils");
    const { invalidateAuthContext } = require("../middleware/authContextCache");
    const User = require("../models/User");
    return runAsPlatform(async () => {
        const now = new Date();
        try {
            const expired = await Member.find({
                isBlocked: true,
                restrictionType: "suspend",
                suspendedUntil: { $lte: now },
            }).select("_id name systemId userlog");

            let lifted = 0;
            for (const member of expired) {
                clearMemberRestriction(member);
                member.userlog.push({
                    type: "other",
                    text: "Suspension ended automatically",
                    createdBy: null,
                });
                await member.save();
                lifted += 1;
            }

            const expiredStaff = await User.find({
                isBlocked: true,
                restrictionType: "suspend",
                suspendedUntil: { $lte: now },
            }).select("_id name tenantId tokenVersion");

            let staffLifted = 0;
            for (const staff of expiredStaff) {
                clearStaffRestriction(staff);
                bumpTokenVersion(staff);
                await staff.save();
                invalidateAuthContext({ userId: staff._id, tenantId: staff.tenantId });
                staffLifted += 1;
            }

            if (lifted > 0 || staffLifted > 0) {
                logger.info("scheduler", "Suspension lifts processed", {
                    liftedCount: lifted,
                    staffLiftedCount: staffLifted,
                });
            }
        } catch (error) {
            logger.error("scheduler", "Suspension lift cycle error", { error: error.message });
        }
    }, { reason: "scheduled_suspension_lift" });
}

/**
 * Members with no sales rep belong to that gym's primary sales manager.
 * Runs per tenant so the tenant plugin does not assign one manager across gyms.
 */
async function assignOpenMembers() {
    const Tenant = require("../models/Tenant");
    const { assignOpenMembersToSalesManager } = require("./salesAssignment");
    const { assignOpenMembersToHeadCoach } = require("./coachAssignment");
    try {
        const tenants = await runAsPlatform(() => Tenant.find().select("_id slug").lean());
        for (const tenant of tenants) {
            await runWithTenant(
                { tenantId: String(tenant._id), tenantSlug: tenant.slug },
                async () => {
                    await assignOpenMembersToSalesManager();
                    await assignOpenMembersToHeadCoach();
                }
            );
        }
    } catch (error) {
        logger.error("scheduler", "Sales assignment cycle error", { error: error.message });
    }
}

/**
 * Start all scheduled tasks
 */
const HALF_HOUR_MS = 30 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** Timer handles so a graceful shutdown can stop every job. */
const timers = [];

function every(ms, fn) {
    const handle = setInterval(fn, ms);
    timers.push(handle);
    return handle;
}

function later(ms, fn) {
    const handle = setTimeout(fn, ms);
    timers.push(handle);
    return handle;
}

/**
 * Wrap a job so only one instance runs it per interval (overlapping deploys,
 * replicas) and record its last run for the platform health page. The wrapped
 * job never rejects: failures are logged and reported to monitoring.
 */
function exclusive(name, intervalMs, job) {
    return async () => {
        const startedAt = new Date();
        let ran = false;
        let result;
        try {
            result = await runExclusive(name, intervalMs, async () => {
                ran = true;
                await recordStart(name, intervalMs, startedAt);
                return job();
            });
            if (ran) await recordFinish(name, { startedAt, result });
        } catch (error) {
            logger.error("scheduler", "Scheduled job failed", { job: name, error: error.message });
            monitoring.captureException(error, { tags: { area: "scheduler", job: name } });
            if (ran) await recordFinish(name, { startedAt, error });
        }
        return result;
    };
}

function runMaintenanceRemindersJob() {
    const { runMaintenanceReminders } = require("../services/maintenanceReminders");
    return runMaintenanceReminders();
}

function runDunningJob() {
    const { runDunning } = require("../services/billing/dunningService");
    return runDunning();
}

function runAuditReplayJob() {
    const { replayDeadLetters } = require("./audit");
    return replayDeadLetters();
}

function runOwnerDigestJob() {
    const { runOwnerDigests } = require("../services/ownerDigest");
    return runOwnerDigests();
}

function runMemberDepositOverdueJob() {
    const { runMemberDepositOverdue } = require("../services/billing/memberDepositOverdueJob");
    return runMemberDepositOverdue();
}

function runMemberAppExpiryJob() {
    const { runMemberAppExpiry } = require("../services/memberApp/expiryJob");
    return runMemberAppExpiry();
}

function runWaitlistExpiryJob() {
    const { runWaitlistExpiry } = require("../services/memberApp/expiryJob");
    return runWaitlistExpiry();
}

function runCoachingInactivityAlertsJob() {
    const { runCoachingInactivityAlerts } = require("../services/coaching/adherenceAlerts");
    return runCoachingInactivityAlerts();
}

function runCoachingPtExpiryJob() {
    const { runPtExpiry } = require("../services/coaching/ptExpiry");
    return runPtExpiry();
}

function runFormClipCleanupJob() {
    const { runFormClipCleanup } = require("../services/coaching/formClips");
    return runFormClipCleanup();
}

function runPtRemindersJob() {
    const { runPtReminders } = require("../services/coaching/ptBooking");
    return runPtReminders();
}

function runLeadFollowUpsJob() {
    const { runLeadFollowUps } = require("../services/leadService");
    return runLeadFollowUps();
}

/** Job name, interval, and runner for every scheduled task. */
const JOBS = [
    { name: "freeze_cycles", intervalMs: HALF_HOUR_MS, run: processFreezeCycles, startDelayMs: 0 },
    { name: "suspension_lifts", intervalMs: HALF_HOUR_MS, run: processSuspensionLifts, startDelayMs: 60 * 1000 },
    { name: "expiry_cycles", intervalMs: HALF_HOUR_MS, run: processExpiryCycles, startDelayMs: 0 },
    { name: "assign_open_members", intervalMs: HALF_HOUR_MS, run: assignOpenMembers, startDelayMs: 0 },
    // BI snapshots are hourly and idempotent. Platform rollup is daily (00:00 UTC).
    { name: "analytics", intervalMs: HOUR_MS, run: runAnalyticsJobs, startDelayMs: 60 * 1000 },
    { name: "owner_reminders", intervalMs: HOUR_MS, run: runOwnerReminders, startDelayMs: 90 * 1000 },
    { name: "dunning", intervalMs: HOUR_MS, run: runDunningJob, startDelayMs: 2 * 60 * 1000 },
    // Member deposit hard-stop on settleBy (no member grace).
    { name: "member_deposit_overdue", intervalMs: HOUR_MS, run: runMemberDepositOverdueJob, startDelayMs: 2.5 * 60 * 1000 },
    // Unpaid app orders and bookings for ended classes give their seats back.
    { name: "member_app_expiry", intervalMs: 15 * 60 * 1000, run: runMemberAppExpiryJob, startDelayMs: 75 * 1000 },
    // Class waitlist holds run out after 5–120 minutes: free the seat for the next member in line.
    { name: "waitlist_holds", intervalMs: 60 * 1000, run: runWaitlistExpiryJob, startDelayMs: 80 * 1000 },
    // Each branch is reminded at most once per MAINTENANCE_REMINDER_REPEAT_HOURS window.
    { name: "maintenance_reminders", intervalMs: HOUR_MS, run: runMaintenanceRemindersJob, startDelayMs: 2 * 60 * 1000 },
    { name: "owner_weekly_digest", intervalMs: HOUR_MS, run: runOwnerDigestJob, startDelayMs: 3 * 60 * 1000 },
    { name: "audit_dead_letter_replay", intervalMs: HOUR_MS, run: runAuditReplayJob, startDelayMs: 5 * 60 * 1000 },
    // Coaching plans of members whose PT period ended are hidden from the app (unless a coach unhid them).
    { name: "coaching_pt_expiry", intervalMs: 24 * HOUR_MS, run: runCoachingPtExpiryJob, startDelayMs: 4 * 60 * 1000 },
    // Coaches hear about PT clients with nothing logged for 4+ days; de-duplicated per member per 4 days.
    { name: "coaching_inactivity_alerts", intervalMs: HOUR_MS, run: runCoachingInactivityAlertsJob, startDelayMs: 4.5 * 60 * 1000 },
    // Guests become leads, sales close them, and reps are reminded of due follow-ups each morning and afternoon.
    { name: "lead_followups", intervalMs: HOUR_MS, run: runLeadFollowUpsJob, startDelayMs: 5.5 * 60 * 1000 },
    // Form clips go after the gym's retention (7 days unless super admin changed it); unfinished uploads after a day.
    // Members hear about a booked 1:1 PT session about 2 hours before it, once.
    { name: "pt_reminders", intervalMs: 10 * 60 * 1000, run: runPtRemindersJob, startDelayMs: 6.5 * 60 * 1000 },
    { name: "form_clip_cleanup", intervalMs: HOUR_MS, run: runFormClipCleanupJob, startDelayMs: 6 * 60 * 1000 },
];

/**
 * Start all scheduled tasks
 */
function startScheduledTasks() {
    for (const job of JOBS) {
        const tick = exclusive(job.name, job.intervalMs, job.run);
        if (job.startDelayMs > 0) later(job.startDelayMs, tick);
        else tick();
        every(job.intervalMs, tick);
    }

    logger.info("scheduler", "Scheduled tasks started", { jobs: JOBS.map((job) => job.name) });
}

/** Stop every scheduled job (used by graceful shutdown). */
function stopScheduledTasks() {
    while (timers.length) {
        const handle = timers.pop();
        clearInterval(handle);
        clearTimeout(handle);
    }
}

async function runOwnerReminders() {
    const { runOwnerReminders: sendDueReminders } = require("../services/ownerMail");
    try {
        return await sendDueReminders();
    } catch (error) {
        logger.error("mail", "Owner reminder run failed", { error: error.message });
        throw error;
    }
}

async function runAnalyticsJobs() {
    const hour = new Date().getUTCHours();
    const { runDueBiSnapshots } = require("../services/bi/snapshotJob");
    const tasks = [
        runDueBiSnapshots().catch((error) => {
            logger.error("bi", "Snapshot run failed", { error: error.message });
            throw error;
        }),
    ];
    if (hour === 0) {
        const { computeDailySnapshot } = require("../services/platformAnalyticsService");
        tasks.push(computeDailySnapshot().catch((error) => {
            logger.error("platform", "Platform snapshot failed", { error: error.message });
            throw error;
        }));
    }
    const results = await Promise.allSettled(tasks);
    const failed = results.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
    return { gymSnapshots: results[0].value ?? null, platformSnapshot: hour === 0 };
}

module.exports = { JOBS, exclusive, startScheduledTasks, stopScheduledTasks, runMaintenanceRemindersJob, processFreezeCycles, processExpiryCycles, assignOpenMembers, runAnalyticsJobs, runOwnerReminders };

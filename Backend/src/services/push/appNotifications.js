/**
 * Staff-written push notifications (Management → App notifications).
 *
 * Audiences are the people with an app login, filtered by their membership
 * status. Each of them gets it in News; the push goes to the phones they have.
 * Runs inside the gym's tenant context.
 */
const Member = require("../../models/Member");
const MemberDevice = require("../../models/MemberDevice");
const MemberPortalAccount = require("../../models/MemberPortalAccount");
const AppNotification = require("../../models/AppNotification");
const { AUDIENCES, OPENS, LIMITS } = require("../../models/AppNotification");
const logger = require("../../utils/logger");
const { isPushConfigured } = require("./fcm");
const { sendCustomToMembers, DeviceError } = require("./memberPush");

const DAILY_LIMIT = 20;
// Minimum gap between two sends from one gym, so members are not flooded.
const COOLDOWN_MINUTES = 10;
const COOLDOWN_MS = COOLDOWN_MINUTES * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// A send still "sending" after this long was cut off (server restart).
const STALE_SENDING_MS = 15 * 60 * 1000;

/** Which audience buckets one member falls in. */
function bucketsFor(member) {
    const guest = member.status === "guest" || member.isMember === false || member.memberId == null;
    if (guest) return ["all", "guests"];
    const buckets = ["all", "members"];
    if (["active", "frozen", "expired"].includes(member.status)) buckets.push(member.status);
    return buckets;
}

/** Members with an app login, with their phone counts (0: turned notifications off, or never opened the app). */
async function reachableMembers() {
    const [accounts, perMember] = await Promise.all([
        MemberPortalAccount.find({ disabled: { $ne: true } }).select("member").lean().exec(),
        MemberDevice.aggregate([{ $group: { _id: "$member", devices: { $sum: 1 } } }]).exec(),
    ]);
    if (!accounts.length) return [];
    const devicesById = new Map(perMember.map((r) => [String(r._id), r.devices]));
    const members = await Member.find({ _id: { $in: accounts.map((a) => a.member) } })
        .select("_id status isMember memberId")
        .lean()
        .exec();
    return members.map((m) => ({ ...m, devices: devicesById.get(String(m._id)) || 0 }));
}

/** { all: { members, devices }, members: {...}, ... } for the audience picker. */
async function audienceCounts() {
    const counts = Object.fromEntries(AUDIENCES.map((a) => [a, { members: 0, devices: 0 }]));
    for (const m of await reachableMembers()) {
        for (const bucket of bucketsFor(m)) {
            counts[bucket].members += 1;
            counts[bucket].devices += m.devices;
        }
    }
    return counts;
}

function cleanTexts(input, { required }) {
    const title = String(input?.title || "").trim();
    const body = String(input?.body || "").trim();
    if (!required && !title && !body) return null;
    if (!title || !body) {
        throw new DeviceError(400, "VALIDATION_ERROR", required
            ? "Write a title and a message."
            : "The Arabic version needs both a title and a message, or leave both empty.");
    }
    if (title.length > LIMITS.title) throw new DeviceError(400, "VALIDATION_ERROR", `Keep the title under ${LIMITS.title} characters.`);
    if (body.length > LIMITS.body) throw new DeviceError(400, "VALIDATION_ERROR", `Keep the message under ${LIMITS.body} characters.`);
    return { title, body };
}

function finalStatus({ sent, failed }) {
    if (sent === 0 && failed === 0) return "no_devices";
    if (sent === 0) return "failed";
    return failed > 0 ? "partial" : "sent";
}

/** The newest send, or null. */
async function latestNotification() {
    return AppNotification.findOne({}).sort({ createdAt: -1 }).lean().exec();
}

/** When the gym may send again (null when it already can). */
function cooldownUntil(latest, now = new Date()) {
    if (!latest?.createdAt) return null;
    const until = new Date(new Date(latest.createdAt).getTime() + COOLDOWN_MS);
    return until > now ? until : null;
}

/** Sends cut off by a restart would say "sending" forever: close them with what got through. */
async function closeStaleSends(now = new Date()) {
    await AppNotification.updateMany(
        { status: "sending", updatedAt: { $lt: new Date(now.getTime() - STALE_SENDING_MS) } },
        [{ $set: { status: { $cond: [{ $gt: ["$stats.delivered", 0] }, "partial", "failed"] }, finishedAt: now } }],
        { updatePipeline: true },
    ).exec();
}

/**
 * Start sending one notification to an audience. The history row is saved
 * first as "sending"; phones are sent to in the background and the row's
 * numbers go up after each batch, so the dashboard tracker can follow it.
 * @returns {{ notification, done }} the saved row, and a promise that settles when sending ends (for tests)
 */
async function sendAppNotification({ en, ar, audience, opens = "home", user, now = new Date() }) {
    const textEn = cleanTexts(en, { required: true });
    const textAr = cleanTexts(ar, { required: false });
    if (!AUDIENCES.includes(audience)) throw new DeviceError(400, "VALIDATION_ERROR", "Choose who gets the notification.");
    const section = OPENS.includes(opens) ? opens : "home";
    if (!isPushConfigured()) {
        throw new DeviceError(503, "PUSH_NOT_CONFIGURED", "Push notifications are not set up on this server yet.");
    }

    const [sentToday, latest] = await Promise.all([sentInLastDay(now), latestNotification()]);
    if (sentToday >= DAILY_LIMIT) {
        throw new DeviceError(429, "PUSH_DAILY_LIMIT", `Your gym can send up to ${DAILY_LIMIT} notifications a day. Try again tomorrow.`);
    }
    const wait = cooldownUntil(latest, now);
    if (wait) {
        const minutes = Math.max(1, Math.ceil((wait - now) / 60000));
        const error = new DeviceError(429, "PUSH_COOLDOWN", `Wait ${minutes} more minute${minutes === 1 ? "" : "s"} before the next notification.`);
        error.retryAt = wait;
        throw error;
    }

    const recipients = (await reachableMembers()).filter((m) => bucketsFor(m).includes(audience));
    if (!recipients.length) {
        throw new DeviceError(409, "NO_RECIPIENTS", "No one in this group has an app login yet.");
    }
    const devices = recipients.reduce((sum, m) => sum + m.devices, 0);

    const notification = await AppNotification.create({
        en: textEn,
        ar: textAr || { title: "", body: "" },
        audience,
        opens: section,
        status: "sending",
        stats: { members: recipients.length, devices, delivered: 0, failed: 0 },
        sentBy: user.id,
        sentByName: user.name || "",
    });

    const setStats = (fields) => AppNotification.updateOne({ _id: notification._id }, { $set: fields }).exec();
    // Runs after the response; the tenant context carries over to these awaits.
    const done = sendCustomToMembers(
        recipients.map((m) => m._id),
        { en: textEn, ar: textAr },
        section,
        ({ devices: total, sent, failed }) => setStats({ "stats.devices": total, "stats.delivered": sent, "stats.failed": failed }),
    )
        .then((result) => setStats({
            status: finalStatus(result),
            "stats.devices": result.devices,
            "stats.delivered": result.sent,
            "stats.failed": result.failed,
            finishedAt: new Date(),
        }))
        .catch(async (error) => {
            logger.error("push", "app notification send failed", { id: String(notification._id), error: error.message });
            await setStats({ status: "failed", finishedAt: new Date() }).catch(() => {});
        });

    return { notification, done };
}

/** One send, for the tracker. */
async function getAppNotification(id) {
    return AppNotification.findOne({ _id: id }).lean().exec();
}

async function listAppNotifications({ page = 1, limit = 20 }) {
    const skip = (page - 1) * limit;
    const [total, rows] = await Promise.all([
        AppNotification.countDocuments({}).exec(),
        AppNotification.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean().exec(),
    ]);
    return { total, rows };
}

async function sentInLastDay(now = new Date()) {
    return AppNotification.countDocuments({ createdAt: { $gte: new Date(now.getTime() - DAY_MS) } }).exec();
}

module.exports = {
    DAILY_LIMIT,
    COOLDOWN_MINUTES,
    cooldownUntil,
    closeStaleSends,
    latestNotification,
    getAppNotification,
    bucketsFor,
    audienceCounts,
    sendAppNotification,
    listAppNotifications,
    sentInLastDay,
};

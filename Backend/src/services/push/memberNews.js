/**
 * News: every notification, kept per member so a missed push is not lost.
 * memberPush.js saves here before it sends. Runs inside the gym's tenant context.
 */
const mongoose = require("mongoose");
const MemberNews = require("../../models/MemberNews");
const MemberPortalAccount = require("../../models/MemberPortalAccount");
const MemberOrder = require("../../models/MemberOrder");
const { getTenantId } = require("../../context/tenantContext");
const logger = require("../../utils/logger");

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

/**
 * Keep one notification for each of these members who has an app login.
 * Never throws: News must not stop the push or the change behind it.
 * @returns {Promise<Map<string, string>>} member id → news id
 */
async function saveNews(memberIds, { kind, section, link = {}, en, ar }) {
    try {
        const accounts = await MemberPortalAccount.find({ member: { $in: memberIds }, disabled: { $ne: true } })
            .select("member")
            .lean()
            .exec();
        if (!accounts.length) return new Map();
        const rows = accounts.map((a) => ({
            _id: new mongoose.Types.ObjectId(),
            member: a.member,
            kind,
            section,
            link,
            en,
            ar: ar || { title: "", body: "" },
        }));
        await MemberNews.insertMany(rows);
        return new Map(rows.map((r) => [String(r.member), String(r._id)]));
    } catch (error) {
        logger.error("push", "news not saved", { kind, members: memberIds.length, error: error.message, tenantId: getTenantId() });
        return new Map();
    }
}

function newsView(row) {
    return {
        id: String(row._id),
        kind: row.kind,
        section: row.section,
        link: row.link || {},
        en: { title: row.en?.title || "", body: row.en?.body || "" },
        ar: row.ar?.title ? { title: row.ar.title, body: row.ar.body || "" } : null,
        read: Boolean(row.readAt),
        createdAt: row.createdAt,
    };
}

function unreadCount(memberId) {
    return MemberNews.countDocuments({ member: memberId, readAt: null }).exec();
}

/** Newest first; `before` is the id of the last item already loaded. */
async function listNews({ memberId, before = null, limit, unreadOnly = false }) {
    const size = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(limit, 10) || PAGE_SIZE));
    const filter = { member: memberId };
    if (before) filter._id = { $lt: before };
    if (unreadOnly) filter.readAt = null;
    const [rows, unread] = await Promise.all([
        MemberNews.find(filter).sort({ _id: -1 }).limit(size + 1).lean().exec(),
        unreadCount(memberId),
    ]);
    const items = rows.slice(0, size).map(newsView);
    return { items, unread, nextCursor: rows.length > size ? items[items.length - 1].id : null };
}

/** Returns how many are still unread. */
async function markRead({ memberId, newsId, now = new Date() }) {
    await MemberNews.updateOne({ _id: newsId, member: memberId, readAt: null }, { $set: { readAt: now } }).exec();
    return unreadCount(memberId);
}

/** `upTo`: the newest item the member saw, so one that arrives meanwhile stays unread. */
async function markAllRead({ memberId, upTo, now = new Date() }) {
    await MemberNews.updateMany({ member: memberId, readAt: null, _id: { $lte: upTo } }, { $set: { readAt: now } }).exec();
    return unreadCount(memberId);
}

/** The app's counts: unread news, and orders waiting for the member's card payment or transfer screenshot. */
async function badges({ memberId, config, now = new Date() }) {
    const [news, orders] = await Promise.all([
        unreadCount(memberId),
        config?.modules?.purchases === true
            ? MemberOrder.countDocuments({
                memberId,
                status: "pending_payment",
                paymentMode: { $in: ["instapay", "online"] },
                $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
            }).exec()
            : 0,
    ]);
    return { news, orders };
}

module.exports = { saveNews, listNews, markRead, markAllRead, badges };

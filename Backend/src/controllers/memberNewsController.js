const mongoose = require("mongoose");
const logger = require("../utils/logger");
const { listNews, markRead, markAllRead, badges } = require("../services/push/memberNews");

/** Every route works on the signed-in member's own news only. */
const handle = (what, fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (error) {
        logger.error("push", `member news ${what} failed`, { error: error.message });
        res.status(500).json({ message: "Server error" });
    }
};

/** A 24-character id string; anything else (an object from the query, a number) is refused. */
const isId = (value) => typeof value === "string" && mongoose.isObjectIdOrHexString(value);
const invalid = (res, message) => res.status(400).json({ code: "VALIDATION_ERROR", message });

/** GET /api/member-portal/news?before=&limit=&unread=true */
const getNews = handle("list", async (req, res) => {
    const { before, limit, unread } = req.query;
    if (before !== undefined && !isId(before)) return invalid(res, "Invalid page.");
    res.json(await listNews({ memberId: req.memberAuth.memberId, before, limit, unreadOnly: unread === "true" }));
});

/** POST /api/member-portal/news/:newsId/read */
const readNews = handle("read", async (req, res) => {
    if (!isId(req.params.newsId)) return invalid(res, "Invalid news item.");
    res.json({ unread: await markRead({ memberId: req.memberAuth.memberId, newsId: req.params.newsId }) });
});

/** POST /api/member-portal/news/read-all { upTo } */
const readAllNews = handle("read all", async (req, res) => {
    const upTo = req.body?.upTo;
    if (!isId(upTo)) return invalid(res, "Say which news item is the newest you saw.");
    res.json({ unread: await markAllRead({ memberId: req.memberAuth.memberId, upTo }) });
});

/** GET /api/member-portal/badges */
const getBadges = handle("badges", async (req, res) => {
    res.json(await badges({ memberId: req.memberAuth.memberId, config: req.memberAppConfig }));
});

module.exports = { getNews, readNews, readAllNews, getBadges };

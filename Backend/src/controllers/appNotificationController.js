const mongoose = require("mongoose");
const logger = require("../utils/logger");
const { writeAudit } = require("../utils/audit");
const { parsePagination, buildPagination } = require("../utils/pagination");
const { isPushConfigured } = require("../services/push/fcm");
const { DeviceError } = require("../services/push/memberPush");
const { LIMITS, AUDIENCES, OPENS } = require("../models/AppNotification");
const {
    DAILY_LIMIT,
    COOLDOWN_MINUTES,
    cooldownUntil,
    closeStaleSends,
    latestNotification,
    getAppNotification,
    audienceCounts,
    sendAppNotification,
    listAppNotifications,
    sentInLastDay,
} = require("../services/push/appNotifications");

function fail(res, error, what) {
    if (error instanceof DeviceError) {
        return res.status(error.statusCode).json({
            code: error.code,
            message: error.message,
            ...(error.retryAt ? { retryAt: error.retryAt, serverNow: new Date() } : {}),
        });
    }
    logger.error("push", `${what} failed`, { error: error.message });
    return res.status(500).json({ message: "Server error" });
}

/** GET /api/app-notifications/overview: audience counts, limits and setup state for the composer. */
const getOverview = async (req, res) => {
    try {
        await closeStaleSends();
        const [audiences, usedToday, latest] = await Promise.all([audienceCounts(), sentInLastDay(), latestNotification()]);
        res.json({
            configured: isPushConfigured(),
            audiences,
            audienceKeys: AUDIENCES,
            opens: OPENS,
            limits: { ...LIMITS, perDay: DAILY_LIMIT, usedToday, cooldownMinutes: COOLDOWN_MINUTES },
            latest,
            cooldownUntil: cooldownUntil(latest),
            serverNow: new Date(),
            appName: "Forma",
        });
    } catch (error) {
        fail(res, error, "app notification overview");
    }
};

/** GET /api/app-notifications: sent history, newest first. */
const getHistory = async (req, res) => {
    try {
        const { page, limit } = parsePagination(req.query, { defaultLimit: 20 });
        const { total, rows } = await listAppNotifications({ page, limit });
        res.json({ notifications: rows, pagination: buildPagination(page, limit, total) });
    } catch (error) {
        fail(res, error, "app notification history");
    }
};

/** GET /api/app-notifications/:id: one send and the cooldown, polled by the tracker while it sends. */
const getOne = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid notification id" });
        const notification = await getAppNotification(req.params.id);
        if (!notification) return res.status(404).json({ message: "Notification not found" });
        res.json({ notification, cooldownUntil: cooldownUntil(notification), serverNow: new Date() });
    } catch (error) {
        fail(res, error, "app notification read");
    }
};

/** POST /api/app-notifications { en: {title, body}, ar?: {title, body}, audience, opens } */
const sendNotification = async (req, res) => {
    try {
        const { en, ar, audience, opens } = req.body || {};
        const { notification } = await sendAppNotification({
            en,
            ar,
            audience,
            opens,
            user: { id: req.user.id, name: req.user.name },
        });
        await writeAudit({
            action: "member_app_push_sent",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "other",
            targetId: notification._id,
            meta: {
                title: notification.en.title,
                audience: notification.audience,
                members: notification.stats.members,
                devices: notification.stats.devices,
            },
            req,
        });
        // 202: phones are still being sent to; poll GET /:id for the numbers.
        res.status(202).json({ notification, cooldownUntil: cooldownUntil(notification), serverNow: new Date() });
    } catch (error) {
        fail(res, error, "app notification send");
    }
};

module.exports = { getOverview, getHistory, getOne, sendNotification };

const AuditLog = require("../models/AuditLog");
const WhatsAppSession = require("../models/WhatsAppSession");
const { AppError } = require("./errors");

const WHATSAPP_AUDIT_ACTIONS = Object.freeze([
    "whatsapp_template_sent",
    "whatsapp_message_sent",
    "whatsapp_qr_sent",
]);

const allowanceCache = new Map();
const dailyAllowanceCache = new Map();
const ALLOWANCE_CACHE_TTL_MS = 30000;

function positiveIntEnv(name, fallback) {
    const raw = Number(process.env[name]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

function clearAllowanceCache() {
    allowanceCache.clear();
    dailyAllowanceCache.clear();
}

function incrementCachedAllowance(tenantId, userId = null) {
    if (tenantId) {
        const entry = allowanceCache.get(String(tenantId));
        if (entry) entry.used += 1;
    }
    if (tenantId && userId) {
        const dailyEntry = dailyAllowanceCache.get(`${String(tenantId)}:${String(userId)}`);
        if (dailyEntry) dailyEntry.used += 1;
    }
}

function startOfLocalPeriod(timeZone, period = "month", now = new Date()) {
    const zone = timeZone || "Africa/Cairo";
    let parts;
    try {
        parts = new Intl.DateTimeFormat("en-US", {
            timeZone: zone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
        }).formatToParts(now);
    } catch {
        if (zone !== "Africa/Cairo") return startOfLocalPeriod("Africa/Cairo", period, now);
        return period === "day"
            ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
            : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    }
    const pick = (type) => Number(parts.find((part) => part.type === type)?.value);
    const year = pick("year");
    const month = pick("month");
    const day = period === "day" ? pick("day") : 1;
    const hour = pick("hour");
    const minute = pick("minute");
    const second = pick("second");
    const nowMs = now.getTime();
    const nowSecMs = nowMs - (nowMs % 1000);
    const zonedAsUtc = Date.UTC(year, month - 1, pick("day"), hour, minute, second);
    const offset = zonedAsUtc - nowSecMs;
    return new Date(Date.UTC(year, month - 1, day, 0, 0, 0) - offset);
}

function startOfMonth(timeZone) {
    return startOfLocalPeriod(timeZone, "month");
}

function startOfDay(timeZone) {
    return startOfLocalPeriod(timeZone, "day");
}

function getDailySessionCap(session, now = new Date()) {
    const day1Cap = positiveIntEnv("WHATSAPP_WARMUP_DAY1_CAP", 30);
    const week1Cap = positiveIntEnv("WHATSAPP_WARMUP_WEEK1_CAP", 80);
    const matureCap = positiveIntEnv("WHATSAPP_DAILY_SESSION_CAP", 200);

    const anchorRaw = session?.createdAt || session?.lastConnectedAt;
    if (!anchorRaw) {
        return { limit: day1Cap, warmupStage: "warmup_day1", ageDays: 0 };
    }
    const anchorMs = new Date(anchorRaw).getTime();
    if (!Number.isFinite(anchorMs)) {
        return { limit: day1Cap, warmupStage: "warmup_day1", ageDays: 0 };
    }
    const ageDays = Math.max(0, Math.floor((now.getTime() - anchorMs) / 86400000));
    if (ageDays < 3) {
        return { limit: day1Cap, warmupStage: "warmup_day1", ageDays };
    }
    if (ageDays < 7) {
        return { limit: week1Cap, warmupStage: "warmup_week1", ageDays };
    }
    return { limit: matureCap, warmupStage: "steady", ageDays };
}

async function getDailySessionStatus({ tenantId, userId, timeZone }) {
    if (!tenantId || !userId) return null;
    const key = `${String(tenantId)}:${String(userId)}`;
    const nowMs = Date.now();
    const since = startOfDay(timeZone);
    const cached = dailyAllowanceCache.get(key);
    if (cached && (nowMs - cached.timestamp < ALLOWANCE_CACHE_TTL_MS) && cached.since === since.getTime()) {
        return {
            dailyUsed: cached.used,
            dailyLimit: cached.limit,
            warmupStage: cached.warmupStage,
        };
    }

    const sessionOwnerId = String(userId);
    const [session, used] = await Promise.all([
        WhatsAppSession.findOne({ userId }).select("createdAt lastConnectedAt").lean(),
        // Count own sends plus messages others sent through this user's WhatsApp session.
        AuditLog.countDocuments({
            tenantId,
            action: { $in: WHATSAPP_AUDIT_ACTIONS },
            createdAt: { $gte: since },
            $or: [
                {
                    actor: sessionOwnerId,
                    $or: [
                        { "meta.sentAsUserId": { $exists: false } },
                        { "meta.sentAsUserId": null },
                        { "meta.sentAsUserId": "" },
                    ],
                },
                { "meta.sentAsUserId": sessionOwnerId },
            ],
        }),
    ]);
    const { limit, warmupStage } = getDailySessionCap(session, new Date(nowMs));
    dailyAllowanceCache.set(key, {
        used,
        limit,
        warmupStage,
        timestamp: nowMs,
        since: since.getTime(),
    });
    return { dailyUsed: used, dailyLimit: limit, warmupStage };
}

async function assertDailySessionAllowance(req, sessionUserId = null) {
    const tenantId = String(req.tenant?._id || req.user?.tenantId || "");
    const userId = String(sessionUserId || req.user?.id || "");
    if (!tenantId || !userId) return;
    const timezone = req.tenant?.settings?.locale?.timezone || "Africa/Cairo";
    const status = await getDailySessionStatus({ tenantId, userId, timeZone: timezone });
    if (!status) return;
    if (status.dailyUsed >= status.dailyLimit) {
        throw new AppError(
            "WHATSAPP_DAILY_CAP_REACHED",
            `Daily WhatsApp outbound safety limit reached (${status.dailyLimit}/day for this ${status.warmupStage === "steady" ? "number" : "new session warm-up"}). Try again tomorrow or send manually via WhatsApp link.`,
            429
        );
    }
}

function getMonthlyWhatsAppLimit(tenant, plan) {
    const isLifetime = tenant?.billing?.cycle === "lifetime";
    if (isLifetime) {
        return tenant?.billing?.lifetime?.fairUseLimits?.whatsappMessagesMonthlyLimit || 2000;
    }
    const effectivePlan = (tenant?.planId && typeof tenant.planId === "object" && tenant.planId.fairUseCaps)
        ? tenant.planId
        : plan;
    return effectivePlan?.fairUseCaps?.whatsappMessagesMonthly ?? 2000;
}

async function countMonthlyWhatsAppMessages(tenantId, timeZone) {
    const since = startOfMonth(timeZone);
    const filter = {
        action: { $in: WHATSAPP_AUDIT_ACTIONS },
        createdAt: { $gte: since },
    };
    if (tenantId) {
        filter.tenantId = tenantId;
    }
    return await AuditLog.countDocuments(filter);
}

async function assertMonthlyAllowance(req) {
    const tenant = req.tenant;
    const limit = getMonthlyWhatsAppLimit(tenant, req.plan);
    const tenantId = String(tenant?._id || req.user?.tenantId);
    const now = Date.now();
    const cached = allowanceCache.get(tenantId);
    const timezone = tenant?.settings?.locale?.timezone || "Africa/Cairo";
    const since = startOfMonth(timezone);
    let used;

    if (cached && (now - cached.timestamp < ALLOWANCE_CACHE_TTL_MS) && cached.since === since.getTime()) {
        used = cached.used;
    } else {
        used = await countMonthlyWhatsAppMessages(tenantId, timezone);
        allowanceCache.set(tenantId, { used, timestamp: now, since: since.getTime() });
    }

    if (used >= limit) {
        throw new AppError(
            "RATE_LIMITED",
            "This gym has reached its monthly WhatsApp message limit.",
            429
        );
    }
}

module.exports = {
    WHATSAPP_AUDIT_ACTIONS,
    ALLOWANCE_CACHE_TTL_MS,
    clearAllowanceCache,
    incrementCachedAllowance,
    startOfMonth,
    startOfDay,
    getDailySessionCap,
    getDailySessionStatus,
    assertDailySessionAllowance,
    getMonthlyWhatsAppLimit,
    countMonthlyWhatsAppMessages,
    assertMonthlyAllowance,
};

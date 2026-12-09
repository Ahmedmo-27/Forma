const analytics = require("../services/gymAnalyticsService");

function clampInt(value, fallback, min, max) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
}

function parseQueryDate(value, endOfDay) {
    if (!value) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
    if (match) {
        const year = Number(match[1]);
        const month = Number(match[2]) - 1;
        const day = Number(match[3]);
        return endOfDay
            ? new Date(year, month, day, 23, 59, 59, 999)
            : new Date(year, month, day, 0, 0, 0, 0);
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function funnelRange(query) {
    const now = new Date();
    let from = parseQueryDate(query.from, false) || new Date(now.getFullYear(), now.getMonth(), 1);
    let to = parseQueryDate(query.to, true) || new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    if (from > to) {
        const swap = from;
        from = new Date(to.getFullYear(), to.getMonth(), to.getDate());
        to = new Date(swap.getFullYear(), swap.getMonth(), swap.getDate(), 23, 59, 59, 999);
    }
    const includeImported = query.includeImported === "1" || query.includeImported === "true";
    return { from, to, includeImported };
}

const getChurn = async (req, res) => {
    try {
        const months = clampInt(req.query.months, 12, 1, 24);
        res.json(await analytics.getChurn({ months, locationScope: req.locationScope }));
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const getForecast = async (req, res) => {
    try {
        const currency = req.tenant?.settings?.locale?.currency || "EGP";
        res.json(await analytics.getForecast({ currency, locationScope: req.locationScope }));
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const getCohorts = async (req, res) => {
    try {
        const months = clampInt(req.query.months, 12, 1, 24);
        res.json(await analytics.getCohorts({ months, locationScope: req.locationScope }));
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const getAttendance = async (req, res) => {
    try {
        const weeks = clampInt(req.query.weeks, 8, 1, 26);
        const timeZone = req.tenant?.settings?.locale?.timezone || "Africa/Cairo";
        res.json(await analytics.getAttendance({
            weeks,
            from: parseQueryDate(req.query.from, false) || undefined,
            to: parseQueryDate(req.query.to, true) || undefined,
            type: req.query.type,
            timeZone,
            locationFilter: req.locationFilter || {},
        }));
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const getFunnel = async (req, res) => {
    try {
        const currency = req.tenant?.settings?.locale?.currency || "EGP";
        res.json(await analytics.getFunnel({
            ...funnelRange(req.query),
            currency,
            locationScope: req.locationScope,
        }));
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const getExecutive = async (req, res) => {
    try {
        const currency = req.tenant?.settings?.locale?.currency || "EGP";
        res.json(await analytics.getExecutive({
            currency,
            locationFilter: req.locationFilter || {},
            locationScope: req.locationScope,
        }));
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = {
    getChurn,
    getForecast,
    getCohorts,
    getAttendance,
    getFunnel,
    getExecutive,
};

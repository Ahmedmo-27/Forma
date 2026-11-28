const SecurityEvent = require("../models/SecurityEvent");
const { blockIp, unblockIp, getBlockedIpsList } = require("../middleware/ipBlacklist");
const { runAsPlatform } = require("../context/tenantContext");

/**
 * Super Admin: List aggregated threat journeys grouped by session / IP
 */
async function getThreatJourneys(req, res) {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
  const severity = String(req.query.severity || "all").trim();
  const category = String(req.query.category || "all").trim();
  const status = String(req.query.status || "all").trim();
  const search = String(req.query.search || "").trim();
  const range = String(req.query.range || "7d").trim();

  const matchFilter = {};

  // Time range filter
  const now = new Date();
  let startDate = new Date();
  if (range === "today" || range === "24h") {
    startDate.setHours(0, 0, 0, 0);
  } else if (range === "30d") {
    startDate.setDate(now.getDate() - 30);
  } else if (range === "90d") {
    startDate.setDate(now.getDate() - 90);
  } else {
    // Default 7d
    startDate.setDate(now.getDate() - 7);
  }
  matchFilter.createdAt = { $gte: startDate };

  if (severity !== "all") matchFilter.severity = severity;
  if (category !== "all") matchFilter.category = category;
  if (status !== "all") matchFilter.status = status;

  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    matchFilter.$or = [
      { ip: { $regex: escaped, $options: "i" } },
      { userEmail: { $regex: escaped, $options: "i" } },
      { endpoint: { $regex: escaped, $options: "i" } },
      { threatJourneyId: { $regex: escaped, $options: "i" } },
    ];
  }

  return runAsPlatform(async () => {
    const rawJourneys = await SecurityEvent.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: "$threatJourneyId",
          ip: { $last: "$ip" },
          country: { $last: "$country" },
          userId: { $last: "$userId" },
          userEmail: { $last: "$userEmail" },
          userRole: { $last: "$userRole" },
          tenantId: { $last: "$tenantId" },
          device: { $last: "$device" },
          browser: { $last: "$browser" },
          os: { $last: "$os" },
          userAgent: { $last: "$userAgent" },
          startedAt: { $min: "$createdAt" },
          lastActiveAt: { $max: "$createdAt" },
          eventCount: { $sum: 1 },
          maliciousCount: {
            $sum: { $cond: [{ $eq: ["$isMalicious", true] }, 1, 0] },
          },
          severities: { $addToSet: "$severity" },
          categories: { $addToSet: "$category" },
          primaryAction: { $last: "$action" },
          primaryTitle: { $last: "$title" },
          status: { $last: "$status" },
        },
      },
      { $sort: { lastActiveAt: -1 } },
    ]);

    const mapped = rawJourneys.map((j) => {
      let maxSeverity = "low";
      if (j.severities.includes("critical")) maxSeverity = "critical";
      else if (j.severities.includes("high")) maxSeverity = "high";
      else if (j.severities.includes("medium")) maxSeverity = "medium";

      const start = new Date(j.startedAt).getTime();
      const end = new Date(j.lastActiveAt).getTime();

      return {
        journeyId: j._id,
        ip: j.ip,
        country: j.country,
        user: j.userEmail ? { email: j.userEmail, role: j.userRole, id: j.userId } : null,
        device: j.device,
        browser: j.browser,
        os: j.os,
        userAgent: j.userAgent,
        severity: maxSeverity,
        categories: (j.categories || []).filter((c) => c !== "context_step"),
        primaryTitle: j.primaryTitle,
        maliciousCount: j.maliciousCount,
        totalEvents: j.eventCount,
        durationSeconds: Math.max(0, Math.floor((end - start) / 1000)),
        startedAt: j.startedAt,
        lastActiveAt: j.lastActiveAt,
        status: j.status,
      };
    });

    const total = mapped.length;
    const skip = (page - 1) * limit;
    const items = mapped.slice(skip, skip + limit);

    return res.json({
      items,
      pagination: {
        total,
        page,
        pages: Math.ceil(total / limit) || 1,
        limit,
      },
    });
  });
}

/**
 * Super Admin: Chronological timeline for a specific threat journey
 */
async function getThreatJourneyTimeline(req, res) {
  const { id } = req.params;
  if (!id) {
    return res.status(400).json({ error: { message: "Journey ID is required" } });
  }

  return runAsPlatform(async () => {
    const events = await SecurityEvent.find({ threatJourneyId: id })
      .sort({ createdAt: 1 })
      .lean();

    if (!events.length) {
      return res.status(404).json({ error: { message: "Threat journey not found" } });
    }

    const first = events[0];
    const last = events[events.length - 1];

    return res.json({
      journeyId: id,
      ip: last.ip,
      country: last.country,
      user: last.userEmail ? { email: last.userEmail, role: last.userRole, id: last.userId } : null,
      device: last.device,
      browser: last.browser,
      os: last.os,
      userAgent: last.userAgent,
      totalEvents: events.length,
      maliciousEvents: events.filter((e) => e.isMalicious).length,
      startedAt: first.createdAt,
      lastActiveAt: last.createdAt,
      status: last.status,
      timeline: events.map((e) => ({
        _id: e._id,
        timestamp: e.createdAt,
        category: e.category,
        severity: e.severity,
        action: e.action,
        title: e.title,
        endpoint: e.endpoint,
        method: e.method,
        statusCode: e.statusCode,
        isMalicious: e.isMalicious,
        signatureMatched: e.signatureMatched,
        payloadSnippet: e.payloadSnippet,
        querySnippet: e.querySnippet,
      })),
    });
  });
}

/**
 * Super Admin: High-level threat statistics & KPIs
 */
async function getThreatStats(req, res) {
  return runAsPlatform(async () => {
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [recentEvents, totalThreatCount, topIpsRaw, categoriesRaw] = await Promise.all([
      SecurityEvent.countDocuments({ createdAt: { $gte: oneDayAgo }, isMalicious: true }),
      SecurityEvent.countDocuments({ isMalicious: true }),
      SecurityEvent.aggregate([
        { $match: { isMalicious: true } },
        { $group: { _id: "$ip", count: { $sum: 1 }, lastSeen: { $max: "$createdAt" } } },
        { $sort: { count: -1 } },
        { $limit: 5 },
      ]),
      SecurityEvent.aggregate([
        { $match: { isMalicious: true } },
        { $group: { _id: "$category", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
    ]);

    const blockedList = getBlockedIpsList();

    res.json({
      past24HoursThreats: recentEvents,
      totalThreatCount,
      blockedIpsCount: blockedList.length,
      blockedIps: blockedList,
      topAttackingIps: topIpsRaw.map((t) => ({ ip: t._id, count: t.count, lastSeen: t.lastSeen })),
      categoryBreakdown: categoriesRaw.map((c) => ({ category: c._id, count: c.count })),
    });
  });
}

/**
 * Super Admin: Block a malicious IP
 */
async function blockThreatIp(req, res) {
  const ip = String(req.body?.ip || "").trim();
  if (!ip) {
    return res.status(400).json({ error: { message: "IP address is required" } });
  }

  blockIp(ip);

  await runAsPlatform(async () => {
    await SecurityEvent.updateMany({ ip }, { status: "blocked" });
  });

  return res.json({ success: true, message: `IP ${ip} blocked successfully` });
}

/**
 * Super Admin: Unblock an IP
 */
async function unblockThreatIp(req, res) {
  const ip = String(req.body?.ip || "").trim();
  if (!ip) {
    return res.status(400).json({ error: { message: "IP address is required" } });
  }

  unblockIp(ip);

  return res.json({ success: true, message: `IP ${ip} unblocked successfully` });
}

/**
 * Super Admin: Update status of a threat journey (investigating, resolved, false_positive)
 */
async function updateThreatStatus(req, res) {
  const { id } = req.params;
  const status = String(req.body?.status || "").trim();

  const validStatuses = ["open", "investigating", "blocked", "resolved", "false_positive"];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: { message: `Status must be one of: ${validStatuses.join(", ")}` } });
  }

  await runAsPlatform(async () => {
    await SecurityEvent.updateMany({ threatJourneyId: id }, { status });
  });

  return res.json({ success: true, message: `Threat journey ${id} updated to ${status}` });
}

module.exports = {
  getThreatJourneys,
  getThreatJourneyTimeline,
  getThreatStats,
  blockThreatIp,
  unblockThreatIp,
  updateThreatStatus,
};

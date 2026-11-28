const { getClientIp } = require("../utils/clientIp");
const { parseUserAgent } = require("../utils/userAgentParser");
const { inspectRawRequestThreats, inspectResponseThreats } = require("../utils/threatClassifier");
const SecurityEvent = require("../models/SecurityEvent");

// In-memory circular buffer of last 8 requests per IP/Session
const contextBuffer = new Map();
const BUFFER_MAX_SIZE = 8;
const BUFFER_TTL_MS = 15 * 60 * 1000;

// Sliding-window behavioral trackers
const loginFailuresByIp = new Map(); // ip -> { count, emails: Set, windowStart }
const notFoundByIp = new Map(); // ip -> { paths: Set, windowStart }
const rateLimitsByIp = new Map(); // ip -> { count, windowStart }
const forbiddenByIp = new Map(); // ip -> { count, windowStart }
const fuzzErrorsByIp = new Map(); // ip -> { count, windowStart }
const userLastIp = new Map(); // userId -> { ip, seenAt }

const FIVE_MIN_MS = 5 * 60 * 1000;
const ONE_MIN_MS = 60 * 1000;
const TWO_MIN_MS = 2 * 60 * 1000;

function pruneWindowMap(map, ttlMs, timeField = "windowStart") {
  const now = Date.now();
  for (const [key, val] of map.entries()) {
    if (now - val[timeField] > ttlMs) {
      map.delete(key);
    }
  }
}

function cleanupOldBuffers() {
  pruneWindowMap(contextBuffer, BUFFER_TTL_MS, "lastUpdated");
  pruneWindowMap(loginFailuresByIp, FIVE_MIN_MS);
  pruneWindowMap(notFoundByIp, ONE_MIN_MS);
  pruneWindowMap(rateLimitsByIp, FIVE_MIN_MS);
  pruneWindowMap(forbiddenByIp, FIVE_MIN_MS);
  pruneWindowMap(fuzzErrorsByIp, ONE_MIN_MS);
  pruneWindowMap(userLastIp, TWO_MIN_MS, "seenAt");
}

setInterval(cleanupOldBuffers, 5 * 60 * 1000).unref();

function resetSecurityMonitorState() {
  contextBuffer.clear();
  loginFailuresByIp.clear();
  notFoundByIp.clear();
  rateLimitsByIp.clear();
  forbiddenByIp.clear();
  fuzzErrorsByIp.clear();
  userLastIp.clear();
}

function pushContextStep(sessionKey, step) {
  let entry = contextBuffer.get(sessionKey);
  if (!entry) {
    entry = { steps: [], lastUpdated: Date.now() };
    contextBuffer.set(sessionKey, entry);
  }
  entry.lastUpdated = Date.now();
  entry.steps.push({ ...step, timestamp: new Date() });
  if (entry.steps.length > BUFFER_MAX_SIZE) {
    entry.steps.shift();
  }
}

function sanitizeSnippet(data, depth = 0) {
  if (!data || typeof data !== "object" || depth > 5) return data;
  const clone = Array.isArray(data) ? [] : {};
  const sensitiveKeys = ["password", "token", "authorization", "secret", "cvv", "creditcard", "apikey"];

  if (Array.isArray(data)) {
    return data.slice(0, 20).map((item) => sanitizeSnippet(item, depth + 1));
  }

  for (const k of Object.keys(data)) {
    if (sensitiveKeys.some((s) => k.toLowerCase().includes(s))) {
      clone[k] = typeof data[k] === "object" && data[k] !== null ? sanitizeSnippet(data[k], depth + 1) : "[REDACTED]";
    } else if (typeof data[k] === "object" && data[k] !== null) {
      clone[k] = sanitizeSnippet(data[k], depth + 1);
    } else {
      clone[k] = data[k];
    }
  }
  return clone;
}

function incrementCounter(map, key, windowMs) {
  const now = Date.now();
  let rec = map.get(key);
  if (!rec || now - rec.windowStart > windowMs) {
    rec = { count: 0, windowStart: now };
  }
  rec.count += 1;
  map.set(key, rec);
  return rec.count;
}

function buildBehaviorSignals({ ip, pathOnly, statusCode, errorCode, userId, attemptedEmail }) {
  const now = Date.now();
  const behavior = {};
  const urlLower = pathOnly.toLowerCase();

  // 1. Login failures & credential stuffing
  if ((statusCode === 401 || statusCode === 423) && (urlLower.includes("/login") || urlLower.includes("/auth"))) {
    let rec = loginFailuresByIp.get(ip);
    if (!rec || now - rec.windowStart > FIVE_MIN_MS) {
      rec = { count: 0, emails: new Set(), windowStart: now };
    }
    rec.count += 1;
    if (attemptedEmail) rec.emails.add(attemptedEmail);
    loginFailuresByIp.set(ip, rec);

    behavior.loginFailureCount = rec.count;
    behavior.distinctLoginEmails = rec.emails.size;
  }

  // 2. Dynamic 404 enumeration
  if (statusCode === 404) {
    let rec = notFoundByIp.get(ip);
    if (!rec || now - rec.windowStart > ONE_MIN_MS) {
      rec = { paths: new Set(), windowStart: now };
    }
    rec.paths.add(pathOnly);
    notFoundByIp.set(ip, rec);
    behavior.notFoundDistinctCount = rec.paths.size;
  }

  // 3. Rate limit abuse
  if (statusCode === 429) {
    behavior.rateLimitCount = incrementCounter(rateLimitsByIp, ip, FIVE_MIN_MS);
  }

  // 4. Repeated 403s
  if (statusCode === 403) {
    behavior.forbiddenCount = incrementCounter(forbiddenByIp, ip, FIVE_MIN_MS);
  }

  // 5. Fuzzing / CastError / Malformed JSON
  if (statusCode === 400 && (errorCode === "INVALID_JSON" || errorCode === "INVALID_ID")) {
    behavior.fuzzErrorCount = incrementCounter(fuzzErrorsByIp, ip, ONE_MIN_MS);
  }

  // 6. Session IP hopping anomaly for authenticated users
  if (userId) {
    const uid = String(userId);
    const prev = userLastIp.get(uid);
    if (prev && prev.ip !== ip && now - prev.seenAt <= TWO_MIN_MS) {
      behavior.ipHopped = true;
      behavior.previousIp = prev.ip;
      behavior.currentIp = ip;
      behavior.hopGapSeconds = Math.max(1, Math.floor((now - prev.seenAt) / 1000));
      behavior.userId = uid;
    }
    userLastIp.set(uid, { ip, seenAt: now });
  }

  return behavior;
}

function securityMonitor(req, res, next) {
  const ip = getClientIp(req);
  const userAgent = typeof req.get === "function" ? req.get("user-agent") || "" : req.headers?.["user-agent"] || "";
  const { device, browser, os } = parseUserAgent(userAgent);

  // Capture raw threats and snapshots BEFORE downstream sanitizeRequest strips `$` or mutates inputs
  const rawThreat = inspectRawRequestThreats(req);
  const rawQuerySnapshot = req.query && Object.keys(req.query).length ? sanitizeSnippet(req.query) : null;
  const rawBodySnapshot = req.body && typeof req.body === "object" && Object.keys(req.body).length ? sanitizeSnippet(req.body) : null;
  const attemptedEmail =
    req.body && typeof req.body.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 120) : null;

  // Capture response error envelope without disturbing downstream/upstream res.json wrappers
  let capturedBody = null;
  if (typeof res.json === "function") {
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      capturedBody = body;
      return originalJson(body);
    };
  }

  const rawSession =
    req.headers?.["x-session-id"] ||
    req.cookies?.forma_session ||
    (req.headers?.authorization ? req.headers.authorization.slice(-12) : null) ||
    `sess_${ip}`;

  const sessionId = String(rawSession).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || `sess_${ip}`;
  const threatJourneyId = `threat_${ip.replace(/[^a-zA-Z0-9]/g, "_")}_${new Date().toISOString().slice(0, 10)}`;

  const ambientStep = {
    method: req.method,
    endpoint: req.originalUrl || req.url,
    ip,
    device,
    browser,
    os,
    userAgent,
  };

  res.on("finish", async () => {
    const rawUrl = req.originalUrl || req.url || "";
    const pathOnly = rawUrl.split("?")[0];
    if (pathOnly.startsWith("/favicon.ico") || pathOnly.startsWith("/assets/") || pathOnly === "/health") {
      return;
    }

    const errorCode = capturedBody?.error?.code || capturedBody?.code || null;
    const errorMessage = capturedBody?.error?.message || capturedBody?.message || null;
    const activeUserId = req.user?.id || req.platformUser?.id || null;

    const behavior = buildBehaviorSignals({
      ip,
      pathOnly,
      statusCode: res.statusCode,
      errorCode,
      userId: activeUserId,
      attemptedEmail,
    });

    const threat =
      rawThreat ||
      inspectResponseThreats(req, res, {
        errorCode,
        errorMessage,
        behavior,
      });

    const sessionKey = `${ip}_${sessionId}`;

    if (!threat) {
      pushContextStep(sessionKey, { ...ambientStep, statusCode: res.statusCode });
      return;
    }

    try {
      const priorEntry = contextBuffer.get(sessionKey);
      const priorSteps = priorEntry?.steps || [];
      contextBuffer.delete(sessionKey);

      const eventsToInsert = priorSteps.map((step) => ({
        threatJourneyId,
        sessionId,
        ip: step.ip,
        country: req.headers?.["cf-ipcountry"] || "UNKNOWN",
        endpoint: step.endpoint,
        method: step.method,
        statusCode: step.statusCode,
        device: step.device,
        browser: step.browser,
        os: step.os,
        userAgent: step.userAgent,
        category: "context_step",
        severity: "info",
        action: "ambient_navigation",
        title: `Pre-attack navigation: ${step.method} ${step.endpoint}`,
        isMalicious: false,
        status: "open",
        createdAt: step.timestamp,
      }));

      eventsToInsert.push({
        threatJourneyId,
        sessionId,
        ip,
        country: req.headers?.["cf-ipcountry"] || "UNKNOWN",
        userId: activeUserId,
        userEmail: req.user?.email || req.platformUser?.email || attemptedEmail || null,
        userRole: req.user?.role || req.platformUser?.role || null,
        tenantId: req.user?.tenantId || req.tenant?._id || null,
        category: threat.category,
        severity: threat.severity,
        action: threat.action,
        title: threat.title,
        endpoint: rawUrl,
        method: req.method,
        statusCode: res.statusCode,
        device,
        browser,
        os,
        userAgent,
        signatureMatched: threat.signatureMatched,
        payloadSnippet: rawBodySnapshot,
        querySnippet: rawQuerySnapshot,
        isMalicious: true,
        status: "open",
        createdAt: new Date(),
      });

      await SecurityEvent.insertMany(eventsToInsert);
    } catch {
      // Non-blocking telemetry error
    }
  });

  next();
}

module.exports = securityMonitor;
module.exports.resetSecurityMonitorState = resetSecurityMonitorState;

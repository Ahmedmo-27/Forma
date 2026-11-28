const { isAttackToolUserAgent } = require("./userAgentParser");

/**
 * Threat Classifier & Heuristic Signature Engine
 * Scans raw pre-sanitization HTTP inputs, headers, response codes, and behavioral anomalies.
 */

const RECON_PATHS = [
  "/.env",
  "/.git",
  "/.htaccess",
  "/.htpasswd",
  "/wp-admin",
  "/wp-login",
  "/wp-content",
  "/phpmyadmin",
  "/pma",
  "/adminer",
  "/actuator",
  "/swagger",
  "/api-docs",
  "/graphql",
  "/.aws",
  "/config.json",
  "/.dockerenv",
  "/docker-compose",
  "/backup",
  "/dump.sql",
  "/db.sql",
  "/cgi-bin",
  "/vendor/phpunit",
  "/eval-stdin.php",
  "/boaform",
  "/shell",
  "/xmlrpc.php",
];

const NOSQL_OPERATORS = new Set([
  "$where",
  "$ne",
  "$gt",
  "$gte",
  "$lt",
  "$lte",
  "$in",
  "$nin",
  "$regex",
  "$exists",
  "$or",
  "$and",
  "$nor",
  "$expr",
  "$function",
  "$accumulator",
  "$jsonschema",
]);

const PROTOTYPE_POLLUTION_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const SQLI_REGEX =
  /(\b(union\s+(all\s+)?select|select\s+.+\s+from|insert\s+into|delete\s+from|drop\s+(table|database)|update\s+.+\s+set|waitfor\s+delay|pg_sleep\s*\(|benchmark\s*\()\b|'\s*(or|and)\s*'?\d+'?\s*=\s*'?\d+|;\s*--)/i;
const XSS_REGEX =
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>|javascript:|onerror\s*=|onload\s*=|onfocus\s*=|<iframe\b|<svg\b[^>]*on\w+\s*=|document\.cookie/i;
const PATH_TRAVERSAL_REGEX = /(\.\.[\/\\]|\/etc\/passwd|\/etc\/shadow|\/proc\/self\/environ|c:\\windows|win\.ini|\.\.%2f|\.\.%5c)/i;
const CMD_SSTI_JNDI_REGEX = /(\$\{jndi:|;\s*(cat|ls|whoami|id|uname|wget|curl|nc|bash|sh)\b|\|\s*(whoami|id|cat|bash|sh)\b|\$\((whoami|id|cat|ls)[^)]*\)|\{\{\s*7\s*\*\s*7\s*\}\}|\$\{\s*7\s*\*\s*7\s*\})/i;
const SSRF_REGEX = /(169\.254\.169\.254|metadata\.google\.internal|file:\/\/|gopher:\/\/|dict:\/\/)/i;
const RAW_NOSQL_URL_REGEX = /(%24|\$)(where|ne|gt|gte|lt|lte|regex|expr|function|exists|in|nin)\b/i;

const BENIGN_BILLING_CODES = new Set([
  "TENANT_SUSPENDED",
  "TRIAL_EXPIRED",
  "SUBSCRIPTION_PAST_DUE",
  "PLAN_LIMIT_REACHED",
  "ROLE_NOT_IN_PLAN",
  "FEATURE_NOT_IN_PLAN",
]);

/**
 * Recursively scans an object for NoSQL injection keys ($ne, $where, etc.),
 * prototype pollution keys (__proto__), and string injection patterns.
 */
function scanObjectTree(obj, { skipPasswordField = false, depth = 0 } = {}) {
  if (!obj || typeof obj !== "object" || depth > 8) return null;

  if (Array.isArray(obj)) {
    for (const item of obj) {
      const hit = scanObjectTree(item, { skipPasswordField, depth: depth + 1 });
      if (hit) return hit;
    }
    return null;
  }

  for (const key of Object.keys(obj)) {
    const keyLower = key.toLowerCase();

    if (PROTOTYPE_POLLUTION_KEYS.has(keyLower)) {
      return {
        category: "injection_probe",
        severity: "critical",
        action: "prototype_pollution_detected",
        title: `Prototype pollution key detected: ${key}`,
        signatureMatched: key,
      };
    }

    if (NOSQL_OPERATORS.has(keyLower)) {
      return {
        category: "injection_probe",
        severity: "high",
        action: "nosql_injection_detected",
        title: `NoSQL injection operator detected: ${key}`,
        signatureMatched: `${key}: ${JSON.stringify(obj[key]).slice(0, 120)}`,
      };
    }

    const val = obj[key];
    // Never treat plain-string password values as SQLi/XSS so complex legitimate passwords don't false-positive,
    // BUT if password is an object (e.g. { $ne: "" }), it was already caught above!
    if (skipPasswordField && keyLower.includes("password") && typeof val === "string") {
      continue;
    }

    if (typeof val === "string") {
      const stringHit = scanStringValue(val, key);
      if (stringHit) return stringHit;
    } else if (val && typeof val === "object") {
      const nestedHit = scanObjectTree(val, { skipPasswordField, depth: depth + 1 });
      if (nestedHit) return nestedHit;
    }
  }

  return null;
}

function scanStringValue(val, sourceLabel = "input") {
  if (!val || typeof val !== "string") return null;

  if (CMD_SSTI_JNDI_REGEX.test(val)) {
    return {
      category: "injection_probe",
      severity: "critical",
      action: "cmd_ssti_jndi_detected",
      title: `Command/Template/JNDI injection probe detected in ${sourceLabel}`,
      signatureMatched: val.slice(0, 200),
    };
  }
  if (SQLI_REGEX.test(val)) {
    return {
      category: "injection_probe",
      severity: "high",
      action: "sqli_detected",
      title: `SQL injection signature detected in ${sourceLabel}`,
      signatureMatched: val.slice(0, 200),
    };
  }
  if (XSS_REGEX.test(val)) {
    return {
      category: "injection_probe",
      severity: "medium",
      action: "xss_detected",
      title: `Cross-Site Scripting (XSS) probe detected in ${sourceLabel}`,
      signatureMatched: val.slice(0, 200),
    };
  }
  if (PATH_TRAVERSAL_REGEX.test(val)) {
    return {
      category: "suspicious_payload",
      severity: "high",
      action: "path_traversal_detected",
      title: `Path traversal / LFI probe detected in ${sourceLabel}`,
      signatureMatched: val.slice(0, 200),
    };
  }
  if (SSRF_REGEX.test(val)) {
    return {
      category: "suspicious_payload",
      severity: "high",
      action: "ssrf_probe_detected",
      title: `SSRF internal metadata/scheme probe detected in ${sourceLabel}`,
      signatureMatched: val.slice(0, 200),
    };
  }

  return null;
}

/**
 * Inspects raw pre-sanitization inputs, headers, URL, and User-Agent.
 */
function inspectRawRequestThreats(req) {
  if (!req) return null;

  const rawUrl = req.originalUrl || req.url || "";
  const urlLower = rawUrl.toLowerCase();
  const pathOnly = urlLower.split("?")[0];
  const userAgent = typeof req.get === "function" ? req.get("user-agent") || "" : req.headers?.["user-agent"] || "";

  // 1. Offensive security scanner tools in User-Agent
  if (isAttackToolUserAgent(userAgent)) {
    return {
      category: "reconnaissance_scan",
      severity: "high",
      action: "attack_tool_user_agent",
      title: `Automated security scanner detected: ${userAgent.slice(0, 80)}`,
      signatureMatched: userAgent.slice(0, 150),
    };
  }

  // 2. Reconnaissance probing against sensitive/honeypot paths
  if (RECON_PATHS.some((p) => pathOnly.includes(p))) {
    return {
      category: "reconnaissance_scan",
      severity: "medium",
      action: "honeypot_path_scan",
      title: `Scanner/Probe path detected: ${pathOnly}`,
      signatureMatched: pathOnly,
    };
  }

  // 3. Path traversal or encoded NoSQL operators in raw URL
  if (PATH_TRAVERSAL_REGEX.test(rawUrl)) {
    return {
      category: "suspicious_payload",
      severity: "high",
      action: "path_traversal_detected",
      title: "Path traversal attempt in URL path",
      signatureMatched: rawUrl.slice(0, 200),
    };
  }

  if (RAW_NOSQL_URL_REGEX.test(rawUrl)) {
    return {
      category: "injection_probe",
      severity: "high",
      action: "nosql_query_detected",
      title: "NoSQL injection operator detected in URL query",
      signatureMatched: rawUrl.slice(0, 200),
    };
  }

  // 4. Deep inspect query params (pre-sanitization)
  if (req.query && typeof req.query === "object" && Object.keys(req.query).length > 0) {
    const queryHit = scanObjectTree(req.query, { skipPasswordField: false });
    if (queryHit) {
      if (queryHit.action === "sqli_detected") queryHit.action = "sqli_query_detected";
      if (queryHit.action === "xss_detected") queryHit.action = "xss_query_detected";
      return queryHit;
    }
  }

  // 5. Deep inspect request body (pre-sanitization; protects password strings while catching $ne objects)
  const isAuthBody = urlLower.includes("/auth") || urlLower.includes("/login");
  if (req.body && typeof req.body === "object" && Object.keys(req.body).length > 0) {
    const bodyHit = scanObjectTree(req.body, { skipPasswordField: isAuthBody });
    if (bodyHit) {
      if (bodyHit.action === "sqli_detected") bodyHit.action = "sqli_payload_detected";
      if (bodyHit.action === "xss_detected") bodyHit.action = "xss_payload_detected";
      return bodyHit;
    }
  }

  // 6. Inspect Headers for Log4Shell / XSS / SQLi probes
  const headersToInspect = {
    "user-agent": userAgent,
    referer: req.headers?.referer || "",
    "x-forwarded-host": req.headers?.["x-forwarded-host"] || "",
  };
  for (const [hName, hVal] of Object.entries(headersToInspect)) {
    if (typeof hVal === "string" && hVal) {
      const headerHit = scanStringValue(hVal, `header:${hName}`);
      if (headerHit) return headerHit;
    }
  }

  return null;
}

/**
 * Inspects finished response status, error envelope codes, and sliding-window behavioral anomalies.
 */
function inspectResponseThreats(req, res, context = {}) {
  if (!req || !res || !res.statusCode) return null;

  const rawUrl = req.originalUrl || req.url || "";
  const urlLower = rawUrl.toLowerCase();
  const pathOnly = urlLower.split("?")[0];
  const status = res.statusCode;
  const errorCode = String(context.errorCode || "");
  const errorMessage = String(context.errorMessage || "");
  const behavior = context.behavior || {};

  // 0. Session Hijack / IP Hopping Anomaly (even on 200 OK)
  if (behavior.ipHopped) {
    return {
      category: "auth_anomaly",
      severity: "high",
      action: "session_ip_hopping",
      title: `Session IP jump detected (${behavior.previousIp} -> ${behavior.currentIp})`,
      signatureMatched: `User ${behavior.userId} jumped IPs within ${behavior.hopGapSeconds}s`,
    };
  }

  // 1. CSRF Origin Rejection (403)
  if (status === 403 && errorCode === "CSRF_ORIGIN_DENIED") {
    return {
      category: "csrf_violation",
      severity: "high",
      action: "csrf_origin_denied",
      title: "Cross-Site Request Forgery (CSRF) origin mismatch blocked",
      signatureMatched: `Origin: ${req.headers?.origin || req.headers?.referer || "missing"}`,
    };
  }

  // 2. Platform IP Allowlist Rejection (403)
  if (status === 403 && errorCode === "AUTH_IP_NOT_ALLOWED") {
    return {
      category: "privilege_escalation",
      severity: "critical",
      action: "platform_ip_allowlist_violation",
      title: "Unauthorized IP attempted to access Platform Super Admin",
      signatureMatched: `403 AUTH_IP_NOT_ALLOWED on ${req.method} ${pathOnly}`,
    };
  }

  // 3. Privilege Escalation & IDOR (403) — ignoring benign SaaS billing/plan gates
  if (status === 403 && !BENIGN_BILLING_CODES.has(errorCode)) {
    if (urlLower.startsWith("/api/platform") && !urlLower.includes("/auth/login")) {
      return {
        category: "privilege_escalation",
        severity: "critical",
        action: "forbidden_platform_access",
        title: "Unauthorized privilege escalation attempt against Platform Super Admin",
        signatureMatched: `403 Forbidden on ${req.method} ${pathOnly}`,
      };
    }

    const msgLower = errorMessage.toLowerCase();
    if (
      errorCode === "TENANT_MISMATCH" ||
      errorCode === "CROSS_TENANT_ACCESS" ||
      msgLower.includes("another tenant") ||
      msgLower.includes("different tenant")
    ) {
      return {
        category: "idor_attempt",
        severity: "high",
        action: "cross_tenant_idor_attempt",
        title: `Cross-tenant IDOR access blocked on ${pathOnly}`,
        signatureMatched: errorCode || errorMessage.slice(0, 120),
      };
    }

    return {
      category: "privilege_escalation",
      severity: behavior.forbiddenCount >= 2 ? "high" : "medium",
      action: "forbidden_resource_access",
      title: `Unauthorized access attempt blocked on ${req.method} ${pathOnly}`,
      signatureMatched: errorCode || errorMessage.slice(0, 120) || `403 on ${pathOnly}`,
    };
  }

  // 4. Rate Limit Breaches (429)
  if (status === 429) {
    const isSustained = (behavior.rateLimitCount || 0) >= 3;
    return {
      category: "rate_limit_spike",
      severity: isSustained ? "high" : "medium",
      action: isSustained ? "sustained_rate_limit_abuse" : "rate_limit_exceeded",
      title: isSustained
        ? "Sustained rate limit abuse / scraping flood detected"
        : "Abusive request rate limit threshold tripped",
      signatureMatched: `429 Rate Limit on ${req.method} ${pathOnly}`,
    };
  }

  // 5. Malicious File Upload Rejections
  if (
    (status === 400 || status === 413 || status === 415) &&
    (errorCode === "UPLOAD_INVALID_TYPE" ||
      errorMessage.toLowerCase().includes("invalid filename") ||
      errorMessage.toLowerCase().includes("magic") ||
      errorMessage.toLowerCase().includes("svg"))
  ) {
    return {
      category: "suspicious_payload",
      severity: "high",
      action: "malicious_upload_blocked",
      title: `Suspicious file upload rejected on ${pathOnly}`,
      signatureMatched: errorMessage.slice(0, 150) || errorCode,
    };
  }

  // 6. Auth Failures, Brute Force, Credential Stuffing & JWT Tampering (401 / 423)
  if (status === 401 || status === 423) {
    const msgLower = errorMessage.toLowerCase();

    if (urlLower.includes("/login") || urlLower.includes("/auth")) {
      const distinctEmails = behavior.distinctLoginEmails || 1;
      const failCount = behavior.loginFailureCount || 1;

      if (distinctEmails >= 3) {
        return {
          category: "brute_force",
          severity: "critical",
          action: "credential_stuffing_detected",
          title: `Credential stuffing detected (${distinctEmails} distinct accounts probed)`,
          signatureMatched: `${failCount} failures across ${distinctEmails} emails on ${pathOnly}`,
        };
      }
      if (status === 423 || errorCode === "ACCOUNT_LOCKED" || failCount >= 5) {
        return {
          category: "brute_force",
          severity: "high",
          action: "brute_force_surge",
          title: `Brute force attack surge (${failCount} failed logins)`,
          signatureMatched: `${status} on ${req.method} ${pathOnly}`,
        };
      }
      if (failCount >= 3) {
        return {
          category: "brute_force",
          severity: "medium",
          action: "brute_force_warning",
          title: `Repeated authentication failures (${failCount} attempts)`,
          signatureMatched: `${status} on ${req.method} ${pathOnly}`,
        };
      }

      return {
        category: "brute_force",
        severity: "low",
        action: "login_failure",
        title: `Failed authentication attempt on ${pathOnly}`,
        signatureMatched: `401 Unauthorized on ${req.method} ${pathOnly}`,
      };
    }

    // Revoked or forged JWT replay outside login endpoints
    if (
      errorCode === "AUTH_TOKEN_INVALID" ||
      msgLower.includes("revoked") ||
      msgLower.includes("corrupted") ||
      msgLower.includes("invalid or expired platform")
    ) {
      return {
        category: "auth_anomaly",
        severity: msgLower.includes("revoked") || errorCode === "AUTH_TOKEN_INVALID" ? "high" : "medium",
        action: msgLower.includes("revoked") ? "revoked_token_replay" : "invalid_token_probe",
        title: `Authentication token anomaly on ${pathOnly}`,
        signatureMatched: errorMessage.slice(0, 120) || errorCode,
      };
    }
  }

  // 7. Dynamic 404 Directory/Endpoint Enumeration Flood
  if (status === 404 && (behavior.notFoundDistinctCount || 0) >= 5) {
    return {
      category: "reconnaissance_scan",
      severity: "high",
      action: "endpoint_enumeration_flood",
      title: `Endpoint enumeration scan (${behavior.notFoundDistinctCount} distinct 404 probes in 60s)`,
      signatureMatched: `404 flood including ${pathOnly}`,
    };
  }

  // 8. API Fuzzing / Malformed JSON or CastError Flood
  if (
    status === 400 &&
    (errorCode === "INVALID_JSON" || errorCode === "INVALID_ID") &&
    (behavior.fuzzErrorCount || 0) >= 4
  ) {
    return {
      category: "suspicious_payload",
      severity: "medium",
      action: "api_fuzzing_detected",
      title: `Repeated malformed payload / ID fuzzing (${behavior.fuzzErrorCount} errors in 60s)`,
      signatureMatched: `${errorCode} on ${pathOnly}`,
    };
  }

  return null;
}

/**
 * Combined convenience wrapper (maintains backwards compatibility).
 */
function inspectRequestThreats(req, res, context = {}) {
  return inspectRawRequestThreats(req) || inspectResponseThreats(req, res, context);
}

module.exports = {
  inspectRequestThreats,
  inspectRawRequestThreats,
  inspectResponseThreats,
  scanObjectTree,
  SQLI_REGEX,
  XSS_REGEX,
  PATH_TRAVERSAL_REGEX,
  CMD_SSTI_JNDI_REGEX,
  SSRF_REGEX,
  NOSQL_OPERATORS,
  RECON_PATHS,
};

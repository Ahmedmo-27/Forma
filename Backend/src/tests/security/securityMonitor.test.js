import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventEmitter } from "events";
const securityMonitor = require("../../middleware/securityMonitor");
const { resetSecurityMonitorState } = securityMonitor;
const sanitizeRequest = require("../../middleware/sanitize");
const SecurityEvent = require("../../models/SecurityEvent");

function createMockRes(statusCode = 200) {
  const res = new EventEmitter();
  res.statusCode = statusCode;
  res.json = vi.fn((body) => body);
  return res;
}

async function simulateRequest({
  method = "GET",
  originalUrl = "/api/members",
  ip = "203.0.113.55",
  headers = {},
  query = {},
  body = {},
  statusCode = 200,
  responseBody = null,
  user = null,
  runSanitize = false,
}) {
  const req = {
    method,
    originalUrl,
    url: originalUrl,
    headers: { "x-forwarded-for": ip, "user-agent": "Mozilla/5.0", ...headers },
    query: { ...query },
    params: {},
    body: { ...body },
    user,
    get(name) {
      return this.headers[name.toLowerCase()];
    },
  };
  const res = createMockRes(statusCode);

  await new Promise((resolve) => {
    securityMonitor(req, res, () => {
      if (runSanitize) {
        sanitizeRequest(req, res, resolve);
      } else {
        resolve();
      }
    });
  });

  if (responseBody) {
    res.json(responseBody);
  }
  res.emit("finish");
  await new Promise((r) => setTimeout(r, 5));
  return { req, res };
}

describe("securityMonitor Middleware Behavioral & Forensic Engine", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetSecurityMonitorState();
  });

  it("buffers benign requests and flushes them as context steps when an attack occurs", async () => {
    const insertSpy = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([]);

    // 1. Benign request (should buffer, not write)
    await simulateRequest({
      originalUrl: "/api/members",
      ip: "198.51.100.77",
      statusCode: 200,
    });
    expect(insertSpy).not.toHaveBeenCalled();

    // 2. Attack request from same IP/session
    await simulateRequest({
      originalUrl: "/api/platform/users",
      ip: "198.51.100.77",
      statusCode: 403,
      responseBody: { error: { code: "AUTH_FORBIDDEN", message: "Forbidden" } },
    });

    expect(insertSpy).toHaveBeenCalledTimes(1);
    const inserted = insertSpy.mock.calls[0][0];
    expect(inserted).toHaveLength(2);
    expect(inserted[0].category).toBe("context_step");
    expect(inserted[0].isMalicious).toBe(false);
    expect(inserted[0].endpoint).toBe("/api/members");

    expect(inserted[1].category).toBe("privilege_escalation");
    expect(inserted[1].severity).toBe("critical");
    expect(inserted[1].isMalicious).toBe(true);
    expect(inserted[1].ip).toBe("198.51.100.77");
  });

  it("catches NoSQL injection BEFORE sanitizeRequest strips $ operators", async () => {
    const insertSpy = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([]);

    await simulateRequest({
      method: "POST",
      originalUrl: "/api/users/login",
      ip: "203.0.113.88",
      body: { email: "admin@gym.com", password: { $ne: "" } },
      statusCode: 400,
      runSanitize: true,
    });

    expect(insertSpy).toHaveBeenCalledTimes(1);
    const evt = insertSpy.mock.calls[0][0][0];
    expect(evt.category).toBe("injection_probe");
    expect(evt.action).toBe("nosql_injection_detected");
    expect(evt.ip).toBe("203.0.113.88");
  });

  it("escalates brute force and detects credential stuffing across distinct emails", async () => {
    const insertSpy = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([]);

    await simulateRequest({
      method: "POST",
      originalUrl: "/api/users/login",
      ip: "192.0.2.44",
      body: { email: "alice@gym.com", password: "wrong" },
      statusCode: 401,
    });
    expect(insertSpy.mock.calls[0][0][0].severity).toBe("low");

    await simulateRequest({
      method: "POST",
      originalUrl: "/api/users/login",
      ip: "192.0.2.44",
      body: { email: "bob@gym.com", password: "wrong" },
      statusCode: 401,
    });

    await simulateRequest({
      method: "POST",
      originalUrl: "/api/users/login",
      ip: "192.0.2.44",
      body: { email: "charlie@gym.com", password: "wrong" },
      statusCode: 401,
    });

    const thirdEvt = insertSpy.mock.calls[2][0][0];
    expect(thirdEvt.severity).toBe("critical");
    expect(thirdEvt.action).toBe("credential_stuffing_detected");
    expect(thirdEvt.userEmail).toBe("charlie@gym.com");
  });

  it("detects dynamic 404 endpoint enumeration floods", async () => {
    const insertSpy = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([]);

    for (let i = 1; i <= 4; i++) {
      await simulateRequest({
        originalUrl: `/api/nonexistent-${i}`,
        ip: "198.51.100.99",
        statusCode: 404,
      });
    }
    expect(insertSpy).not.toHaveBeenCalled();

    // 5th distinct 404 trips enumeration detector
    await simulateRequest({
      originalUrl: "/api/nonexistent-5",
      ip: "198.51.100.99",
      statusCode: 404,
    });

    expect(insertSpy).toHaveBeenCalledTimes(1);
    const inserted = insertSpy.mock.calls[0][0];
    expect(inserted).toHaveLength(5);
    expect(inserted[0].category).toBe("context_step");
    const evt = inserted[inserted.length - 1];
    expect(evt.category).toBe("reconnaissance_scan");
    expect(evt.action).toBe("endpoint_enumeration_flood");
    expect(evt.severity).toBe("high");
  });

  it("detects session IP hopping anomalies for authenticated users", async () => {
    const insertSpy = vi.spyOn(SecurityEvent, "insertMany").mockResolvedValue([]);
    const user = { id: "user_123", email: "coach@gym.com", role: "Coach" };

    await simulateRequest({
      originalUrl: "/api/members",
      ip: "41.42.43.44",
      statusCode: 200,
      user,
    });
    expect(insertSpy).not.toHaveBeenCalled();

    await simulateRequest({
      originalUrl: "/api/members",
      ip: "185.10.20.30",
      statusCode: 200,
      user,
    });

    expect(insertSpy).toHaveBeenCalledTimes(1);
    const evt = insertSpy.mock.calls[0][0][0];
    expect(evt.category).toBe("auth_anomaly");
    expect(evt.action).toBe("session_ip_hopping");
    expect(evt.severity).toBe("high");
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
const SecurityEvent = require("../models/SecurityEvent");
const {
  getThreatJourneys,
  getThreatJourneyTimeline,
  getThreatStats,
  blockThreatIp,
  updateThreatStatus,
} = require("../controllers/platformSecurityController");
const { isIpBlocked, unblockIp } = require("../middleware/ipBlacklist");

describe("Platform Security Controller & Forensics API", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("getThreatJourneys", () => {
    it("aggregates and paginates threat journeys", async () => {
      const mockAggResult = [
        {
          _id: "threat_203_0_113_50_2026_11_27",
          ip: "203.0.113.50",
          country: "US",
          userId: null,
          userEmail: "attacker@probe.com",
          userRole: null,
          device: "bot",
          browser: "Sqlmap",
          os: "Linux",
          userAgent: "sqlmap/1.6",
          startedAt: new Date(Date.now() - 60000),
          lastActiveAt: new Date(),
          eventCount: 4,
          maliciousCount: 3,
          severities: ["high", "critical"],
          categories: ["injection_probe", "reconnaissance_scan"],
          primaryAction: "sqli_query_detected",
          primaryTitle: "SQL injection signature detected",
          status: "open",
        },
      ];

      vi.spyOn(SecurityEvent, "aggregate").mockResolvedValue(mockAggResult);

      const req = {
        query: { page: "1", limit: "10", severity: "all" },
      };
      const res = {
        json: vi.fn(),
      };

      await getThreatJourneys(req, res);

      expect(res.json).toHaveBeenCalledTimes(1);
      const responseData = res.json.mock.calls[0][0];
      expect(responseData.items).toHaveLength(1);
      expect(responseData.items[0].ip).toBe("203.0.113.50");
      expect(responseData.items[0].severity).toBe("critical");
      expect(responseData.items[0].maliciousCount).toBe(3);
      expect(responseData.pagination.total).toBe(1);
    });
  });

  describe("getThreatJourneyTimeline", () => {
    it("returns chronological steps for a journey", async () => {
      const mockEvents = [
        {
          _id: "evt_1",
          threatJourneyId: "threat_1",
          ip: "198.51.100.10",
          country: "EG",
          endpoint: "/api/members",
          method: "GET",
          statusCode: 200,
          category: "context_step",
          severity: "info",
          action: "ambient_navigation",
          title: "Pre-attack navigation",
          isMalicious: false,
          createdAt: new Date(Date.now() - 30000),
        },
        {
          _id: "evt_2",
          threatJourneyId: "threat_1",
          ip: "198.51.100.10",
          country: "EG",
          endpoint: "/api/platform/users",
          method: "GET",
          statusCode: 403,
          category: "privilege_escalation",
          severity: "critical",
          action: "forbidden_platform_access",
          title: "Unauthorized platform access",
          isMalicious: true,
          createdAt: new Date(),
        },
      ];

      const queryMock = {
        sort: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue(mockEvents),
      };
      vi.spyOn(SecurityEvent, "find").mockReturnValue(queryMock);

      const req = { params: { id: "threat_1" } };
      const res = { json: vi.fn() };

      await getThreatJourneyTimeline(req, res);

      expect(res.json).toHaveBeenCalledTimes(1);
      const data = res.json.mock.calls[0][0];
      expect(data.journeyId).toBe("threat_1");
      expect(data.ip).toBe("198.51.100.10");
      expect(data.timeline).toHaveLength(2);
      expect(data.timeline[0].isMalicious).toBe(false);
      expect(data.timeline[1].isMalicious).toBe(true);
      expect(data.timeline[1].severity).toBe("critical");
    });

    it("returns 404 when journey does not exist", async () => {
      const queryMock = {
        sort: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([]),
      };
      vi.spyOn(SecurityEvent, "find").mockReturnValue(queryMock);

      const req = { params: { id: "non_existent" } };
      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn(),
      };

      await getThreatJourneyTimeline(req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe("blockThreatIp & unblockThreatIp", () => {
    it("adds IP to blacklist and marks events as blocked", async () => {
      vi.spyOn(SecurityEvent, "updateMany").mockResolvedValue({ modifiedCount: 3 });

      const testIp = "192.0.2.100";
      const req = { body: { ip: testIp } };
      const res = { json: vi.fn() };

      await blockThreatIp(req, res);

      expect(isIpBlocked(testIp)).toBe(true);
      expect(SecurityEvent.updateMany).toHaveBeenCalledWith({ ip: testIp }, { status: "blocked" });
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));

      // Clean up
      unblockIp(testIp);
      expect(isIpBlocked(testIp)).toBe(false);
    });
  });

  describe("updateThreatStatus", () => {
    it("updates status of events in a journey", async () => {
      vi.spyOn(SecurityEvent, "updateMany").mockResolvedValue({ modifiedCount: 2 });

      const req = { params: { id: "threat_1" }, body: { status: "investigating" } };
      const res = { json: vi.fn() };

      await updateThreatStatus(req, res);

      expect(SecurityEvent.updateMany).toHaveBeenCalledWith(
        { threatJourneyId: "threat_1" },
        { status: "investigating" }
      );
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  describe("getThreatStats", () => {
    it("returns overview KPI counts and top IPs", async () => {
      vi.spyOn(SecurityEvent, "countDocuments")
        .mockResolvedValueOnce(5) // past 24h
        .mockResolvedValueOnce(18); // total
      vi.spyOn(SecurityEvent, "aggregate")
        .mockResolvedValueOnce([{ _id: "203.0.113.1", count: 7, lastSeen: new Date() }]) // top IPs
        .mockResolvedValueOnce([{ _id: "injection_probe", count: 12 }]); // categories

      const req = {};
      const res = { json: vi.fn() };

      await getThreatStats(req, res);

      expect(res.json).toHaveBeenCalledTimes(1);
      const data = res.json.mock.calls[0][0];
      expect(data.past24HoursThreats).toBe(5);
      expect(data.totalThreatCount).toBe(18);
      expect(data.topAttackingIps).toHaveLength(1);
    });
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import AuditLog from "../models/AuditLog";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const { runWithTenant, runAsPlatform } = require("../context/tenantContext");
import WhatsAppSession from "../models/WhatsAppSession";
import {
    WHATSAPP_AUDIT_ACTIONS,
    startOfMonth,
    getDailySessionCap,
    assertDailySessionAllowance,
    getMonthlyWhatsAppLimit,
    countMonthlyWhatsAppMessages,
    assertMonthlyAllowance,
    incrementCachedAllowance,
    clearAllowanceCache,
} from "./whatsappTracking";

describe("WhatsApp Tracking & Monthly Logging Suite", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        clearAllowanceCache();
    });

    describe("WHATSAPP_AUDIT_ACTIONS & AuditLog enum", () => {
        it("defines the complete set of tracked WhatsApp actions", () => {
            expect(WHATSAPP_AUDIT_ACTIONS).toEqual([
                "whatsapp_template_sent",
                "whatsapp_message_sent",
                "whatsapp_qr_sent",
            ]);
            expect(Object.isFrozen(WHATSAPP_AUDIT_ACTIONS)).toBe(true);
        });

        it("ensures AuditLog action schema accepts all WhatsApp actions including QR check-in", () => {
            const enumValues = AuditLog.schema.path("action").enumValues;
            for (const action of WHATSAPP_AUDIT_ACTIONS) {
                expect(enumValues).toContain(action);
            }
        });
    });

    describe("startOfMonth timezone calculation", () => {
        it("calculates start of month for Africa/Cairo timezone without throwing", () => {
            const cairoMonthStart = startOfMonth("Africa/Cairo");
            expect(cairoMonthStart).toBeInstanceOf(Date);
            expect(cairoMonthStart.getTime()).toBeLessThanOrEqual(Date.now());
        });

        it("falls back gracefully when timezone is null or invalid", () => {
            const fallbackStart = startOfMonth(null);
            expect(fallbackStart).toBeInstanceOf(Date);
            expect(fallbackStart.getTime()).toBeLessThanOrEqual(Date.now());

            const invalidStart = startOfMonth("Invalid/Timezone_Name");
            expect(invalidStart).toBeInstanceOf(Date);
            expect(invalidStart.getTime()).toBeLessThanOrEqual(Date.now());
        });
    });

    describe("getMonthlyWhatsAppLimit", () => {
        it("resolves lifetime fair use limits when billing cycle is lifetime", () => {
            const lifetimeTenant = {
                billing: {
                    cycle: "lifetime",
                    lifetime: {
                        fairUseLimits: {
                            whatsappMessagesMonthlyLimit: 5000,
                        },
                    },
                },
            };
            expect(getMonthlyWhatsAppLimit(lifetimeTenant)).toBe(5000);
        });

        it("defaults lifetime to 2000 if fairUseLimits is omitted", () => {
            const lifetimeTenant = {
                billing: {
                    cycle: "lifetime",
                },
            };
            expect(getMonthlyWhatsAppLimit(lifetimeTenant)).toBe(2000);
        });

        it("resolves plan fairUseCaps for non-lifetime tenants", () => {
            const tenant = {
                billing: { cycle: "monthly" },
                planId: {
                    fairUseCaps: {
                        whatsappMessagesMonthly: 3500,
                    },
                },
            };
            expect(getMonthlyWhatsAppLimit(tenant)).toBe(3500);
        });

        it("resolves from req.plan when tenant.planId is not populated", () => {
            const tenant = {
                billing: { cycle: "monthly" },
                planId: new mongoose.Types.ObjectId(),
            };
            const plan = {
                fairUseCaps: {
                    whatsappMessagesMonthly: 2500,
                },
            };
            expect(getMonthlyWhatsAppLimit(tenant, plan)).toBe(2500);
        });

        it("defaults to 2000 when no plan fairUseCaps is present (never 500)", () => {
            const tenant = { billing: { cycle: "monthly" } };
            expect(getMonthlyWhatsAppLimit(tenant, null)).toBe(2000);
        });
    });

    describe("countMonthlyWhatsAppMessages", () => {
        it("queries AuditLog for all three WhatsApp actions since start of month", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            const spy = vi.spyOn(AuditLog, "countDocuments").mockResolvedValue(42);

            const result = await runWithTenant({ tenantId: String(tenantId) }, async () => {
                return await countMonthlyWhatsAppMessages(String(tenantId), "Africa/Cairo");
            });

            expect(result).toBe(42);
            expect(spy).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: { $in: WHATSAPP_AUDIT_ACTIONS },
                    createdAt: expect.objectContaining({ $gte: expect.any(Date) }),
                })
            );
        });

        it("includes tenantId in filter when in platform context", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            const spy = vi.spyOn(AuditLog, "countDocuments").mockResolvedValue(15);

            const result = await runAsPlatform(async () => {
                return await countMonthlyWhatsAppMessages(String(tenantId), "Africa/Cairo");
            });

            expect(result).toBe(15);
            expect(spy).toHaveBeenCalledWith(
                expect.objectContaining({
                    tenantId: String(tenantId),
                    action: { $in: WHATSAPP_AUDIT_ACTIONS },
                    createdAt: expect.objectContaining({ $gte: expect.any(Date) }),
                })
            );
        });
    });

    describe("assertMonthlyAllowance and rate-limiting", () => {
        it("permits message when used is strictly less than monthly limit", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            vi.spyOn(AuditLog, "countDocuments").mockResolvedValue(100);

            const req = {
                tenant: {
                    _id: tenantId,
                    billing: { cycle: "monthly" },
                    planId: { fairUseCaps: { whatsappMessagesMonthly: 2000 } },
                },
                user: { tenantId: String(tenantId) },
            };

            await expect(
                runWithTenant({ tenantId: String(tenantId) }, async () => {
                    await assertMonthlyAllowance(req);
                })
            ).resolves.not.toThrow();
        });

        it("throws RATE_LIMITED (429) when monthly WhatsApp quota is reached or exceeded", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            vi.spyOn(AuditLog, "countDocuments").mockResolvedValue(2000);

            const req = {
                tenant: {
                    _id: tenantId,
                    billing: { cycle: "monthly" },
                    planId: { fairUseCaps: { whatsappMessagesMonthly: 2000 } },
                },
                user: { tenantId: String(tenantId) },
            };

            await expect(
                runWithTenant({ tenantId: String(tenantId) }, async () => {
                    await assertMonthlyAllowance(req);
                })
            ).rejects.toMatchObject({
                code: "RATE_LIMITED",
                status: 429,
                message: "This gym has reached its monthly WhatsApp message limit.",
            });
        });

        it("caches usage and increments synchronously via incrementCachedAllowance", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            const spy = vi.spyOn(AuditLog, "countDocuments").mockResolvedValue(1999);

            const req = {
                tenant: {
                    _id: tenantId,
                    billing: { cycle: "monthly" },
                    planId: { fairUseCaps: { whatsappMessagesMonthly: 2000 } },
                },
                user: { tenantId: String(tenantId) },
            };

            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                // First call: hits DB (used = 1999) -> permitted
                await assertMonthlyAllowance(req);
                expect(spy).toHaveBeenCalledTimes(1);

                // Increment in-memory cache after sending
                incrementCachedAllowance(String(tenantId));

                // Second call: hits cache (used = 2000 >= 2000) -> blocked without DB call
                await expect(assertMonthlyAllowance(req)).rejects.toMatchObject({
                    code: "RATE_LIMITED",
                    status: 429,
                });
                expect(spy).toHaveBeenCalledTimes(1);
            });
        });
    });

    describe("per-session daily warm-up & cap", () => {
        it("ramps daily cap from 30 (days 0-2) to 80 (days 3-6) to 200 (day 7+)", () => {
            const now = new Date("2026-11-27T12:00:00.000Z");
            expect(getDailySessionCap(null, now)).toMatchObject({ limit: 30, warmupStage: "warmup_day1" });
            expect(getDailySessionCap({ createdAt: new Date("2026-11-26T00:00:00.000Z") }, now)).toMatchObject({ limit: 30, warmupStage: "warmup_day1" });
            expect(getDailySessionCap({ createdAt: new Date("2026-11-23T00:00:00.000Z") }, now)).toMatchObject({ limit: 80, warmupStage: "warmup_week1" });
            expect(getDailySessionCap({ createdAt: new Date("2026-11-15T00:00:00.000Z") }, now)).toMatchObject({ limit: 200, warmupStage: "steady" });
        });

        it("blocks proactive outbound sends once session daily cap is reached and increments cache", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            const userId = new mongoose.Types.ObjectId();
            vi.spyOn(WhatsAppSession, "findOne").mockReturnValue({
                select: () => ({
                    lean: async () => ({ createdAt: new Date() }),
                }),
            });
            const countSpy = vi.spyOn(AuditLog, "countDocuments").mockResolvedValue(29);

            const req = {
                tenant: { _id: tenantId },
                user: { tenantId: String(tenantId), id: String(userId) },
            };

            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                await expect(assertDailySessionAllowance(req)).resolves.not.toThrow();
                incrementCachedAllowance(String(tenantId), String(userId));
                await expect(assertDailySessionAllowance(req)).rejects.toMatchObject({
                    code: "WHATSAPP_DAILY_CAP_REACHED",
                    status: 429,
                });
                expect(countSpy).toHaveBeenCalledTimes(1);
            });
        });

        it("checks daily cap against an explicit session user (send-as)", async () => {
            const tenantId = new mongoose.Types.ObjectId();
            const managerId = new mongoose.Types.ObjectId();
            const salesId = new mongoose.Types.ObjectId();
            vi.spyOn(WhatsAppSession, "findOne").mockReturnValue({
                select: () => ({
                    lean: async () => ({ createdAt: new Date("2020-01-01T00:00:00.000Z") }),
                }),
            });
            const countSpy = vi.spyOn(AuditLog, "countDocuments").mockResolvedValue(0);

            const req = {
                tenant: { _id: tenantId, settings: { locale: { timezone: "Africa/Cairo" } } },
                user: { tenantId: String(tenantId), id: String(managerId) },
            };

            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                await expect(assertDailySessionAllowance(req, String(salesId))).resolves.not.toThrow();
                expect(countSpy).toHaveBeenCalledWith(expect.objectContaining({
                    tenantId: String(tenantId),
                    $or: expect.arrayContaining([
                        expect.objectContaining({ "meta.sentAsUserId": String(salesId) }),
                    ]),
                }));
            });
        });
    });
});

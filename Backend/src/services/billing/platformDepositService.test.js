const {
    resolveDepositAmounts,
    applyDepositPayment,
    applyDepositSettlement,
    activateBillingPeriod,
    remainingDue,
} = require("./platformDepositService");

const NOW = new Date("2026-03-10T12:00:00.000Z");

describe("platformDepositService", () => {
    it("resolves amount from percent and rejects zero", () => {
        const resolved = resolveDepositAmounts({ planPrice: 1000, percent: 30 });
        expect(resolved.amount).toBe(300);
        expect(resolved.percent).toBe(30);
        expect(resolved.remaining).toBe(700);
        expect(() => resolveDepositAmounts({ planPrice: 1000, amount: 0 })).toThrow(/greater than zero/i);
    });

    it("records a partial deposit without activating the period", () => {
        const tenant = { billing: { cycle: "monthly" }, status: "trial" };
        const result = applyDepositPayment(tenant, {
            amount: 250,
            planPrice: 1000,
            now: NOW,
            gracePeriodDays: 14,
        });
        expect(result.settled).toBe(false);
        expect(tenant.billing.deposit.status).toBe("partial");
        expect(tenant.billing.deposit.paidAmount).toBe(250);
        expect(tenant.billing.deposit.requiredAmount).toBe(1000);
        expect(tenant.billing.deposit.graceEndsAt).toEqual(new Date(NOW.getTime() + 14 * 24 * 60 * 60 * 1000));
        expect(tenant.currentPeriodEnd).toBeUndefined();
    });

    it("settles remaining balance and reports settled", () => {
        const tenant = {
            billing: {
                cycle: "monthly",
                deposit: {
                    requiredAmount: 1000,
                    paidAmount: 250,
                    paidPercent: 25,
                    status: "partial",
                    dueAt: NOW,
                    graceEndsAt: new Date(NOW.getTime() + 14 * 24 * 60 * 60 * 1000),
                },
            },
        };
        expect(remainingDue(tenant)).toBe(750);
        const result = applyDepositSettlement(tenant, { amount: 750, now: NOW });
        expect(result.settled).toBe(true);
        expect(tenant.billing.deposit.status).toBe("settled");
        expect(tenant.billing.deposit.paidAmount).toBe(1000);
        expect(tenant.billing.deposit.graceEndsAt).toBeNull();
    });

    it("activates billing period after settlement", () => {
        const tenant = { billing: { cycle: "monthly" }, status: "trial", dunning: { pastDueSince: NOW } };
        activateBillingPeriod(tenant, { cycle: "monthly", intervalCount: 1, periodMonths: 1, now: NOW });
        expect(tenant.status).toBe("active");
        expect(tenant.currentPeriodEnd.getTime()).toBe(NOW.getTime() + 30 * 24 * 60 * 60 * 1000);
        expect(tenant.dunning.pastDueSince).toBeNull();
    });
});

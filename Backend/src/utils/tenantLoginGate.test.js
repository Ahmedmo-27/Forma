const {
    isDepositHardLocked,
    isTenantLoginBlocked,
    tenantLoginDeniedPayload,
    SUBSCRIPTION_EXPIRED_MESSAGE,
    DEPOSIT_OVERDUE_MESSAGE,
} = require("./tenantLoginGate");

const NOW = new Date("2026-03-10T09:00:00.000Z");

describe("tenantLoginGate", () => {
    it("allows active tenants without deposit", () => {
        expect(isTenantLoginBlocked({ status: "active" }, NOW)).toBe(false);
        expect(tenantLoginDeniedPayload({ status: "past_due" }, NOW)).toBeNull();
    });

    it("hard-locks suspended tenants with a subscription-expired message", () => {
        const denied = tenantLoginDeniedPayload({ status: "suspended" }, NOW);
        expect(denied.code).toBe("TENANT_SUSPENDED");
        expect(denied.message).toBe(SUBSCRIPTION_EXPIRED_MESSAGE);
        expect(denied.details.reason).toBe("subscription_expired");
    });

    it("hard-locks cancelled tenants", () => {
        const denied = tenantLoginDeniedPayload({ status: "cancelled" }, NOW);
        expect(denied.code).toBe("TENANT_CANCELLED");
    });

    it("hard-locks when platform deposit status is overdue", () => {
        const tenant = {
            status: "active",
            billing: { deposit: { status: "overdue", graceEndsAt: new Date(NOW.getTime() - 1000) } },
        };
        expect(isDepositHardLocked(tenant, NOW)).toBe(true);
        const denied = tenantLoginDeniedPayload(tenant, NOW);
        expect(denied.message).toBe(DEPOSIT_OVERDUE_MESSAGE);
        expect(denied.details.reason).toBe("deposit_overdue");
    });

    it("hard-locks unpaid deposit after graceEndsAt even if status is still pending", () => {
        const tenant = {
            status: "trial",
            billing: {
                deposit: {
                    status: "pending",
                    graceEndsAt: new Date(NOW.getTime() - 60_000),
                },
            },
        };
        expect(isTenantLoginBlocked(tenant, NOW)).toBe(true);
    });

    it("does not hard-lock settled or missing deposits", () => {
        expect(isDepositHardLocked({ billing: { deposit: { status: "settled" } } }, NOW)).toBe(false);
        expect(isDepositHardLocked({ billing: {} }, NOW)).toBe(false);
        expect(
            isDepositHardLocked({
                billing: {
                    deposit: {
                        status: "partial",
                        graceEndsAt: new Date(NOW.getTime() + 60_000),
                    },
                },
            }, NOW)
        ).toBe(false);
    });
});

const {
    effectivePaymentPlan,
    isMemberDepositUnsettled,
    isMemberDepositOverdue,
    isMemberInstallmentOverdue,
    isMemberPaymentBlocked,
    buildDepositPaymentPlan,
    buildFullPaymentPlan,
    buildInstallmentPaymentPlan,
    normalizeInstallmentSpecs,
    buildInstallmentDueDates,
    recordInstallmentPayment,
    adjustInstallmentAgreed,
    extendSettleBy,
    extendInstallmentDue,
    settleDeposit,
    markDepositOverdue,
    markInstallmentOverdue,
    paymentBlockedMessage,
    paymentBlockedPayload,
    applyDepositSettlementStart,
} = require("./memberPaymentPlan");

const NOW = new Date("2026-03-10T12:00:00.000Z");

describe("memberPaymentPlan helpers", () => {
    it("treats missing paymentPlan as full/settled using pricePaid", () => {
        const plan = effectivePaymentPlan({ pricePaid: 500 });
        expect(plan).toMatchObject({ mode: "full", status: "settled", amountPaidTotal: 500, balanceDue: 0 });
    });

    it("coerces a fully paid deposit into a full payment plan", () => {
        const plan = buildDepositPaymentPlan({
            listPrice: 1000,
            amountPaid: 1000,
            settleBy: "2026-04-01",
            method: "cash",
            recordedBy: "user1",
            now: NOW,
        });
        expect(plan).toMatchObject({
            mode: "full",
            status: "settled",
            amountPaidTotal: 1000,
            balanceDue: 0,
        });
        expect(plan.deposit).toBeUndefined();
        expect(plan.payments[0].kind).toBe("full");
    });

    it("builds a deposit plan and rejects zero deposit", () => {
        const plan = buildDepositPaymentPlan({
            listPrice: 1000,
            amountPaid: 300,
            settleBy: "2026-04-01",
            method: "cash",
            recordedBy: "user1",
            now: NOW,
        });
        expect(plan.mode).toBe("deposit");
        expect(plan.amountPaidTotal).toBe(300);
        expect(plan.balanceDue).toBe(700);
        expect(plan.status).toBe("active");
        expect(plan.payments[0].method).toBe("cash");
        expect(() => buildDepositPaymentPlan({ listPrice: 1000, amountPaid: 0, settleBy: "2026-04-01", method: "cash" }))
            .toThrow(/greater than zero/i);
        expect(() => buildDepositPaymentPlan({
            listPrice: 1000,
            amountPaid: 100,
            settleBy: "2026-04-01",
        })).toThrow(/payment method/i);
    });

    it("marks late on expected 2nd deposit (settleBy) with no extra grace", () => {
        const sub = {
            paymentPlan: {
                mode: "deposit",
                status: "active",
                balanceDue: 200,
                deposit: { settleBy: new Date(NOW.getTime() - 1000) },
            },
        };
        expect(isMemberDepositOverdue(sub, NOW)).toBe(true);
        expect(isMemberDepositUnsettled(sub)).toBe(true);
        expect(isMemberPaymentBlocked(sub, NOW)).toBe(true);
        expect(paymentBlockedMessage(sub, NOW)).toMatch(/2nd deposit is late/i);
        const payload = paymentBlockedPayload(sub, NOW);
        expect(payload.code).toBe("PACKAGE_DEPOSIT_OVERDUE");
        expect(payload.details.kind).toBe("deposit");
        expect(payload.details.late).toBe(true);
        expect(payload.details.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(payload.message).toContain(payload.details.dueDate);
    });

    it("blocks unsettled deposit even before expected 2nd deposit date", () => {
        const sub = {
            paymentPlan: {
                mode: "deposit",
                status: "active",
                balanceDue: 200,
                deposit: { settleBy: new Date(NOW.getTime() + 86400000) },
            },
        };
        expect(isMemberDepositOverdue(sub, NOW)).toBe(false);
        expect(isMemberDepositUnsettled(sub)).toBe(true);
        expect(isMemberPaymentBlocked(sub, NOW)).toBe(true);
        const payload = paymentBlockedPayload(sub, NOW);
        expect(payload.code).toBe("PACKAGE_DEPOSIT_UNSETTLED");
        expect(payload.details.late).toBe(false);
    });

    it("starts package window on 2nd deposit settlement date", () => {
        const settledAt = new Date("2026-04-15T10:00:00.000Z");
        const sub = {
            packageSnapshot: { duration: "1 month", accessType: "unlimited" },
            startDate: new Date("2026-03-01T00:00:00.000Z"),
            endDate: new Date("2026-04-01T00:00:00.000Z"),
            paymentPlan: {
                mode: "deposit",
                status: "settled",
                balanceDue: 0,
            },
        };
        const calcEndDate = (start) => new Date(start.getTime() + 30 * 24 * 60 * 60 * 1000);
        const result = applyDepositSettlementStart(sub, { settledAt, calcEndDate });
        expect(new Date(sub.startDate).toISOString()).toBe(settledAt.toISOString());
        expect(result.endDate.getTime()).toBe(calcEndDate(settledAt).getTime());
    });

    it("extends settleBy and clears payment block", () => {
        const sub = {
            paymentPlan: {
                mode: "deposit",
                status: "overdue",
                balanceDue: 200,
                deposit: { settleBy: new Date(NOW.getTime() - 1000), settleByMode: "date" },
                restriction: { blockedForPayment: true },
            },
        };
        extendSettleBy(sub, { settleBy: "2026-05-01", now: NOW });
        expect(sub.paymentPlan.status).toBe("active");
        expect(sub.paymentPlan.restriction.blockedForPayment).toBe(false);
        expect(new Date(sub.paymentPlan.deposit.settleBy).toISOString().startsWith("2026-05-01")).toBe(true);
    });

    it("settles with cash and updates totals", () => {
        const sub = {
            paymentPlan: buildDepositPaymentPlan({
                listPrice: 1000,
                amountPaid: 400,
                settleBy: "2026-04-01",
                method: "cash",
                now: NOW,
            }),
        };
        settleDeposit(sub, { amountPaid: 600, method: "visa", recordedBy: "u1", now: NOW });
        expect(sub.paymentPlan.status).toBe("settled");
        expect(sub.paymentPlan.balanceDue).toBe(0);
        expect(sub.paymentPlan.amountPaidTotal).toBe(1000);
        expect(sub.paymentPlan.payments.at(-1).method).toBe("visa");
    });

    it("marks overdue with blockedForPayment", () => {
        const sub = {
            paymentPlan: {
                mode: "deposit",
                status: "active",
                balanceDue: 100,
                deposit: { settleBy: new Date(NOW.getTime() - 1) },
                restriction: {},
            },
        };
        markDepositOverdue(sub, { alertId: "a1", now: NOW });
        expect(sub.paymentPlan.status).toBe("overdue");
        expect(sub.paymentPlan.restriction.blockedForPayment).toBe(true);
        expect(String(sub.paymentPlan.restriction.alertId)).toBe("a1");
    });
});

describe("full payment plan", () => {
    it("builds a settled full plan with method on the ledger", () => {
        const plan = buildFullPaymentPlan({
            listPrice: 1000,
            amountPaid: 900,
            method: "visa",
            recordedBy: "u1",
            now: NOW,
        });
        expect(plan.mode).toBe("full");
        expect(plan.status).toBe("settled");
        expect(plan.balanceDue).toBe(0);
        expect(plan.amountPaidTotal).toBe(900);
        expect(plan.payments).toHaveLength(1);
        expect(plan.payments[0]).toMatchObject({
            amount: 900,
            method: "visa",
            kind: "full",
        });
    });

    it("requires payment method and positive amount", () => {
        expect(() => buildFullPaymentPlan({ listPrice: 1000, amountPaid: 500 }))
            .toThrow(/payment method/i);
        expect(() => buildFullPaymentPlan({ amountPaid: 0, method: "cash" }))
            .toThrow(/greater than zero/i);
    });
});

describe("installment schedules", () => {
    it("normalizes percent mixes (50% + 5×10%) to list price", () => {
        const specs = normalizeInstallmentSpecs({
            listPrice: 1000,
            rows: [
                { agreedPercent: 50 },
                { agreedPercent: 10 },
                { agreedPercent: 10 },
                { agreedPercent: 10 },
                { agreedPercent: 10 },
                { agreedPercent: 10 },
            ],
        });
        expect(specs).toHaveLength(6);
        expect(specs[0].agreedAmount).toBe(500);
        expect(specs.slice(1).every((s) => s.agreedAmount === 100)).toBe(true);
        const sum = specs.reduce((acc, s) => acc + s.agreedAmount, 0);
        expect(sum).toBe(1000);
    });

    it("rejects installment amounts that exceed list price", () => {
        expect(() => normalizeInstallmentSpecs({
            listPrice: 1000,
            rows: [{ agreedAmount: 700 }, { agreedAmount: 700 }],
        })).toThrow(/exceed/i);
    });

    it("builds equal_splits due dates from start every 30 days", () => {
        const start = new Date("2026-01-15T12:00:00.000Z");
        const dates = buildInstallmentDueDates({
            count: 3,
            dueMode: "equal_splits",
            startDate: start,
        });
        expect(dates).toHaveLength(3);
        expect(dates[0].toISOString().slice(0, 10)).toBe("2026-01-15");
        expect(dates[1].getTime() - dates[0].getTime()).toBe(30 * 24 * 60 * 60 * 1000);
        expect(dates[2].getTime() - dates[0].getTime()).toBe(60 * 24 * 60 * 60 * 1000);
    });

    it("builds fixed_day_of_month with first due at start", () => {
        const start = new Date("2026-01-10T12:00:00.000Z");
        const dates = buildInstallmentDueDates({
            count: 3,
            dueMode: "fixed_day_of_month",
            dayOfMonth: 5,
            startDate: start,
        });
        expect(dates[0].toISOString().slice(0, 10)).toBe("2026-01-10");
        expect(dates[1].getDate()).toBe(5);
        expect(dates[2].getDate()).toBe(5);
        expect(dates[2].getTime()).toBeGreaterThan(dates[1].getTime());
    });

    it("builds installment plan, applies initial cash, rejects zero first payment", () => {
        const plan = buildInstallmentPaymentPlan({
            listPrice: 1000,
            initialPaid: 500,
            rows: [{ agreedPercent: 50 }, { agreedPercent: 50 }],
            dueMode: "equal_splits",
            startDate: NOW,
            method: "instapay_bank_transfer",
            recordedBy: "u1",
            now: NOW,
        });
        expect(plan.mode).toBe("installments");
        expect(plan.amountPaidTotal).toBe(500);
        expect(plan.balanceDue).toBe(500);
        expect(plan.installments[0].status).toBe("paid");
        expect(plan.installments[1].status).toBe("pending");
        expect(plan.payments[0].method).toBe("instapay_bank_transfer");
        expect(() => buildInstallmentPaymentPlan({
            listPrice: 1000,
            initialPaid: 0,
            count: 2,
            startDate: NOW,
            method: "cash",
        })).toThrow(/greater than zero/i);
        expect(() => buildInstallmentPaymentPlan({
            listPrice: 1000,
            initialPaid: 100,
            count: 2,
            startDate: NOW,
        })).toThrow(/payment method/i);
    });

    it("records payment with surplus rolling to next installment", () => {
        const sub = {
            paymentPlan: buildInstallmentPaymentPlan({
                listPrice: 1000,
                initialPaid: 100,
                rows: [
                    { agreedAmount: 400 },
                    { agreedAmount: 300 },
                    { agreedAmount: 300 },
                ],
                startDate: NOW,
                method: "cash",
                now: NOW,
            }),
        };
        expect(sub.paymentPlan.installments[0].status).toBe("partial");
        recordInstallmentPayment(sub, {
            amountPaid: 500,
            method: "visa",
            recordedBy: "u1",
            now: NOW,
        });
        expect(sub.paymentPlan.installments[0].status).toBe("paid");
        expect(sub.paymentPlan.installments[1].paidAmount).toBe(200);
        expect(sub.paymentPlan.amountPaidTotal).toBe(600);
        expect(sub.paymentPlan.balanceDue).toBe(400);
        expect(sub.paymentPlan.payments.at(-1).method).toBe("visa");
        expect(() => recordInstallmentPayment(sub, { amountPaid: 50, now: NOW }))
            .toThrow(/payment method/i);
    });

    it("hard-stops on installment dueAt and sets blockedForPayment", () => {
        const sub = {
            paymentPlan: buildInstallmentPaymentPlan({
                listPrice: 1000,
                initialPaid: 100,
                count: 2,
                startDate: new Date(NOW.getTime() - 40 * 24 * 60 * 60 * 1000),
                method: "cash",
                now: new Date(NOW.getTime() - 40 * 24 * 60 * 60 * 1000),
            }),
        };
        // Second installment due ~30 days after start → past NOW
        expect(isMemberInstallmentOverdue(sub, NOW)).toBe(true);
        expect(isMemberPaymentBlocked(sub, NOW)).toBe(true);
        markInstallmentOverdue(sub, { alertId: "a2", now: NOW });
        expect(sub.paymentPlan.status).toBe("overdue");
        expect(sub.paymentPlan.restriction.blockedForPayment).toBe(true);
        expect(paymentBlockedMessage(sub)).toMatch(/installment is overdue/i);
        const payload = paymentBlockedPayload(sub);
        expect(payload.code).toBe("PACKAGE_INSTALLMENT_OVERDUE");
        expect(payload.details.kind).toBe("installments");
        expect(payload.details.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("extends installment due and clears overdue block", () => {
        const sub = {
            paymentPlan: buildInstallmentPaymentPlan({
                listPrice: 1000,
                initialPaid: 50,
                count: 2,
                startDate: new Date(NOW.getTime() - 5 * 24 * 60 * 60 * 1000),
                method: "cash",
                now: new Date(NOW.getTime() - 5 * 24 * 60 * 60 * 1000),
            }),
        };
        markInstallmentOverdue(sub, { now: NOW });
        expect(sub.paymentPlan.restriction.blockedForPayment).toBe(true);
        extendInstallmentDue(sub, {
            installmentIndex: 1,
            dueAt: "2026-06-01",
            now: NOW,
        });
        expect(sub.paymentPlan.status).toBe("active");
        expect(sub.paymentPlan.restriction.blockedForPayment).toBe(false);
    });

    it("adjusts agreed amount and logs ledger entry", () => {
        const sub = {
            paymentPlan: buildInstallmentPaymentPlan({
                listPrice: 1000,
                initialPaid: 100,
                rows: [{ agreedAmount: 500 }, { agreedAmount: 500 }],
                startDate: NOW,
                method: "cash",
                now: NOW,
            }),
        };
        adjustInstallmentAgreed(sub, {
            installmentIndex: 1,
            agreedAmount: 400,
            reason: "Discount",
            by: "mgr",
            now: NOW,
        });
        expect(sub.paymentPlan.installments[0].agreedAmount).toBe(400);
        expect(sub.paymentPlan.installments[0].adjustments).toHaveLength(1);
        expect(sub.paymentPlan.installments[0].adjustments[0].amountDelta).toBe(-100);
        expect(sub.paymentPlan.balanceDue).toBe(800);
    });
});

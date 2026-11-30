const {
    PAYMENT_METHODS,
    normalizePaymentMethod,
} = require("./paymentMethods");

describe("paymentMethods", () => {
    it("exposes the three selectable methods", () => {
        expect(PAYMENT_METHODS).toEqual(["visa", "cash", "instapay_bank_transfer"]);
    });

    it("normalizes legacy aliases", () => {
        expect(normalizePaymentMethod("card", { required: true })).toBe("visa");
        expect(normalizePaymentMethod("transfer", { required: true })).toBe("instapay_bank_transfer");
        expect(normalizePaymentMethod("instapay", { required: true })).toBe("instapay_bank_transfer");
    });

    it("requires a method when asked", () => {
        expect(() => normalizePaymentMethod(null, { required: true })).toThrow(/required/i);
        expect(normalizePaymentMethod(null)).toBeNull();
    });

    it("rejects unknown methods", () => {
        expect(() => normalizePaymentMethod("wallet", { required: true })).toThrow(/invalid/i);
    });
});

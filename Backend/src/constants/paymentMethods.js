/**
 * Canonical payment methods for member package plans and platform ManualPayment.
 * Legacy aliases (card → visa, transfer → instapay_bank_transfer) are accepted on input.
 */

const PAYMENT_METHODS = Object.freeze(["visa", "cash", "instapay_bank_transfer"]);

/** Ledger-only value for waive / adjustment rows (not selectable in payment UIs). */
const PAYMENT_METHOD_OTHER = "other";

/** Values accepted on existing member ledger docs (do not remove without a migration). */
const PAYMENT_METHOD_LEGACY = Object.freeze(["card", "transfer"]);

const PAYMENT_METHOD_ALIASES = Object.freeze({
    card: "visa",
    transfer: "instapay_bank_transfer",
    bank_transfer: "instapay_bank_transfer",
    instapay: "instapay_bank_transfer",
});

/** Mongoose enum for member paymentPlan.payments[].method */
const MEMBER_LEDGER_METHOD_ENUM = Object.freeze([
    ...PAYMENT_METHODS,
    PAYMENT_METHOD_OTHER,
    ...PAYMENT_METHOD_LEGACY,
]);

/** Mongoose enum for ManualPayment.method (cash payments only — no "other"). */
const MANUAL_PAYMENT_METHOD_ENUM = Object.freeze([...PAYMENT_METHODS]);

function normalizePaymentMethod(value, { required = false, allowOther = false } = {}) {
    let raw = value == null ? "" : String(value).trim().toLowerCase();
    if (!raw) {
        if (required) {
            const error = new Error("Payment method is required");
            error.statusCode = 400;
            error.code = "PAYMENT_METHOD_REQUIRED";
            throw error;
        }
        return null;
    }
    if (PAYMENT_METHOD_ALIASES[raw]) raw = PAYMENT_METHOD_ALIASES[raw];
    if (PAYMENT_METHODS.includes(raw)) return raw;
    if (allowOther && raw === PAYMENT_METHOD_OTHER) return PAYMENT_METHOD_OTHER;
    const error = new Error("Invalid payment method. Use visa, cash, or instapay_bank_transfer");
    error.statusCode = 400;
    error.code = "INVALID_PAYMENT_METHOD";
    throw error;
}

module.exports = {
    PAYMENT_METHODS,
    PAYMENT_METHOD_OTHER,
    PAYMENT_METHOD_LEGACY,
    PAYMENT_METHOD_ALIASES,
    MEMBER_LEDGER_METHOD_ENUM,
    MANUAL_PAYMENT_METHOD_ENUM,
    normalizePaymentMethod,
};

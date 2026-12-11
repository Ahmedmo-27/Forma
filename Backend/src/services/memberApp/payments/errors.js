/**
 * Base for errors a payment provider adapter throws (refused keys, provider
 * unreachable, refund refused). Controllers check this one class, so a new
 * provider's errors are handled like Paymob's without touching them.
 */
class PaymentProviderError extends Error {
    constructor(message, { status = 502, code = "PAYMENT_PROVIDER_ERROR", detail = null } = {}) {
        super(message);
        this.statusCode = status;
        this.code = code;
        this.detail = detail;
    }
}

module.exports = { PaymentProviderError };

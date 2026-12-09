const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { enforceEgpCurrency } = require("./forceEgp");

/**
 * Platform billing invoices. Always carry explicit tenantId.
 * Create/list from runAsPlatform (or runWithTenant for tenant self-serve).
 */
const invoiceSchema = new mongoose.Schema(
    {
        invoiceNumber: {
            type: String,
            required: true,
            unique: true,
        },
        billingEventId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "BillingEvent",
            default: null,
        },
        amount: {
            type: Number,
            required: true,
        },
        currency: {
            type: String,
            default: "EGP",
            uppercase: true,
        },
        status: {
            type: String,
            enum: ["paid", "refunded", "void"],
            default: "paid",
        },
        planKey: {
            type: String,
            required: true,
        },
        cycle: {
            type: String,
            required: true,
        },
        paymentRef: {
            type: String,
            default: null,
        },
        paymentMethod: {
            type: String,
            default: "manual_transfer",
        },
        sellerDetails: {
            name: { type: String, default: "Forma" },
            taxId: { type: String, default: "EG-TAX-10293847" },
            address: { type: String, default: "Cairo, Egypt" },
            supportEmail: { type: String, default: "billing@forma.app" },
        },
        buyerDetails: {
            tenantName: { type: String, required: true },
            tenantSlug: { type: String, required: true },
            ownerName: { type: String, default: "" },
            ownerEmail: { type: String, default: "" },
            // Snapshot of the gym's billing profile when the invoice was issued.
            legalName: { type: String, default: "" },
            taxNumber: { type: String, default: "" },
            commercialRegistration: { type: String, default: "" },
            address: { type: String, default: "" },
            billingEmail: { type: String, default: "" },
            phone: { type: String, default: "" },
        },
        issuedAt: {
            type: Date,
            default: Date.now,
        },
    },
    { timestamps: true }
);

invoiceSchema.plugin(tenantPlugin);
invoiceSchema.index({ tenantId: 1, issuedAt: -1 });
invoiceSchema.index({ tenantId: 1, status: 1, issuedAt: -1 });
invoiceSchema.index({ status: 1, issuedAt: -1 });
invoiceSchema.index({ issuedAt: -1 });
enforceEgpCurrency(invoiceSchema);

module.exports = mongoose.models.Invoice || mongoose.model("Invoice", invoiceSchema);

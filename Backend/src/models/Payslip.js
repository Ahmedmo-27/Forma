const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { MANUAL_PAYMENT_METHOD_ENUM } = require("../constants/paymentMethods");

const overrideFields = {
    _id: false,
    reason: { type: String, required: true, trim: true, maxlength: 300 },
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    byName: { type: String, default: "" },
    at: { type: Date, required: true },
};

/**
 * One staff member's pay for one run. Every input (target, sales, tiers, rates)
 * is copied into the line's `calc`, so later edits never rewrite a past month.
 */
const payslipSchema = new mongoose.Schema(
    {
        runId: { type: mongoose.Schema.Types.ObjectId, ref: "PayrollRun", required: true },
        period: { type: String, required: true },
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        userName: { type: String, default: "" },
        roleSnapshot: { type: String, default: "" },
        // Amounts are positive; kind "deduction" is subtracted.
        lines: [{
            _id: false,
            key: { type: String, required: true },
            kind: { type: String, enum: ["base", "commission", "pt_share", "bonus", "deduction"], required: true },
            label: { type: String, default: "" },
            computedAmount: { type: Number, required: true },
            amount: { type: Number, required: true },
            calc: { type: mongoose.Schema.Types.Mixed, default: {} },
            override: { type: mongoose.Schema.Types.Mixed, default: null },
        }],
        // Manager edits, kept apart from the lines so a recalculation puts them back.
        commissionOverride: {
            type: new mongoose.Schema({
                ...overrideFields,
                achievementPct: { type: Number, default: null, min: 0 },
                ratePct: { type: Number, default: null, min: 0, max: 100 },
            }, { _id: false }),
            default: null,
        },
        lineOverrides: [{
            ...overrideFields,
            key: { type: String, required: true },
            amount: { type: Number, required: true, min: 0 },
        }],
        gross: { type: Number, default: 0 },
        deductionsTotal: { type: Number, default: 0 },
        net: { type: Number, default: 0 },
        warnings: [{ type: String }],
        status: { type: String, enum: ["draft", "approved", "paid"], default: "draft" },
        paidAt: { type: Date, default: null },
        paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        paymentMethod: { type: String, enum: [...MANUAL_PAYMENT_METHOD_ENUM, null], default: null },
    },
    { timestamps: true }
);

payslipSchema.plugin(tenantPlugin);
payslipSchema.index({ tenantId: 1, runId: 1, userId: 1 }, { unique: true });
payslipSchema.index({ tenantId: 1, userId: 1, period: -1 });

module.exports = mongoose.models.Payslip || mongoose.model("Payslip", payslipSchema);

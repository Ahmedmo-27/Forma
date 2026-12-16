const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * Manual bonus or deduction for one month, always with a reason.
 * pending (counts in the draft run) -> applied (run approved); void = cancelled.
 */
const payrollAdjustmentSchema = new mongoose.Schema(
    {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        period: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
        kind: { type: String, enum: ["bonus", "deduction"], required: true },
        amount: { type: Number, required: true, min: 0.01 },
        reason: { type: String, required: true, trim: true, maxlength: 300 },
        status: { type: String, enum: ["pending", "applied", "void"], default: "pending" },
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, // who cancelled it
    },
    { timestamps: true }
);

payrollAdjustmentSchema.plugin(tenantPlugin);
payrollAdjustmentSchema.index({ tenantId: 1, period: 1, status: 1 });

module.exports = mongoose.models.PayrollAdjustment
    || mongoose.model("PayrollAdjustment", payrollAdjustmentSchema);

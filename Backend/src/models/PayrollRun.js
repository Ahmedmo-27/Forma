const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/** One payroll month of the gym. Payslips can change only while the run is a draft. */
const payrollRunSchema = new mongoose.Schema(
    {
        period: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
        status: { type: String, enum: ["draft", "approved", "paid"], default: "draft" },
        generatedAt: { type: Date, default: null },
        generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        approvedAt: { type: Date, default: null },
        approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        paidAt: { type: Date, default: null },
        paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

payrollRunSchema.plugin(tenantPlugin);
payrollRunSchema.index({ tenantId: 1, period: 1 }, { unique: true });

module.exports = mongoose.models.PayrollRun || mongoose.model("PayrollRun", payrollRunSchema);

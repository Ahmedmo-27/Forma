const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { enforceEgpCurrency } = require("./forceEgp");

/**
 * What one staff member is paid, from `effectiveFrom` (Cairo day, YYYY-MM-DD)
 * until the next version. A raise is a new version, so old months keep their terms.
 * A leaver gets a version with baseSalary 0 from the day after their last day.
 */
const compensationProfileSchema = new mongoose.Schema(
    {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        baseSalary: { type: Number, required: true, min: 0 },
        currency: { type: String, default: "EGP" },
        commissionPlanId: { type: mongoose.Schema.Types.ObjectId, ref: "CommissionPlan", default: null },
        // null = this person earns nothing from PT sessions.
        ptGymCutPercent: { type: Number, default: null, min: 0, max: 100 },
        attendancePolicyId: { type: mongoose.Schema.Types.ObjectId, ref: "AttendancePolicy", default: null },
        effectiveFrom: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    },
    { timestamps: true }
);

compensationProfileSchema.plugin(tenantPlugin);
enforceEgpCurrency(compensationProfileSchema);
compensationProfileSchema.index({ tenantId: 1, userId: 1, effectiveFrom: 1 }, { unique: true });

module.exports = mongoose.models.CompensationProfile
    || mongoose.model("CompensationProfile", compensationProfileSchema);

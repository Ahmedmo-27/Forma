const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { STAFF_ROLES } = require("../utils/staffMembership");

const BONUS_METRICS = [
    "sales_achievement_pct",
    "net_sales",
    "new_contracts",
    "renewals",
    "pt_sessions_delivered",
    "pt_clients_active",
];
const BONUS_OPERATORS = [">=", ">", "="];
const BONUS_REWARDS = ["amount", "percent_of_base", "percent_of_metric"];

/** Scenario bonus: when `metric operator threshold` holds over the period, pay the reward. */
const bonusRuleSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 120 },
        appliesTo: {
            roles: [{ type: String, enum: STAFF_ROLES }],
            userIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
        },
        metric: { type: String, enum: BONUS_METRICS, required: true },
        operator: { type: String, enum: BONUS_OPERATORS, default: ">=" },
        threshold: { type: Number, required: true, min: 0 },
        reward: {
            type: { type: String, enum: BONUS_REWARDS, required: true },
            value: { type: Number, required: true, min: 0 },
        },
        // custom: measured from startDate to endDate and paid once, in the month of endDate.
        period: {
            type: { type: String, enum: ["monthly", "custom"], default: "monthly" },
            startDate: { type: String, default: null },
            endDate: { type: String, default: null },
        },
        active: { type: Boolean, default: true },
    },
    { timestamps: true }
);

bonusRuleSchema.plugin(tenantPlugin);
bonusRuleSchema.index({ tenantId: 1, active: 1 });

module.exports = mongoose.models.BonusRule || mongoose.model("BonusRule", bonusRuleSchema);
module.exports.BONUS_METRICS = BONUS_METRICS;
module.exports.BONUS_OPERATORS = BONUS_OPERATORS;
module.exports.BONUS_REWARDS = BONUS_REWARDS;

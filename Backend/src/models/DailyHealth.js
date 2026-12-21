const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * One day of a member's watch / phone health data, summed up on the phone from Apple Health or Health Connect
 * and sent by the member app after the member connects it (services/memberApp/health). Only the member sees it.
 * Raw samples never reach the server. `date` is the phone's local calendar day as "YYYY-MM-DD".
 */
const amount = (max) => ({ type: Number, min: 0, max, default: null });

const dailyHealthSchema = new mongoose.Schema(
    {
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
        steps: amount(200000),
        activeKcal: amount(20000),
        sleepMinutes: amount(1440),
        avgHeartRate: amount(300),
        restingHeartRate: amount(300),
        workouts: {
            type: [new mongoose.Schema({
                type: { type: String, required: true, maxlength: 60 },
                startAt: { type: Date, required: true },
                minutes: { type: Number, min: 0, max: 1440, required: true },
                kcal: amount(20000),
            }, { _id: false })],
            default: [],
        },
        // The apps the numbers came from ("Samsung Health").
        sources: { type: [{ type: String, maxlength: 60 }], default: [] },
        syncedAt: { type: Date, required: true },
    },
    { timestamps: true }
);

dailyHealthSchema.plugin(tenantPlugin);
dailyHealthSchema.index({ tenantId: 1, memberId: 1, date: 1 }, { unique: true });

module.exports = mongoose.models.DailyHealth || mongoose.model("DailyHealth", dailyHealthSchema);

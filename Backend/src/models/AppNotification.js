const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * A push notification staff wrote and sent to member app phones
 * (Management → App notifications). One document per send, kept as history.
 */
const AUDIENCES = ["all", "members", "active", "frozen", "expired", "guests"];
// Where a tap lands in the app: a bottom tab or a My activity inner tab.
const OPENS = ["home", "shop", "schedule", "packages", "bookings", "orders"];

const LIMITS = { title: 65, body: 240 };

const textPair = {
    title: { type: String, trim: true, maxlength: LIMITS.title, default: "" },
    body: { type: String, trim: true, maxlength: LIMITS.body, default: "" },
};

const appNotificationSchema = new mongoose.Schema(
    {
        en: { ...textPair },
        // Optional: phones using the app in Arabic get this version.
        ar: { ...textPair },
        audience: { type: String, enum: AUDIENCES, required: true },
        opens: { type: String, enum: OPENS, default: "home" },
        // "sending" while phones are still being sent to; the tracker polls until it changes.
        status: { type: String, enum: ["sending", "sent", "partial", "failed", "no_devices"], required: true },
        finishedAt: { type: Date, default: null },
        stats: {
            members: { type: Number, default: 0 },
            devices: { type: Number, default: 0 },
            delivered: { type: Number, default: 0 },
            failed: { type: Number, default: 0 },
        },
        sentBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        sentByName: { type: String, default: "", trim: true },
    },
    { timestamps: true }
);

appNotificationSchema.plugin(tenantPlugin);
appNotificationSchema.index({ tenantId: 1, createdAt: -1 });

module.exports = mongoose.models.AppNotification || mongoose.model("AppNotification", appNotificationSchema);
module.exports.AUDIENCES = AUDIENCES;
module.exports.OPENS = OPENS;
module.exports.LIMITS = LIMITS;

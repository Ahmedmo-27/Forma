const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * A phone signed in to the member app, for push notifications (FCM).
 *
 * `fid` is the Firebase Installation ID the app gets from FirebaseMessaging
 * register(); the server sends to it with firebase-admin's `{ fid }` target.
 * One phone holds one FID, so it belongs to one member at a time: signing in
 * as someone else (here or at another gym) moves it, see registerMemberDevice.
 *
 * The app re-registers on every launch, which bumps lastSeenAt. Phones not
 * seen for DEVICE_RETENTION_DAYS are dropped; FCM's "not registered" answers
 * drop dead ones sooner (services/push/memberPush.js).
 */
const RETENTION_DAYS = 120;

const memberDeviceSchema = new mongoose.Schema(
    {
        member: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        fid: { type: String, required: true, trim: true, maxlength: 512 },
        platform: { type: String, enum: ["android", "ios"], required: true },
        // Language the member uses in the app; pushes are written in it.
        locale: { type: String, enum: ["en", "ar"], default: "en" },
        lastSeenAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
);

memberDeviceSchema.plugin(tenantPlugin);
memberDeviceSchema.index({ tenantId: 1, fid: 1 }, { unique: true });
memberDeviceSchema.index({ tenantId: 1, member: 1 });
// Cross-gym lookup (runAsPlatform) when a phone signs in at another gym.
memberDeviceSchema.index({ fid: 1 });
memberDeviceSchema.index({ lastSeenAt: 1 }, { expireAfterSeconds: RETENTION_DAYS * 24 * 60 * 60 });

module.exports = mongoose.models.MemberDevice || mongoose.model("MemberDevice", memberDeviceSchema);
module.exports.RETENTION_DAYS = RETENTION_DAYS;

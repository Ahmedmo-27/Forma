const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { addRetentionTtlIndex } = require("./ttlRetention");

/**
 * One notification kept for one member: the app's News list.
 *
 * One row per member, also for a notification sent to a whole group: it records
 * who was in the group at send time, which a lookup at read time would lose.
 * Both languages are stored, so News follows the app's language.
 * `_id` is the order of the list and its page cursor.
 */
const text = { type: String, trim: true, default: "" };

const memberNewsSchema = new mongoose.Schema(
    {
        member: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        // The push kind ("package_active", ...) or "custom" for one the gym wrote.
        kind: { type: String, required: true },
        // Where a tap lands, and the ids that go with it: same values as the push data.
        section: { type: String, required: true },
        link: { type: mongoose.Schema.Types.Mixed, default: {} },
        en: { title: text, body: text },
        // Empty when the gym wrote no Arabic version.
        ar: { title: text, body: text },
        readAt: { type: Date, default: null },
    },
    { timestamps: true }
);

memberNewsSchema.plugin(tenantPlugin);
memberNewsSchema.index({ tenantId: 1, member: 1, _id: -1 });
memberNewsSchema.index({ tenantId: 1, member: 1, readAt: 1 });
addRetentionTtlIndex(memberNewsSchema, "MEMBER_NEWS_RETENTION_DAYS", 90);

module.exports = mongoose.models.MemberNews || mongoose.model("MemberNews", memberNewsSchema);

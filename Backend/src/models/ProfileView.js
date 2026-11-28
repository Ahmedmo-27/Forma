const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const profileViewSchema = new mongoose.Schema({
    member: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Member",
        required: true
    },
    viewedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    }
}, { timestamps: true });

const { addRetentionTtlIndex } = require("./ttlRetention");

profileViewSchema.plugin(tenantPlugin);
profileViewSchema.index({ tenantId: 1, member: 1, createdAt: -1 });
addRetentionTtlIndex(profileViewSchema, "PROFILE_VIEW_RETENTION_DAYS", 90);

try {
    module.exports = mongoose.model("ProfileView");
} catch (_) {
    module.exports = mongoose.model("ProfileView", profileViewSchema);
}

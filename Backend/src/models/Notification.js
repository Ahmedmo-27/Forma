const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const notificationSchema = new mongoose.Schema({
    recipient: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },
    type: {
        type: String,
        enum: [
            "member_assigned",
            "task_assigned",
            "package_exception_pending",
            "package_exception_resolved",
            "sales_rep_request_pending",
            "coach_rep_request_pending",
            "task_assignment_pending",
            "task_assignment_resolved",
            "maintenance_due",
            "staff_identity_resolved",
            // Platform / member payment-plan reminders (Phase 1+)
            "subscription_reminder",
            "subscription_overdue",
            "package_payment_overdue",
            // Coaching plans (docs/COACHING_PLANS_PLAN.md §C7)
            "coaching_measurement_logged",
            "coaching_inactive_client",
            // A member tapped "I'm interested in PT" in the app
            "pt_interest",
            // A PT client sent a form clip for their coach to watch
            "coaching_form_clip",
            // Sales pipeline
            "lead_followups_due",
        ],
        required: true,
    },
    title: {
        type: String,
        required: true,
    },
    message: {
        type: String,
        required: true,
    },
    member: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Member",
        required: false,
        default: null,
    },
    read: {
        type: Boolean,
        default: false,
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
    },
    metadata: {
        type: mongoose.Schema.Types.Mixed,
        default: null,
    },
    // Optional idempotency key. A second notification with the same
    // (tenantId, recipient, dedupeKey) is rejected by the unique index below,
    // which keeps scheduled reminders from repeating across runs and instances.
    dedupeKey: {
        type: String,
        default: undefined,
    },
}, { timestamps: true });

notificationSchema.plugin(tenantPlugin);
notificationSchema.index({ tenantId: 1, recipient: 1, read: 1, createdAt: -1 });
const { addRetentionTtlIndex } = require("./ttlRetention");

notificationSchema.index(
    { tenantId: 1, recipient: 1, dedupeKey: 1 },
    { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } }
);
addRetentionTtlIndex(notificationSchema, "NOTIFICATION_RETENTION_DAYS", 90);

module.exports = mongoose.models.Notification || mongoose.model("Notification", notificationSchema);

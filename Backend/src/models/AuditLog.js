const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * Durable audit trail for sensitive mutations (exceptions, freezes, package assign, staff).
 * ProfileView remains the dedicated trail for profile reads.
 */
const auditLogSchema = new mongoose.Schema({
    action: {
        type: String,
        required: true,
        enum: [
            "package_exception_created",
            "package_exception_accepted",
            "package_exception_rejected",
            "package_assigned",
            "subscription_updated",
            "package_refunded",
            "package_cancelled",
            "pt_refunded",
            "member_frozen",
            "member_created",
            "member_location_linked",
            "staff_created",
            "staff_invite_resent",
            "staff_password_reset",
            "staff_password_changed",
            "sales_abilities_updated",
            "upload_accessed",
            "phone_privacy_updated",
            "whatsapp_template_sent",
            "whatsapp_message_sent",
            "whatsapp_qr_sent",
            "member_portal_access_created",
            "member_portal_password_reset",
            "member_portal_access_revoked",
            "member_app_settings_updated",
            "member_app_online_verified",
            "member_app_payment_refunded",
            "member_app_order_cancelled",
            "member_app_booking_cancelled",
            "member_app_request_approved",
            "member_app_request_denied",
            "platform_impersonation",
            "platform_staff_access_updated",
            "platform_staff_updated",
            "platform_staff_created",
            "platform_staff_invite_resent",
            "platform_staff_deleted",
            "platform_staff_locked",
            "platform_staff_suspended",
            "platform_staff_unlocked",
            "platform_staff_unsuspended",
            "platform_role_access_updated",
            "platform_location_created",
            "platform_location_updated",
            "platform_location_deleted",
            "tenant_status_updated",
            "plan_updated",
            "lifetime_purchased",
            "lifetime_upgraded",
            "lifetime_granted",
            "lifetime_revoked",
            "lifetime_price_changed",
            "entitlement_policy_updated",
            "bi_exported",
            "excel_exported",
            "migration_imported",
            "subscription_review_accepted",
            "subscription_review_denied",
            "platform_analytics_exported",
            "location_created",
            "location_updated",
            "location_deleted",
            "role_access_updated",
            "role_changed",
            "access_updated",
            "user_area_access_updated",
            "staff_mobile_updated",
            "member_photo_uploaded",
            "member_photo_deleted",
            "package_transferred",
            "platform_user_created",
            "platform_user_updated",
            "platform_user_deleted",
            "plan_archived",
            "tenant_type_created",
            "tenant_type_updated",
            "tenant_type_archived",
            "maintenance_mode_toggled",
            "tenant_purged",
            "tenant_billing_profile_updated",
            "tenant_marked_past_due",
            "tenant_dunning_suspended",
            "feature_rollout_updated",
            "contract_signed",
            "sale_created",
            "sale_refunded",
            "product_created",
            "product_updated",
            "stock_adjusted",
            "vendor_created",
            "vendor_updated",
            "vendor_payout_created",
            "vendor_payout_settled",
        ],
    },
    // "platform" rows record console actions that have no single gym (operators, plans, purges).
    scope: { type: String, enum: ["tenant", "platform"], default: "tenant" },
    tenantId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Tenant",
        default: null,
        required: function () {
            return this.scope !== "platform";
        },
    },
    actor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },
    actorRole: { type: String, default: null },
    targetType: {
        type: String,
        enum: ["member", "user", "package_exception", "upload", "tenant", "plan", "tenant_type", "location", "sale", "product", "vendor", "other"],
        default: "other",
    },
    targetId: { type: String, default: null },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    ip: { type: String, default: null },
    requestId: { type: String, default: null },
}, { timestamps: true });

auditLogSchema.plugin(tenantPlugin);
auditLogSchema.index({ tenantId: 1, createdAt: -1 });
auditLogSchema.index({ tenantId: 1, action: 1, createdAt: -1 });
auditLogSchema.index({ tenantId: 1, actor: 1, action: 1, createdAt: -1 });
auditLogSchema.index({ tenantId: 1, targetId: 1, createdAt: -1 });
auditLogSchema.index({ scope: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.models.AuditLog || mongoose.model("AuditLog", auditLogSchema);

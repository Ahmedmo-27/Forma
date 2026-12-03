import platformClient from "./client";

// ==========================================
// 1. Authentication
// ==========================================
export const apiLogin = (data, signal) =>
  platformClient.post("/auth/login", data, { signal });

export const apiGetMe = (signal) =>
  platformClient.get("/auth/me", { signal, skipGlobalError: true });

// ==========================================
// 2. Platform Operators & Users
// ==========================================
export const apiGetPlatformUsers = (params, signal) =>
  platformClient.get("/users", {
    params: params instanceof AbortSignal ? undefined : params,
    signal: params instanceof AbortSignal ? params : signal,
  });

export const apiCreatePlatformUser = (data, signal) =>
  platformClient.post("/users", data, { signal });

export const apiUpdatePlatformUser = (id, data, signal) =>
  platformClient.patch(`/users/${id}`, data, { signal });

export const apiDeletePlatformUser = (id, data, signal) =>
  platformClient.delete(`/users/${id}`, { data, signal });

export const apiRevokeUserSessions = (id, signal) =>
  platformClient.post(`/users/${id}/revoke-sessions`, {}, { signal });

// ==========================================
// 3. Tenants (Subscribers)
// ==========================================
export const apiGetTenants = (params, signal) =>
  platformClient.get("/tenants", { params, signal });

export const apiGetTenantDetail = (id, signal) =>
  platformClient.get(`/tenants/${id}`, { signal });

export const apiListTenantStaff = (id, signal) =>
  platformClient.get(`/tenants/${id}/staff`, { signal });

export const apiCreateTenantStaff = (id, data, signal) =>
  platformClient.post(`/tenants/${id}/staff`, data, { signal });

export const apiResendTenantStaffInvite = (id, userId, signal) =>
  platformClient.post(`/tenants/${id}/staff/${userId}/resend-invite`, {}, { signal });

export const apiGetTenantStaffAccess = (id, userId, signal) =>
  platformClient.get(`/tenants/${id}/staff/${userId}/access`, { signal });

export const apiUpdateTenantStaff = (id, userId, data, signal) =>
  platformClient.patch(`/tenants/${id}/staff/${userId}`, data, { signal });

export const apiUpdateTenantStaffAccess = (id, userId, features, signal) =>
  platformClient.put(`/tenants/${id}/staff/${userId}/access`, { features }, { signal });

export const apiDeleteTenantStaff = (id, userId, signal) =>
  platformClient.delete(`/tenants/${id}/staff/${userId}`, { signal });

export const apiLockTenantStaff = (id, userId, data, signal) =>
  platformClient.patch(`/tenants/${id}/staff/${userId}/lock`, data || {}, { signal });

export const apiSuspendTenantStaff = (id, userId, data, signal) =>
  platformClient.patch(`/tenants/${id}/staff/${userId}/suspend`, data || {}, { signal });

export const apiUnlockTenantStaff = (id, userId, signal) =>
  platformClient.patch(`/tenants/${id}/staff/${userId}/unlock`, {}, { signal });

export const apiGetTenantRoleAccess = (id, signal) =>
  platformClient.get(`/tenants/${id}/role-access`, { signal });

export const apiUpdateTenantRoleAccess = (id, role, data, signal) =>
  platformClient.put(`/tenants/${id}/role-access/${encodeURIComponent(role)}`, data, { signal });

export const apiListTenantLocations = (id, signal) =>
  platformClient.get(`/tenants/${id}/locations`, { signal });

export const apiCreateTenantLocation = (id, data, signal) =>
  platformClient.post(`/tenants/${id}/locations`, data, { signal });

export const apiUpdateTenantLocation = (id, locationId, data, signal) =>
  platformClient.patch(`/tenants/${id}/locations/${locationId}`, data, { signal });

export const apiDeleteTenantLocation = (id, locationId, signal) =>
  platformClient.delete(`/tenants/${id}/locations/${locationId}`, { signal });

export const apiOnboardTenant = (data, signal) =>
  platformClient.post("/tenants", data, { signal });

export const apiUpdateTenantName = (id, name, signal) =>
  platformClient.patch(`/tenants/${id}/name`, { name }, { signal });

export const apiUpdateTenantPurpose = (id, purpose, signal) =>
  platformClient.patch(`/tenants/${id}/purpose`, { purpose }, { signal });

export const apiUpdateTenantGymMode = (id, gymMode, signal) =>
  platformClient.patch(`/tenants/${id}/gym-mode`, { gymMode }, { signal });

export const apiUpdateTenantBilling = (id, data, signal) =>
  platformClient.patch(`/tenants/${id}/billing`, data, { signal });

export const apiUpdateTenantLifecycle = (id, data, signal) =>
  platformClient.patch(`/tenants/${id}/lifecycle`, data, { signal });

export const apiAddTenantNote = (id, data, signal) =>
  platformClient.post(`/tenants/${id}/notes`, data, { signal });

export const apiDeleteTenantNote = (id, noteId, signal) =>
  platformClient.delete(`/tenants/${id}/notes/${noteId}`, { signal });

export const apiUpdateTenantTags = (id, data, signal) =>
  platformClient.patch(`/tenants/${id}/tags`, data, { signal });

export const apiBulkTenantActions = (data, signal) =>
  platformClient.post("/tenants/bulk", data, { signal });

export const apiPurgeTenant = (id, data, signal) =>
  platformClient.delete(`/tenants/${id}/purge`, { data, signal });

// ==========================================
// 4. Plans & Feature Catalog
// ==========================================
export const apiGetFeatures = (signal) =>
  platformClient.get("/features", { signal });

export const apiGetRoles = (signal) =>
  platformClient.get("/roles", { signal });

export const apiCreateFeature = (data, signal) =>
  platformClient.post("/features", data, { signal });

export const apiUpdateFeature = (id, data, signal) =>
  platformClient.patch(`/features/${id}`, data, { signal });

export const apiGetPlans = (signal) =>
  platformClient.get("/plans", { signal });

export const apiCreatePlan = (data, signal) =>
  platformClient.post("/plans", data, { signal });

export const apiUpdatePlan = (id, data, signal) =>
  platformClient.patch(`/plans/${id}`, data, { signal });

export const apiGetPlanImpactPreview = (id, data, signal) =>
  platformClient.post(`/plans/${id}/impact-preview`, data, { signal });

export const apiArchivePlan = (id, data, signal) =>
  platformClient.post(`/plans/${id}/archive`, data, { signal });

// ==========================================
// 4b. Tenant Types (replaces plan tiers)
// ==========================================
export const apiGetTenantTypes = (signal) =>
  platformClient.get("/tenant-types", { signal });

export const apiGetTenantType = (id, signal) =>
  platformClient.get(`/tenant-types/${id}`, { signal });

export const apiGetTenantTypeAccessCatalog = (signal) =>
  platformClient.get("/tenant-types/access-catalog", { signal });

export const apiCreateTenantType = (data, signal) =>
  platformClient.post("/tenant-types", data, { signal });

export const apiUpdateTenantType = (id, data, signal) =>
  platformClient.patch(`/tenant-types/${id}`, data, { signal });

export const apiGetTenantTypeImpactPreview = (id, data, signal) =>
  platformClient.post(`/tenant-types/${id}/impact-preview`, data, { signal });

export const apiArchiveTenantType = (id, data, signal) =>
  platformClient.post(`/tenant-types/${id}/archive`, data || {}, { signal });

// ==========================================
// 5. Pricing & Promotions
// ==========================================
export const apiGetPrices = (signal) =>
  platformClient.get("/prices", { signal });
export const apiGetPlanPrices = apiGetPrices;

export const apiCreatePrice = (data, signal) =>
  platformClient.post("/prices", data, { signal });
export const apiCreatePlanPrice = apiCreatePrice;

export const apiUpdatePrice = (id, data, signal) =>
  platformClient.patch(`/prices/${id}`, data, { signal });
export const apiUpdatePlanPrice = apiUpdatePrice;

export const apiTogglePriceSales = (id, signal) =>
  platformClient.post(`/prices/${id}/toggle-sales`, {}, { signal });
export const apiTogglePlanPriceSales = apiTogglePriceSales;

export const apiGetCoupons = (params, signal) =>
  platformClient.get("/coupons", {
    params: params instanceof AbortSignal ? undefined : params,
    signal: params instanceof AbortSignal ? params : signal,
  });

export const apiCreateCoupon = (data, signal) =>
  platformClient.post("/coupons", data, { signal });

export const apiUpdateCoupon = (id, data, signal) =>
  platformClient.patch(`/coupons/${id}`, data, { signal });

export const apiDeleteCoupon = (id, signal) =>
  platformClient.delete(`/coupons/${id}`, { signal });

// ==========================================
// 6. Billing & Payments Operations
// ==========================================
export const apiGetPendingPayments = (params, signal) =>
  platformClient.get("/billing/payments", { params, signal });

export const apiConfirmPayment = (id, data, signal) =>
  platformClient.post(`/billing/payments/${id}/confirm`, data, { signal });

export const apiRejectPayment = (id, data, signal) =>
  platformClient.post(`/billing/payments/${id}/reject`, data, { signal });

export const apiRecordManualPayment = (data, signal) =>
  platformClient.post("/billing/payments", data, { signal });

// ==========================================
// 6b. Feature trial requests
// ==========================================
export const apiGetFeatureTrials = (params, signal) =>
  platformClient.get("/feature-trials", { params, signal });

export const apiGrantTenantFeatureTrial = (tenantId, data, signal) =>
  platformClient.post(`/tenants/${tenantId}/feature-trials`, data, { signal });

export const apiApproveFeatureTrial = (id, data, signal) =>
  platformClient.post(`/feature-trials/${id}/approve`, data, { signal });

export const apiRejectFeatureTrial = (id, data, signal) =>
  platformClient.post(`/feature-trials/${id}/reject`, data, { signal });

// ==========================================
// 6c. Cross-tenant staff identity requests
// ==========================================
export const apiGetStaffIdentityRequests = (params, signal) =>
  platformClient.get("/staff-identity-requests", { params, signal });

export const apiApproveStaffIdentityDual = (id, data, signal) =>
  platformClient.post(`/staff-identity-requests/${id}/dual`, data || {}, { signal });

export const apiApproveStaffIdentityTransfer = (id, data, signal) =>
  platformClient.post(`/staff-identity-requests/${id}/transfer`, data || {}, { signal });

export const apiRejectStaffIdentity = (id, data, signal) =>
  platformClient.post(`/staff-identity-requests/${id}/reject`, data || {}, { signal });

export const apiGetInvoices = (params, signal) =>
  platformClient.get("/billing/invoices", { params, signal });

export const apiDownloadInvoice = (id, signal) =>
  platformClient.get(`/billing/invoices/${id}/download`, { signal, responseType: "blob" });

export const apiProcessRefund = (data, signal) =>
  platformClient.post("/billing/refunds", data, { signal });

export const apiIssueManualGrant = (data, signal) =>
  platformClient.post("/billing/grants", data, { signal });

export const apiGetLedger = (params, signal) =>
  platformClient.get("/billing/ledger", { params, signal });
export const apiGetLedgerEvents = apiGetLedger;

export const apiExportLedgerUrl = "/api/platform/billing/ledger/export";

// ==========================================
// 7. Business Analytics & Snapshots
// ==========================================
export const apiGetAnalyticsOverview = (signal) =>
  platformClient.get("/analytics/overview", { signal });

export const apiGetAnalyticsSnapshots = (params, signal) =>
  platformClient.get("/analytics/snapshots", { params, signal });

export const apiGetHealthDetails = (signal) =>
  platformClient.get("/analytics/health-details", { signal });

export const apiGetAtRiskQueue = (params, signal) =>
  platformClient.get("/analytics/at-risk", { params, signal });

export const apiGetCostInsights = (signal) =>
  platformClient.get("/analytics/cost-insights", { signal });

export const apiComputeSnapshotNow = (signal) =>
  platformClient.post("/analytics/snapshots/compute", {}, {
    signal: signal instanceof AbortSignal ? signal : undefined,
  });
export const apiTriggerSnapshotCompute = apiComputeSnapshotNow;

export const apiExportAnalyticsCsvUrl = "/api/platform/analytics/export";

// ==========================================
// 8. Support, Impersonation & Export
// ==========================================
export const apiCreateImpersonationSession = (data, signal) =>
  platformClient.post("/support/impersonate", data, { signal });

export const apiExportTenantData = (id, signal) =>
  platformClient.get(`/support/tenants/${id}/export`, { signal });

// ==========================================
// 9. Announcements
// ==========================================
export const apiGetAnnouncements = (params, signal) =>
  platformClient.get("/announcements", {
    params: params instanceof AbortSignal ? undefined : params,
    signal: params instanceof AbortSignal ? params : signal,
  });

export const apiCreateAnnouncement = (data, signal) =>
  platformClient.post("/announcements", data, { signal });

export const apiUpdateAnnouncement = (id, data, signal) =>
  platformClient.patch(`/announcements/${id}`, data, { signal });

export const apiDeleteAnnouncement = (id, signal) =>
  platformClient.delete(`/announcements/${id}`, { signal });

export const apiGetCampaigns = (params, signal) =>
  platformClient.get("/campaigns", { params, signal });

export const apiGetCampaignTemplates = (signal) =>
  platformClient.get("/campaigns/templates", { signal });

export const apiGetCampaignAudience = (params, signal) =>
  platformClient.get("/campaigns/audience", { params, signal });

export const apiSendCampaign = (data, signal) =>
  platformClient.post("/campaigns", data, { signal });

// ==========================================
// 10. Audit Logs & System Health
// ==========================================
export const apiGetAuditLogs = (params, signal) =>
  platformClient.get("/audit", { params, signal });

// ==========================================
// 11. Security Forensics & Threat Journeys
// ==========================================
export const apiGetThreatJourneys = (params, signal) =>
  platformClient.get("/security/journeys", { params, signal });

export const apiGetThreatJourneyTimeline = (id, signal) =>
  platformClient.get(`/security/journeys/${id}/timeline`, { signal });

export const apiGetThreatStats = (signal) =>
  platformClient.get("/security/stats", { signal });

export const apiBlockThreatIp = (data) =>
  platformClient.post("/security/block-ip", data);

export const apiUnblockThreatIp = (data) =>
  platformClient.post("/security/unblock-ip", data);

export const apiUpdateThreatStatus = (id, data) =>
  platformClient.patch(`/security/journeys/${id}/status`, data);

export const apiGetSystemHealth = (signal) =>
  platformClient.get("/system/health", { signal });

export const apiGetBackendLogs = (params, signal) =>
  platformClient.get("/system/logs/backend", { params, signal, skipGlobalError: true });

export const apiGetFrontendLogs = (params, signal) =>
  platformClient.get("/system/logs/frontend", { params, signal, skipGlobalError: true });

export const apiToggleMaintenanceMode = (data, signal) =>
  platformClient.post("/system/maintenance", data, { signal });

export const apiTogglePublicSite = (data, signal) =>
  platformClient.post("/system/public-site", data, { signal });

export const apiUpdatePlatformSetting = (key, data, signal) =>
  platformClient.patch(`/system/settings/${key}`, data, { signal });
export const apiUpdateSystemSetting = apiUpdatePlatformSetting;

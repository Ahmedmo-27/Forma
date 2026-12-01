import { Routes, Route, Navigate } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { platformQueryClient } from "../lib/api/queryClient";
import { PlatformThemeProvider } from "../lib/theme/ThemeContext";
import { PlatformAuthProvider, usePlatformAuth } from "../lib/auth/AuthContext";
import { PermissionProvider } from "../lib/auth/PermissionContext";
import { PlatformShell } from "../shell/PlatformShell";
import { PlatformToaster } from "../ui/Toast";
import LoginPage from "../features/auth/LoginPage";
import DashboardPage from "../features/dashboard/DashboardPage";
import TenantsListPage from "../features/tenants/TenantsListPage";
import TenantDetailPage from "../features/tenants/TenantDetailPage";
import PlansFeaturesPage from "../features/plans/PlansFeaturesPage";
import TenantTypesPage from "../features/tenantTypes/TenantTypesPage";
import PricingCouponsPage from "../features/pricing/PricingCouponsPage";
import PaymentsInvoicesPage from "../features/billing/PaymentsInvoicesPage";
import LedgerPage from "../features/billing/LedgerPage";
import UsagePage from "../features/usage/UsagePage";
import AtRiskPage from "../features/retention/AtRiskPage";
import SupportPage from "../features/support/SupportPage";
import AnnouncementsPage from "../features/announcements/AnnouncementsPage";
import CampaignsPage from "../features/campaigns/CampaignsPage";
import AuditPage from "../features/audit/AuditPage";
import ThreatJourneysPage from "../features/security/ThreatJourneysPage";
import UsersPage from "../features/users/UsersPage";
import HealthSettingsPage from "../features/system/HealthSettingsPage";
import LogsPage from "../features/system/LogsPage";
import DesignSystemPage from "../features/design-system/DesignSystemPage";
import FeatureTrialsPage from "../features/trials/FeatureTrialsPage";
import StaffIdentityPage from "../features/staffIdentity/StaffIdentityPage";

function ProtectedShellRoute() {
  const { isAuthenticated, loading } = usePlatformAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--platform-canvas)] text-xs text-[var(--platform-text-muted)]">
        Verifying platform operator session...
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/platform/login" replace />;
  }

  return <PlatformShell />;
}

export default function PlatformConsoleApp() {
  return (
    <QueryClientProvider client={platformQueryClient}>
      <PlatformThemeProvider>
        <PlatformAuthProvider>
          <PermissionProvider>
            {/* Available on login + console so welcome/error toasts always have a host */}
            <PlatformToaster />
            <Routes>
              {/* Public Authentication Route */}
              <Route path="login" element={<LoginPage />} />

              {/* Protected Platform Console Routes */}
              <Route element={<ProtectedShellRoute />}>
                <Route index element={<Navigate to="/platform/dashboard" replace />} />
                <Route path="dashboard" element={<DashboardPage />} />
                <Route path="_design" element={<DesignSystemPage />} />

                {/* Stubs that render the living design system until each page is reviewable in Phase 4 */}
                <Route path="tenants" element={<TenantsListPage />} />
                <Route path="tenants/:id" element={<TenantDetailPage />} />
                <Route path="plans-features" element={<PlansFeaturesPage />} />
                <Route path="tenant-types" element={<TenantTypesPage />} />
                <Route path="pricing-coupons" element={<PricingCouponsPage />} />
                <Route path="payments-invoices" element={<PaymentsInvoicesPage />} />
                <Route path="feature-trials" element={<FeatureTrialsPage />} />
                <Route path="staff-identity" element={<StaffIdentityPage />} />
                <Route path="ledger" element={<LedgerPage />} />
                <Route path="usage" element={<UsagePage />} />
                <Route path="at-risk" element={<AtRiskPage />} />
                <Route path="support" element={<SupportPage />} />
                <Route path="announcements" element={<AnnouncementsPage />} />
                <Route path="campaigns" element={<CampaignsPage />} />
                <Route path="audit" element={<AuditPage />} />
                <Route path="threat-journeys" element={<ThreatJourneysPage />} />
                <Route path="users" element={<UsersPage />} />
                <Route path="health" element={<HealthSettingsPage />} />
                <Route path="logs" element={<LogsPage />} />

                <Route path="plans" element={<Navigate to="/platform/plans-features" replace />} />
                <Route path="pricing" element={<Navigate to="/platform/pricing-coupons" replace />} />
                <Route path="*" element={<Navigate to="/platform/dashboard" replace />} />
              </Route>
            </Routes>
          </PermissionProvider>
        </PlatformAuthProvider>
      </PlatformThemeProvider>
    </QueryClientProvider>
  );
}

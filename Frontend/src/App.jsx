import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import DirectionalToaster from './components/DirectionalToaster';
import { AuthProvider, useAuth } from './context/AuthContext';
import { TenantProvider, useTenant } from './context/TenantContext';
import { LocationProvider } from './context/LocationContext';
import LanguageProvider from './i18n/LanguageProvider';
import { WalkthroughProvider } from './tutorials/walkthrough-context';
import WalkthroughOverlay from './components/tutorials/WalkthroughOverlay';
import HelpScenariosDialog from './components/tutorials/HelpScenariosDialog';
import FeatureGate from './components/FeatureGate';
import WorkspaceBoot from './components/WorkspaceBoot';
import ErrorBoundary from './components/errors/ErrorBoundary';
import GlobalErrorContainer from './components/errors/GlobalErrorContainer';
import { isMarketingHost, shouldHardRedirectToApp } from './marketing/host';
import { MarketingBootScreen, MarketingPageSkeleton } from './marketing/components/MarketingSkeleton';
import { canEnterRoute, homePath } from './lib/routeAccess';
import { routeFeatureAllowed } from './lib/canSeeRoute';
import { TENANT_GUARDS } from './lib/tenantGuards';

const MarketingLayout = lazy(() => import('./marketing/layout/MarketingLayout'));
const MarketingHomePage = lazy(() => import('./marketing/pages/HomePage'));
const MarketingPlansPage = lazy(() => import('./marketing/pages/PlansPage'));
const MarketingGetStartedPage = lazy(() => import('./marketing/pages/GetStartedPage'));
const MarketingWhyFormaPage = lazy(() => import('./marketing/pages/WhyFormaPage'));
const MarketingSolutionPage = lazy(() => import('./marketing/pages/SolutionPage'));
const MarketingTechnologyPage = lazy(() => import('./marketing/pages/TechnologyPage'));
const MarketingFaqPage = lazy(() => import('./marketing/pages/FaqPage'));
const MarketingPolicyPage = lazy(() => import('./marketing/pages/PolicyPage'));
const PublicSiteGate = lazy(() => import('./marketing/PublicSiteGate'));
const RedirectToApp = lazy(() => import('./marketing/RedirectToApp'));

import Login          from './pages/Login';
import SetupPassword  from './pages/SetupPassword';
import ForgotPassword from './pages/ForgotPassword';
const ChangePasswordRequired = lazy(() => import('./pages/ChangePasswordRequired'));
const MemberLogin = lazy(() => import('./pages/memberPortal/MemberLogin'));
const MemberPortal = lazy(() => import('./pages/memberPortal/MemberPortal'));
const Members = lazy(() => import('./pages/Members'));
const Tasks = lazy(() => import('./pages/Tasks'));
const AssigningTasksPage = lazy(() => import('./pages/tasks/AssigningTasksPage'));
const TaskAssignmentRequestsPage = lazy(() => import('./pages/tasks/TaskAssignmentRequestsPage'));
const AssignedTasksPage = lazy(() => import('./pages/tasks/AssignedTasksPage'));
const TaskFilterPage = lazy(() => import('./pages/tasks/TaskFilterPage'));
const TaskFilterResultsPage = lazy(() => import('./pages/tasks/TaskFilterResultsPage'));
const MemberProfile = lazy(() => import('./pages/member/MemberProfile'));
const SalesDashboard = lazy(() => import('./pages/sales/SalesDashboard'));
const SalesMembers = lazy(() => import('./pages/sales/SalesMembers'));
const SalesExpiring = lazy(() => import('./pages/sales/SalesExpiring'));
const SalesPipeline = lazy(() => import('./pages/sales/SalesPipeline'));
const SalesRequests = lazy(() => import('./pages/sales/SalesRequests'));
const SalesTeam = lazy(() => import('./pages/sales/SalesTeam'));
const SalesPersonProfile = lazy(() => import('./pages/sales/SalesPersonProfile'));
const ReceptionistProfile = lazy(() => import('./pages/sales/ReceptionistProfile'));
const ManageStaff = lazy(() => import('./pages/sales/ManageStaff'));
const ManagePackages = lazy(() => import('./pages/sales/ManagePackages'));
const ManageSessions = lazy(() => import('./pages/sales/ManageSessions'));
const ManageSessionCategories = lazy(() => import('./pages/sales/ManageSessionCategories'));
const SessionSchedule = lazy(() => import('./pages/sales/SessionSchedule'));
const DropInPricing = lazy(() => import('./pages/sales/DropInPricing'));
const DropIns = lazy(() => import('./pages/sales/DropIns'));
const AppInbox = lazy(() => import('./pages/appInbox/AppInbox'));
const AppNotifications = lazy(() => import('./pages/appNotifications/AppNotifications'));
const ManageWhatsAppTemplates = lazy(() => import('./pages/sales/ManageWhatsAppTemplates'));
const ConnectWhatsApp = lazy(() => import('./pages/account/ConnectWhatsApp'));
const ConnectChannels = lazy(() => import('./pages/account/ConnectChannels'));
const Inbox = lazy(() => import('./pages/inbox/Inbox'));
const TargetDashboard = lazy(() => import('./pages/sales/TargetDashboard'));
const SalesSubscriptions = lazy(() => import('./pages/sales/SalesSubscriptions'));
const SalesCallCenter = lazy(() => import('./pages/sales/SalesCallCenter'));
const PackageRequests = lazy(() => import('./pages/accounting/PackageRequests'));
const ContractHistory = lazy(() => import('./pages/accounting/ContractHistory'));
const CoachDashboard = lazy(() => import('./pages/coach/CoachDashboard'));
const CoachMembers = lazy(() => import('./pages/coach/CoachMembers'));
const CoachCheckin = lazy(() => import('./pages/coach/CoachCheckin'));
const CoachClasses = lazy(() => import('./pages/coach/CoachClasses'));
const CoachStaff = lazy(() => import('./pages/coach/CoachStaff'));
const CoachTransfers = lazy(() => import('./pages/coach/CoachTransfers'));
const CoachFoods = lazy(() => import('./pages/coach/CoachFoods'));
const CoachExercises = lazy(() => import('./pages/coach/CoachExercises'));
const CoachClients = lazy(() => import('./pages/coach/CoachClients'));
const CoachAdherence = lazy(() => import('./pages/coach/CoachAdherence'));
const PtInApp = lazy(() => import('./pages/coach/PtInApp'));
const PtTimes = lazy(() => import('./pages/coach/PtTimes'));
const WorkoutPlanBuilder = lazy(() => import('./pages/coach/plans/WorkoutPlanBuilder'));
const NutritionPlanBuilder = lazy(() => import('./pages/coach/plans/NutritionPlanBuilder'));
const CoachTargets = lazy(() => import('./pages/coach/CoachTargets'));
const CoachProfile = lazy(() => import('./pages/coach/CoachProfile'));
const AccountantDashboard = lazy(() => import('./pages/accounting/AccountantDashboard'));
const OwnerDashboard = lazy(() => import('./pages/owner/OwnerDashboard'));
const OwnerTeams = lazy(() => import('./pages/owner/OwnerTeams'));
const OwnerUserProfile = lazy(() => import('./pages/owner/OwnerUserProfile'));
const TenantSettings = lazy(() => import('./pages/owner/TenantSettings'));
const RoleAccess = lazy(() => import('./pages/owner/RoleAccess'));
const CheckIn = lazy(() => import('./pages/CheckIn'));
const CallCenter = lazy(() => import('./pages/sales/CallCenter'));
const ImportMembers = lazy(() => import('./pages/sales/ImportMembers'));
const MigrateReview = lazy(() => import('./pages/sales/MigrateReview'));
const ReceptionContacts = lazy(() => import('./pages/ReceptionContacts'));
const Reports = lazy(() => import('./pages/Reports'));
const Management = lazy(() => import('./pages/Management'));
const AccessControl = lazy(() => import('./pages/management/AccessControl'));
const QuickTransfer = lazy(() => import('./pages/management/QuickTransfer'));
const MaintenancePage = lazy(() => import('./pages/maintenance/MaintenancePage'));
const PayrollPage = lazy(() => import('./pages/payroll/PayrollPage'));
const StaffAttendancePage = lazy(() => import('./pages/payroll/StaffAttendancePage'));
const MyPayPage = lazy(() => import('./pages/payroll/MyPayPage'));
const RetailPosPage = lazy(() => import('./pages/retail/RetailPosPage'));
const RetailSalesPage = lazy(() => import('./pages/retail/RetailSalesPage'));
const RetailProductsPage = lazy(() => import('./pages/retail/RetailProductsPage'));
const RetailVendorsPage = lazy(() => import('./pages/retail/RetailVendorsPage'));
const RetailReportsPage = lazy(() => import('./pages/retail/RetailReportsPage'));
const GuestMembers = lazy(() => import('./pages/reports/GuestMembers'));
const PtReport = lazy(() => import('./pages/reports/PtReport'));
const ExpiredMembers = lazy(() => import('./pages/reports/ExpiredMembers'));
const ImportedMembers = lazy(() => import('./pages/reports/ImportedMembers'));
const ExecutiveSummary = lazy(() => import('./pages/reports/ExecutiveSummary'));
const AnalyticsHome = lazy(() => import('./pages/bi/AnalyticsHome'));
const ChurnReport = lazy(() => import('./pages/reports/ChurnReport'));
const ForecastReport = lazy(() => import('./pages/reports/ForecastReport'));
const CohortReport = lazy(() => import('./pages/reports/CohortReport'));
const AttendanceReport = lazy(() => import('./pages/reports/AttendanceReport'));
const FunnelReport = lazy(() => import('./pages/reports/FunnelReport'));
import NotFound       from './pages/NotFound';

// ── Platform Console Subsystem (Rebuilt from Scratch, Zero Tenant Context) ────
const PlatformApp = lazy(() => import('./platform/routes/PlatformRoutes'));

const PAGES = {
  ConnectWhatsApp,
  ConnectChannels,
  Inbox,
  Members,
  Tasks,
  AssigningTasksPage,
  TaskAssignmentRequestsPage,
  TaskFilterPage,
  TaskFilterResultsPage,
  AssignedTasksPage,
  MemberProfile,
  CheckIn,
  SalesDashboard,
  SalesMembers,
  SalesExpiring,
  SalesPipeline,
  SalesRequests,
  SalesTeam,
  ReceptionistProfile,
  SalesPersonProfile,
  CallCenter,
  ManageStaff,
  ManagePackages,
  ManageSessions,
  ManageSessionCategories,
  SessionSchedule,
  DropInPricing,
  DropIns,
  AppInbox,
  AppNotifications,
  ManageWhatsAppTemplates,
  TargetDashboard,
  SalesSubscriptions,
  SalesCallCenter,
  ImportMembers,
  MigrateReview,
  AccountantDashboard,
  PackageRequests,
  ContractHistory,
  CoachDashboard,
  CoachMembers,
  CoachCheckin,
  CoachClasses,
  AttendanceReport,
  CoachStaff,
  CoachTargets,
  CoachProfile,
  CoachTransfers,
  CoachFoods,
  CoachExercises,
  CoachClients,
  CoachAdherence,
  PtInApp,
  PtTimes,
  WorkoutPlanBuilder,
  NutritionPlanBuilder,
  ReceptionContacts,
  OwnerDashboard,
  OwnerTeams,
  OwnerUserProfile,
  TenantSettings,
  RoleAccess,
  Management,
  AccessControl,
  QuickTransfer,
  MaintenancePage,
  PayrollPage,
  StaffAttendancePage,
  MyPayPage,
  RetailPosPage,
  RetailSalesPage,
  RetailProductsPage,
  RetailVendorsPage,
  RetailReportsPage,
  AnalyticsHome,
  Reports,
  ExecutiveSummary,
  ChurnReport,
  ForecastReport,
  CohortReport,
  FunnelReport,
  GuestMembers,
  ExpiredMembers,
  PtReport,
  ImportedMembers,
};

function PrivateRoute({ children, roles, feature, access }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  // A manager set this password: the person must pick their own before using the app.
  if (user.mustChangePassword && !user.isImpersonation) return <ChangePasswordRequired />;
  if (!canEnterRoute(user, { roles, access })) return <Navigate to="/" replace />;
  if (feature) {
    return <FeatureGate feature={feature}>{children}</FeatureGate>;
  }
  return children;
}

function RootRedirect() {
  const { user } = useAuth();
  const { hasFeature } = useTenant();
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={homePath(user, (path) => routeFeatureAllowed(hasFeature, path))} replace />;
}

// ── Tenant Router ─────────────────────────────────────────────────────────────
function TenantAppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route path="/login" element={<Login />} />
      <Route path="/auth/setup-password" element={<SetupPassword />} />
      <Route path="/auth/forgot-password" element={<ForgotPassword />} />
      {TENANT_GUARDS.map((guard) => {
        const Page = PAGES[guard.page];
        return (
          <Route
            key={guard.path}
            path={guard.path}
            element={
              <PrivateRoute roles={guard.roles} feature={guard.feature} access={guard.access}>
                <Page />
              </PrivateRoute>
            }
          />
        );
      })}
      <Route path="/sales/transfer" element={<Navigate to="/tasks" replace />} />
      <Route path="/coach/transfer" element={<Navigate to="/tasks" replace />} />
      <Route path="/accounting/exceptions" element={<Navigate to="/accounting/package-requests" replace />} />
      <Route path="/settings" element={<Navigate to="/owner/settings" replace />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

function MarketingFallback({ variant }) {
  if (variant) return <MarketingPageSkeleton variant={variant} />;
  return <MarketingBootScreen />;
}

/** Auth pages must work on www and app (local VITE_SITE=www included). */
function AuthShell({ children }) {
  return (
    <AuthProvider>
      <TenantProvider>
        <LocationProvider>
          <LanguageProvider>
            <Suspense fallback={<WorkspaceBoot />}>{children}</Suspense>
          </LanguageProvider>
        </LocationProvider>
      </TenantProvider>
    </AuthProvider>
  );
}

function TenantShell() {
  return (
    <AuthProvider>
      <TenantProvider>
        <LocationProvider>
          <LanguageProvider>
            <WalkthroughProvider>
              {/* Pages load on first visit; this covers the gap while a page's code downloads. */}
              <Suspense fallback={<WorkspaceBoot />}>
                <TenantAppRoutes />
              </Suspense>
              <WalkthroughOverlay />
              <HelpScenariosDialog />
            </WalkthroughProvider>
          </LanguageProvider>
        </LocationProvider>
      </TenantProvider>
    </AuthProvider>
  );
}

// ── App root ──────────────────────────────────────────────────────────────────
export default function App() {
  useEffect(() => {
    document.getElementById('seo-prerender')?.setAttribute('hidden', '');
  }, []);

  useEffect(() => {
    const handleGlobalError = (event) => {
      console.error('[GlobalError]', event.error || event.message);
    };
    const handleUnhandledRejection = (event) => {
      console.error('[UnhandledRejection]', event.reason);
    };
    window.addEventListener('error', handleGlobalError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    return () => {
      window.removeEventListener('error', handleGlobalError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  const marketing = isMarketingHost();
  // Production www/apex → staff + platform live on app.* (hard redirect). Local VITE_SITE=www keeps same origin.
  const sendStaffToAppHost = shouldHardRedirectToApp();

  const platformElement = sendStaffToAppHost ? (
    <Suspense fallback={<MarketingFallback />}>
      <RedirectToApp />
    </Suspense>
  ) : (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#090D16] text-xs font-mono text-slate-400">
          Loading Platform Console...
        </div>
      }
    >
      <PlatformApp />
    </Suspense>
  );

  const authElement = (page) =>
    sendStaffToAppHost ? (
      <Suspense fallback={<MarketingFallback />}>
        <RedirectToApp />
      </Suspense>
    ) : (
      <AuthShell>{page}</AuthShell>
    );

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <GlobalErrorContainer />
        <Routes>
          {/* Platform — on app (or localhost); www prod redirects to app./platform */}
          <Route path="/platform/*" element={platformElement} />
          <Route path="/platform-next/*" element={<Navigate to="/platform" replace />} />

          {/* Gym auth — production www redirects to app.forma-official.com */}
          <Route path="/login" element={authElement(<Login />)} />
          <Route path="/auth/setup-password" element={authElement(<SetupPassword />)} />
          <Route path="/auth/forgot-password" element={authElement(<ForgotPassword />)} />

          {/* Member portal — gym members sign in with "<gym>.<memberId>" */}
          <Route path="/member/login" element={authElement(<MemberLogin />)} />
          <Route path="/member" element={authElement(<MemberPortal />)} />

          {/* Marketing: www only — gated when under development (super admin preview) */}
          {marketing ? (
            <Route
              element={
                <Suspense fallback={<MarketingFallback />}>
                  <PublicSiteGate />
                </Suspense>
              }
            >
              <Route
                element={
                  <Suspense fallback={<MarketingFallback />}>
                    <MarketingLayout />
                  </Suspense>
                }
              >
                <Route
                  index
                  element={
                    <Suspense fallback={<MarketingFallback variant="home" />}>
                      <MarketingHomePage />
                    </Suspense>
                  }
                />
                <Route
                  path="plans"
                  element={
                    <Suspense fallback={<MarketingFallback variant="plans" />}>
                      <MarketingPlansPage />
                    </Suspense>
                  }
                />
                <Route
                  path="why-forma"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingWhyFormaPage />
                    </Suspense>
                  }
                />
                <Route
                  path="get-started"
                  element={
                    <Suspense fallback={<MarketingFallback variant="form" />}>
                      <MarketingGetStartedPage />
                    </Suspense>
                  }
                />
                <Route
                  path="gym-management-software-egypt"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingSolutionPage
                        solutionKey="egypt"
                        barePath="/gym-management-software-egypt"
                      />
                    </Suspense>
                  }
                />
                <Route
                  path="whatsapp-gym-crm"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingSolutionPage solutionKey="whatsapp" barePath="/whatsapp-gym-crm" />
                    </Suspense>
                  }
                />
                <Route
                  path="multi-branch-gym-software"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingSolutionPage
                        solutionKey="multiBranch"
                        barePath="/multi-branch-gym-software"
                      />
                    </Suspense>
                  }
                />
                <Route
                  path="technology"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingTechnologyPage />
                    </Suspense>
                  }
                />
                <Route
                  path="faq"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingFaqPage />
                    </Suspense>
                  }
                />
                <Route
                  path="privacy"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingPolicyPage policyKey="privacy" />
                    </Suspense>
                  }
                />
                <Route
                  path="terms"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingPolicyPage policyKey="terms" />
                    </Suspense>
                  }
                />
                <Route
                  path="refunds"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingPolicyPage policyKey="refunds" />
                    </Suspense>
                  }
                />
                <Route
                  path="support"
                  element={
                    <Suspense fallback={<MarketingFallback variant="article" />}>
                      <MarketingPolicyPage policyKey="support" />
                    </Suspense>
                  }
                />
                <Route path="checkout" element={<Navigate to="/get-started" replace />} />

                {/* Arabic locale mirrors (EN stays at unprefixed paths) */}
                <Route path="ar">
                  <Route
                    index
                    element={
                      <Suspense fallback={<MarketingFallback variant="home" />}>
                        <MarketingHomePage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="plans"
                    element={
                      <Suspense fallback={<MarketingFallback variant="plans" />}>
                        <MarketingPlansPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="why-forma"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingWhyFormaPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="get-started"
                    element={
                      <Suspense fallback={<MarketingFallback variant="form" />}>
                        <MarketingGetStartedPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="gym-management-software-egypt"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingSolutionPage
                          solutionKey="egypt"
                          barePath="/gym-management-software-egypt"
                        />
                      </Suspense>
                    }
                  />
                  <Route
                    path="whatsapp-gym-crm"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingSolutionPage
                          solutionKey="whatsapp"
                          barePath="/whatsapp-gym-crm"
                        />
                      </Suspense>
                    }
                  />
                  <Route
                    path="multi-branch-gym-software"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingSolutionPage
                          solutionKey="multiBranch"
                          barePath="/multi-branch-gym-software"
                        />
                      </Suspense>
                    }
                  />
                  <Route
                    path="technology"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingTechnologyPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="faq"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingFaqPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="privacy"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingPolicyPage policyKey="privacy" />
                      </Suspense>
                    }
                  />
                  <Route
                    path="terms"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingPolicyPage policyKey="terms" />
                      </Suspense>
                    }
                  />
                  <Route
                    path="refunds"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingPolicyPage policyKey="refunds" />
                      </Suspense>
                    }
                  />
                  <Route
                    path="support"
                    element={
                      <Suspense fallback={<MarketingFallback variant="article" />}>
                        <MarketingPolicyPage policyKey="support" />
                      </Suspense>
                    }
                  />
                  <Route path="checkout" element={<Navigate to="/ar/get-started" replace />} />
                </Route>
              </Route>
            </Route>
          ) : null}

          {/* Staff tenant app on app.* ; www prod → RedirectToApp; local www preview → TenantShell */}
          <Route
            path="/*"
            element={
              sendStaffToAppHost ? (
                <Suspense fallback={<MarketingFallback />}>
                  <RedirectToApp />
                </Suspense>
              ) : (
                <TenantShell />
              )
            }
          />
        </Routes>

        <AppToaster />
      </BrowserRouter>
    </ErrorBoundary>
  );
}

/** Tenant toaster only — platform console mounts its own PlatformToaster. */
function AppToaster() {
  const { pathname } = useLocation();
  if (pathname.startsWith('/platform')) return null;

  return (
    <DirectionalToaster
      toastOptions={{
        duration: 3500,
        style: {
          background: '#191919',
          color:      '#f0f0f0',
          border:     '1px solid #2a2a2a',
          fontSize:   '13px',
          borderRadius: '8px',
        },
        success: { iconTheme: { primary: '#22c55e', secondary: '#191919' } },
        error:   { iconTheme: { primary: '#ef4444', secondary: '#191919' } },
      }}
    />
  );
}
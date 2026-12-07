import { useContext, useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { getTenantMe } from '../api/endpoints';
import { useAuth } from './AuthContext';
import { brandingCssVars, workspacePalette } from '../lib/brandingTheme';
import WorkspaceBoot from '../components/WorkspaceBoot';
import { subscribeSessionResume } from '../lib/sessionResume';

import { TenantContext } from './contextObjects';

const DEFAULT_ACTIVITIES = ['gym', 'sessions'];
const EMPTY_OBJECT = {};
const EMPTY_LIST = [];

function signedInUserId(user) {
  if (!user) return null;
  return String(user._id || user.id || 'signed-in');
}

function clearBrandingOverrides() {
  const root = document.documentElement;
  [
    '--nav-bg', '--nav-tab-bg', '--navy', '--blue',
    '--navy-2', '--navy-3', '--blue-dark', '--accent', '--bg', '--t1', '--icon',
  ].forEach((name) => root.style.removeProperty(name));
  if (document.body) {
    document.body.style.backgroundColor = '';
    document.body.style.color = '';
  }
}

export function TenantProvider({ children }) {
  const { user } = useAuth();
  const userId = signedInUserId(user);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const [tenant, setTenant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [paletteUserId, setPaletteUserId] = useState(null);
  // Bumped on session re-login so /tenant/me re-runs even when user id is unchanged.
  const [resumeEpoch, setResumeEpoch] = useState(0);

  const applyBranding = useCallback((branding) => {
    const vars = brandingCssVars(branding?.palette);
    if (!vars) {
      clearBrandingOverrides();
      return;
    }
    const root = document.documentElement;
    Object.entries(vars).forEach(([name, value]) => root.style.setProperty(name, value));
    if (document.body) {
      if (vars['--bg']) document.body.style.backgroundColor = vars['--bg'];
      if (vars['--t1']) document.body.style.color = vars['--t1'];
    }
  }, []);

  const applyTenant = useCallback((tenantData) => {
    if (!tenantData || !(tenantData.id || tenantData._id || tenantData.name)) return;
    setTenant((prev) => {
      const next = { ...(prev || {}), ...tenantData };
      if (prev?.settings || tenantData.settings) {
        const incomingBranding = tenantData.settings?.branding;
        const hasIncomingPalette = incomingBranding
          && Object.prototype.hasOwnProperty.call(incomingBranding, 'palette');
        next.settings = {
          ...(prev?.settings || {}),
          ...(tenantData.settings || {}),
          branding: {
            ...(prev?.settings?.branding || {}),
            ...(incomingBranding || {}),
            palette: workspacePalette(
              hasIncomingPalette ? incomingBranding.palette : prev?.settings?.branding?.palette
            ),
          },
        };
      }
      return next;
    });
    applyBranding(tenantData.settings?.branding);
    if (tenantData.slug) {
      localStorage.setItem('ff_tenant_slug', tenantData.slug);
    }
  }, [applyBranding]);

  const fetchTenant = useCallback(async () => {
    const requestUserId = signedInUserId(user);
    if (!requestUserId) {
      setTenant(null);
      clearBrandingOverrides();
      setPaletteUserId(null);
      setLoading(false);
      return;
    }
    try {
      const res = await getTenantMe();
      if (userIdRef.current !== requestUserId) return;
      applyTenant(res.data?.tenant || res.data);
    } catch (err) {
      console.warn('[TenantContext] Failed to load tenant details', err.message);
    } finally {
      if (userIdRef.current === requestUserId) {
        setPaletteUserId(requestUserId);
        setLoading(false);
      }
    }
  }, [user, applyTenant, resumeEpoch]);

  useLayoutEffect(() => {
    if (userId) return;
    clearBrandingOverrides();
    setPaletteUserId(null);
  }, [userId]);

  useEffect(() => {
    fetchTenant();
  }, [fetchTenant]);

  // After session re-login, force branding/features to reload (same user id would
  // otherwise leave stale Forma defaults + Dashboard/Settings-only nav).
  useEffect(() => {
    return subscribeSessionResume((detail) => {
      if (detail.surface === 'platform') return;
      if (!detail.user) return;
      setPaletteUserId(null);
      setLoading(true);
      setResumeEpoch((n) => n + 1);
    });
  }, []);

  const hasFeature = useCallback((featureKey) => {
    // Until the gym's plan is known nothing is unlocked. Pages wait on `loading`
    // (WorkspaceBoot / FeatureGate) so a gym never glimpses a module it lacks.
    if (!tenant) return false;
    return Array.isArray(tenant.effectiveFeatures) && tenant.effectiveFeatures.includes(featureKey);
  }, [tenant]);

  const enabledActivities = (() => {
    const raw = tenant?.settings?.enabledActivities?.length > 0
      ? tenant.settings.enabledActivities
      : DEFAULT_ACTIVITIES;
    const known = raw.filter((a) => a === 'gym' || a === 'sessions');
    const hadSpecialty = raw.some((a) => a !== 'gym' && a !== 'sessions');
    if (hadSpecialty && !known.includes('sessions')) known.push('sessions');
    return known.length ? known : DEFAULT_ACTIVITIES;
  })();

  const typeBehavior = tenant?.tenantType?.behavior
    || tenant?.tenantTypeId?.behavior
    || null;
  const gymMode = typeBehavior?.sessionsAndSchedule || typeBehavior?.sessionDropIns
    ? 'gym_sessions'
    : (tenant?.settings?.gymMode === 'gym_sessions' ? 'gym_sessions' : 'gym');
  const isGymSessionsMode = gymMode === 'gym_sessions';
  const allowsOpenGymDropIns = typeBehavior
    ? Boolean(typeBehavior.openGymDropIns)
    : isGymSessionsMode || tenant?.settings?.gymMode === 'gym' || tenant?.tenantType?.key === 'academy';
  const allowsSessionDropIns = typeBehavior
    ? Boolean(typeBehavior.sessionDropIns)
    : isGymSessionsMode;

  const currency = tenant?.settings?.locale?.currency || 'EGP';
  const countryCode = tenant?.settings?.locale?.countryCode || '20';
  const timezone = tenant?.settings?.locale?.timezone || 'Africa/Cairo';

  const formatMoney = useCallback((amount) => {
    const num = Number(amount) || 0;
    return `${num.toLocaleString()} ${currency}`;
  }, [currency]);

  const value = {
    tenant,
    loading,
    refreshTenant: fetchTenant,
    applyTenant,
    applyBranding,
    hasFeature,
    enabledActivities,
    gymMode,
    isGymSessionsMode,
    allowsOpenGymDropIns,
    allowsSessionDropIns,
    tenantType: tenant?.tenantType || tenant?.tenantTypeId || null,
    currency,
    countryCode,
    timezone,
    formatMoney,
    branding: tenant?.settings?.branding || {},
    plan: tenant?.plan,
    limits: tenant?.limits || tenant?.effectiveLimits || {},
    usage: tenant?.usage || {},
    roleAccess: tenant?.roleAccess || EMPTY_OBJECT,
    roleLocationAccess: tenant?.roleLocationAccess || EMPTY_OBJECT,
    accessCatalog: tenant?.accessCatalog || EMPTY_LIST,
    checklistRoles: tenant?.checklistRoles || EMPTY_LIST,
    roleDefaults: tenant?.roleDefaults || EMPTY_OBJECT,
    effectiveAccess: tenant?.effectiveAccess || EMPTY_LIST,
    lockedFeatureCatalog: tenant?.lockedFeatureCatalog || EMPTY_LIST,
    activeFeatureTrials: tenant?.activeFeatureTrials || EMPTY_LIST,
    showOutOfPlanFeatures: Array.isArray(tenant?.featureVisibility?.showOutOfPlan)
      ? tenant.featureVisibility.showOutOfPlan
      : EMPTY_LIST,
  };

  const brandingPending = Boolean(userId) && paletteUserId !== userId;

  return (
    <TenantContext.Provider value={value}>
      {brandingPending ? <WorkspaceBoot /> : children}
    </TenantContext.Provider>
  );
}

export function useTenant() {
  const ctx = useContext(TenantContext);
  if (!ctx) throw new Error('useTenant must be used inside TenantProvider');
  return ctx;
}

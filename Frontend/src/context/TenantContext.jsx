import { createContext, useContext, useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { getTenantMe } from '../api/endpoints';
import { useAuth } from './AuthContext';
import {  normalizeHexColor } from '../lib/validation';
import WorkspaceBoot from '../components/WorkspaceBoot';
import { subscribeSessionResume } from '../lib/sessionResume';

const TenantContext = createContext(null);

const DEFAULT_ACTIVITIES = ['gym', 'classes'];
const FORMA_PALETTE = {
  navbar: '#142843',
  primary: '#142843',
  secondary: '#1E3A5F',
  accent: '#1E3A5F',
  background: '#FCF3E2',
  text: '#142843',
  icon: '#142843',
};
const LEAP_STARTER = new Set(['#44298c', '#1e1535', '#5b38ba', '#6d47cc', '#160f2a', '#f4f5f7']);

function workspacePalette(palette) {
  const saved = {};
  if (palette && typeof palette === 'object') {
    for (const key of Object.keys(FORMA_PALETTE)) {
      const norm = normalizeHexColor(palette[key]);
      if (norm) saved[key] = norm;
    }
  }
  const colors = Object.values(saved).map((color) => color.toLowerCase());
  // Nothing saved, or the old Leap starter, keeps the CSS theme.
  if (!colors.length || colors.every((color) => LEAP_STARTER.has(color))) {
    return null;
  }
  const resolved = { ...FORMA_PALETTE, ...saved };
  const matchesTheme = Object.keys(FORMA_PALETTE).every(
    (key) => resolved[key].toLowerCase() === FORMA_PALETTE[key].toLowerCase()
  );
  if (matchesTheme) return null;
  return resolved;
}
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
    const palette = workspacePalette(branding?.palette);
    if (!palette) {
      clearBrandingOverrides();
      return;
    }
    const { navbar, primary, secondary, accent, background, text, icon } = palette;
    const root = document.documentElement;

    const normNav = normalizeHexColor(navbar);
    if (normNav) {
      root.style.setProperty('--nav-bg', normNav);
      root.style.setProperty('--nav-tab-bg', `color-mix(in srgb, ${normNav} 82%, #000000)`);
    }
    const normPrimary = normalizeHexColor(primary);
    if (normPrimary) {
      root.style.setProperty('--navy', normPrimary);
      root.style.setProperty('--blue', normPrimary);
    }
    const normSecondary = normalizeHexColor(secondary);
    if (normSecondary) {
      root.style.setProperty('--navy-2', normSecondary);
      root.style.setProperty('--navy-3', normSecondary);
      root.style.setProperty('--blue-dark', normSecondary);
    }
    const normAccent = normalizeHexColor(accent);
    if (normAccent) {
      root.style.setProperty('--accent', normAccent);
    }
    const normBg = normalizeHexColor(background);
    if (normBg) {
      root.style.setProperty('--bg', normBg);
      if (document.body) {
        document.body.style.backgroundColor = normBg;
      }
    }
    const normText = normalizeHexColor(text);
    if (normText) {
      root.style.setProperty('--t1', normText);
      if (document.body) {
        document.body.style.color = normText;
      }
    }
    const normIcon = normalizeHexColor(icon) || normPrimary || normText;
    if (normIcon) {
      root.style.setProperty('--icon', normIcon);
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
    const known = raw.filter((a) => a === 'gym' || a === 'classes');
    const hadSpecialty = raw.some((a) => a !== 'gym' && a !== 'classes');
    if (hadSpecialty && !known.includes('classes')) known.push('classes');
    return known.length ? known : DEFAULT_ACTIVITIES;
  })();

  const typeBehavior = tenant?.tenantType?.behavior
    || tenant?.tenantTypeId?.behavior
    || null;
  const gymMode = typeBehavior?.classesAndSchedule || typeBehavior?.classDropIns
    ? 'gym_classes'
    : (tenant?.settings?.gymMode === 'gym_classes' ? 'gym_classes' : 'gym');
  const isGymClassesMode = gymMode === 'gym_classes';
  const allowsOpenGymDropIns = typeBehavior
    ? Boolean(typeBehavior.openGymDropIns)
    : isGymClassesMode || tenant?.settings?.gymMode === 'gym' || tenant?.tenantType?.key === 'academy';
  const allowsClassDropIns = typeBehavior
    ? Boolean(typeBehavior.classDropIns)
    : isGymClassesMode;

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
    isGymClassesMode,
    allowsOpenGymDropIns,
    allowsClassDropIns,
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

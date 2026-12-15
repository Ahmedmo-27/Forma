import { apiOrigin } from '../api/axios';
import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Headphones,
  HelpCircle,
  LayoutDashboard,
  Megaphone,
  Phone,
  ShoppingCart,
  Tag,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTenant } from '../context/TenantContext';
import { useLocationScope, ALL_LOCATIONS } from '../context/LocationContext';
import GlobalSearch from './GlobalSearch';
import NotificationBell from './NotificationBell';
import PushTracker from './PushTracker';
import WhatsNewButton from './WhatsNewButton';
import PlanUsageBanner from './PlanUsageBanner';
import { updateMyProfile } from '../api/endpoints';
import { bottomNavFor, visibleNavItems } from '../lib/tenantNav';
import { navWalkthroughId } from '../tutorials/tutorial-find';
import { routeFeatureAllowed } from '../lib/canSeeRoute';
import HelpButton from './tutorials/HelpButton';
import BotButton from './bot/BotButton';
import { useWalkthrough } from '../tutorials/walkthrough-context';
import { MenuSelect, PasswordInput } from './ui';
import LanguageSwitch from './LanguageSwitch';
import { useI18n } from '../i18n/useI18n';
import UsernameField, { validateUsernameClient } from './UsernameField';
import { getPasswordStrengthError, PASSWORD_REQUIREMENTS_HINT } from '../lib/validation';

function LocationSwitcher({ compact = false }) {
  const { t } = useI18n();
  const {
    showSwitcher,
    locations,
    selectedLocationId,
    setSelectedLocationId,
    canAccessAllLocations,
  } = useLocationScope();

  if (!showSwitcher) return null;

  const options = [
    ...((canAccessAllLocations || locations.length > 1)
      ? [{ value: ALL_LOCATIONS, label: t('All locations') }]
      : []),
    ...locations.map((loc) => ({ value: loc._id, label: loc.name })),
  ];

  return (
    <MenuSelect
      aria-label={t('Select location')}
      tone="nav"
      value={selectedLocationId}
      onChange={(e) => setSelectedLocationId(e.target.value)}
      options={options}
      style={{
        flexShrink: 0,
        maxWidth: compact ? '100%' : 180,
        width: compact ? '100%' : 180,
        height: compact ? 40 : 36,
      }}
    />
  );
}

const NAVBAR_BG = 'var(--nav-bg, var(--navy))';   /* complements the logo */
const TAB_BG    = 'var(--nav-tab-bg, var(--nav-bg))';

function ini(name = '') {
  return name.split(' ').filter(Boolean).map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?';
}

const NAV_ICONS = {
  dashboard: LayoutDashboard,
  members: Users,
  checkin: CheckSquare,
  tasks: Tag,
  contacts: Phone,
  contracts: ClipboardList,
  callcenter: Headphones,
  transfer: ArrowLeftRight,
  retail: ShoppingCart,
};

function NavIcon({ name, size = 20 }) {
  const Icon = NAV_ICONS[name] || LayoutDashboard;
  return <Icon size={size} strokeWidth={2} aria-hidden="true" />;
}

// ── Check if a navigation tab should be highlighted as active ──────────────────
// eslint-disable-next-line react-refresh/only-export-components -- pure helper, not a component
export function isNavItemActive(item, pathname, visibleItems = []) {
  if (!item?.to || !pathname) return false;

  const itemTo = item.to.split('?')[0];
  const cleanPath = pathname.split('?')[0];

  // 1. Direct exact match
  if (itemTo === cleanPath) return true;

  // 2. Access tab: matches /owner/access or /management/access
  if (itemTo === '/owner/access' || itemTo === '/management/access' || item.label === 'Access') {
    return cleanPath === '/owner/access' || cleanPath === '/management/access';
  }

  // 3. Management tab: matches /management and all sub-management tools/pages
  if (itemTo === '/management') {
    // If a visible Access tab exists, /management/access belongs to Access, not Management
    const hasVisibleAccessTab = visibleItems.some(
      (v) => (v.to.startsWith('/owner/access') || v.to.startsWith('/management/access') || v.label === 'Access') && v !== item
    );
    if (cleanPath === '/management/access') {
      return !hasVisibleAccessTab;
    }

    // Check if another visible tab has an exact or direct match for this path
    const hasOtherExactTab = visibleItems.some((v) => {
      if (v === item) return false;
      const vTo = v.to.split('?')[0];
      return vTo === cleanPath || (vTo !== '/' && cleanPath.startsWith(vTo + '/'));
    });
    if (hasOtherExactTab) return false;

    // All pages originating from Management cards
    const managementRoutes = [
      '/management',
      '/sales/requests',
      '/sales/packages',
      '/sales/whatsapp-templates',
      '/coach/whatsapp-templates',
      '/sales/team',
      '/sales/staff',
      '/sales/subscriptions',
      '/coach/team',
      '/coach/staff',
      '/coach/targets',
      '/coach/my-transfers',
      '/coach/attendance',
      '/owner/teams',
      '/accounting/contract-history',
      '/accounting/package-requests',
    ];

    return managementRoutes.some((route) => cleanPath === route || cleanPath.startsWith(route + '/'));
  }

  // 4. Tasks tab: matches /tasks and /tasks/*
  if (itemTo === '/tasks') {
    return cleanPath === '/tasks' || cleanPath.startsWith('/tasks/');
  }

  // 5. Members tab: matches /members, /members/*
  if (itemTo === '/members') {
    return cleanPath === '/members' || cleanPath.startsWith('/members/');
  }
  if (itemTo === '/sales/members') {
    return cleanPath === '/sales/members' || cleanPath.startsWith('/sales/members/');
  }
  if (itemTo === '/coach/members') {
    return cleanPath === '/coach/members' || cleanPath.startsWith('/coach/members/');
  }

  // 6. Reports tab: matches /reports, /reports/* and Targets (opened from the Reports hub)
  if (itemTo === '/reports') {
    return cleanPath === '/reports' || cleanPath.startsWith('/reports/') || cleanPath === '/sales/targets';
  }

  // 7. Check In: matches /checkin or /coach/checkin
  if (itemTo === '/checkin' || itemTo === '/coach/checkin') {
    return cleanPath === itemTo || cleanPath.startsWith(itemTo + '/');
  }

  // 8. Call Center: matches /sales/callcenter or /sales/my-callcenter
  if (itemTo === '/sales/callcenter' || itemTo === '/sales/my-callcenter') {
    return cleanPath === itemTo || cleanPath.startsWith(itemTo + '/');
  }

  // 9. Settings
  if (itemTo === '/owner/settings') {
    return cleanPath === '/owner/settings' || cleanPath.startsWith('/owner/settings/');
  }

  // 10. Generic prefix match if not root
  if (itemTo !== '/' && cleanPath.startsWith(itemTo + '/')) {
    const hasCloserTab = visibleItems.some((v) => {
      if (v === item) return false;
      const vTo = v.to.split('?')[0];
      return vTo.length > itemTo.length && cleanPath.startsWith(vTo);
    });
    return !hasCloserTab;
  }

  return false;
}

// ── Tab button (second row on desktop) ─────────────────────────────────────────
function TabItem({ item, active }) {
  const { t } = useI18n();
  const locked = Boolean(item?.locked);
  return (
    <NavLink to={item.to} style={{ textDecoration: 'none', flexShrink: 0 }}>
      {({ isActive: navActive }) => {
        const isActive = active ?? navActive;
        return (
          <span
            data-nav-active={isActive ? 'true' : undefined}
            data-walkthrough={navWalkthroughId(item.label)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '10px 22px', borderRadius: 8,
              fontSize: 14, fontWeight: isActive ? 700 : 500,
              color: isActive ? '#fff' : locked ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.62)',
              background: isActive ? 'linear-gradient(135deg, var(--navy-2), var(--navy-3, var(--navy-2)))' : 'rgba(0,0,0,0.22)',
              border: `1px solid ${isActive ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)'}`,
              cursor: 'pointer',
              transition: 'all 0.15s cubic-bezier(0.16,1,0.3,1)',
              whiteSpace: 'nowrap', letterSpacing: '0.25px',
              boxShadow: isActive ? '0 2px 10px rgba(0,0,0,0.30),inset 0 1px 0 rgba(255,255,255,0.12)' : 'none',
              opacity: locked && !isActive ? 0.85 : 1,
            }}
            onMouseEnter={e => {
              if (!isActive) {
                e.currentTarget.style.color = '#fff';
                e.currentTarget.style.background = 'rgba(255,255,255,0.10)';
                e.currentTarget.style.borderColor = 'rgba(255,255,255,0.18)';
              }
            }}
            onMouseLeave={e => {
              if (!isActive) {
                e.currentTarget.style.color = locked ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.62)';
                e.currentTarget.style.background = 'rgba(0,0,0,0.22)';
                e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)';
              }
            }}
          >
            {t(item.label)}
            {locked ? (
              <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', opacity: 0.8 }}>
                {t('Plan')}
              </span>
            ) : null}
          </span>
        );
      }}
    </NavLink>
  );
}

const TAB_SCROLL_BTN = {
  width: 32,
  height: 32,
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(255,255,255,0.10)',
  color: '#fff',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  padding: 0,
  pointerEvents: 'auto',
  flexShrink: 0,
  fontFamily: 'inherit',
};

function TabNavBar({ items, pathname }) {
  const { t } = useI18n();
  const scrollRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateOverflow = useCallback(() => {
    const el = scrollRef.current;
    if (!el?.children?.length) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const { left, right } = el.getBoundingClientRect();
    let minLeft = Infinity;
    let maxRight = -Infinity;
    for (const child of el.children) {
      const rect = child.getBoundingClientRect();
      minLeft = Math.min(minLeft, rect.left);
      maxRight = Math.max(maxRight, rect.right);
    }
    setCanScrollLeft(minLeft < left - 1);
    setCanScrollRight(maxRight > right + 1);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    updateOverflow();
    el.addEventListener('scroll', updateOverflow, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateOverflow) : null;
    ro?.observe(el);
    window.addEventListener('resize', updateOverflow);
    return () => {
      el.removeEventListener('scroll', updateOverflow);
      ro?.disconnect();
      window.removeEventListener('resize', updateOverflow);
    };
  }, [updateOverflow, items]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const active = el.querySelector('[data-nav-active="true"]');
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
      const timer = window.setTimeout(updateOverflow, 360);
      return () => window.clearTimeout(timer);
    }
    updateOverflow();
    return undefined;
  }, [pathname, items, updateOverflow]);

  const scrollByDir = (dir) => {
    const el = scrollRef.current;
    if (!el) return;
    const amount = Math.max(160, Math.floor(el.clientWidth * 0.7));
    el.scrollBy({ left: dir * amount, behavior: 'smooth' });
  };

  return (
    <div
      id="tab-nav-bar"
      data-walkthrough="tab-nav"
      style={{
        position: 'relative',
        background: TAB_BG,
        borderTop: '1px solid rgba(255,255,255,0.06)',
        height: 56,
        boxShadow: '0 3px 10px rgba(0,0,0,0.35)',
      }}
    >
      <div
        ref={scrollRef}
        className="tab-nav-scroll"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          height: '100%',
          padding: '0 24px',
          overflowX: 'auto',
          scrollbarWidth: 'none',
        }}
      >
        {items.map((item) => (
          <TabItem
            key={item.to}
            item={item}
            active={isNavItemActive(item, pathname, items)}
          />
        ))}
      </div>

      {canScrollLeft ? (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: 48,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'linear-gradient(to right, var(--nav-tab-bg, var(--nav-bg)) 55%, transparent)',
            zIndex: 1,
            pointerEvents: 'none',
          }}
        >
          <button
            type="button"
            aria-label={t('Scroll tabs left')}
            onClick={() => scrollByDir(-1)}
            style={TAB_SCROLL_BTN}
          >
            <ChevronLeft size={18} strokeWidth={2.25} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {canScrollRight ? (
        <div
          style={{
            position: 'absolute',
            right: 0,
            top: 0,
            bottom: 0,
            width: 48,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'linear-gradient(to left, var(--nav-tab-bg, var(--nav-bg)) 55%, transparent)',
            zIndex: 1,
            pointerEvents: 'none',
          }}
        >
          <button
            type="button"
            aria-label={t('Scroll tabs right')}
            onClick={() => scrollByDir(1)}
            style={TAB_SCROLL_BTN}
          >
            <ChevronRight size={18} strokeWidth={2.25} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ── Drawer nav item ───────────────────────────────────────────────────────────
function DrawerItem({ item, active, onNavigate }) {
  const { t } = useI18n();
  const locked = Boolean(item?.locked);
  return (
    <NavLink to={item.to} onClick={onNavigate} style={{ textDecoration: 'none', display: 'block' }}>
      {({ isActive: navActive }) => {
        const isActive = active ?? navActive;
        return (
          <div
            data-walkthrough={navWalkthroughId(item.label)}
            style={{
            padding: '11px 14px', borderRadius: 8, margin: '3px 0',
            background: isActive
              ? 'linear-gradient(135deg, var(--navy-2), var(--navy-3, var(--navy-2)))'
              : 'transparent',
            border: `1px solid ${isActive ? 'rgba(255,255,255,0.22)' : 'transparent'}`,
            boxShadow: isActive ? '0 2px 10px rgba(0,0,0,0.30), inset 0 1px 0 rgba(255,255,255,0.12)' : 'none',
            color: isActive ? '#fff' : locked ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.65)',
            fontSize: 14, fontWeight: isActive ? 600 : 400,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
            transition: 'all 0.12s',
            minHeight: 44,
          }}>
            <span>{t(item.label)}</span>
            {locked ? (
              <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', opacity: 0.75 }}>
                {t('Plan')}
              </span>
            ) : null}
          </div>
        );
      }}
    </NavLink>
  );
}

// ── Main layout ───────────────────────────────────────────────────────────────
const SESSION_SCHEDULE_PATHS = new Set(['/coach/classes', '/sales/schedule']);
const COACH_ROLES = ['Coach', 'Head Coach'];

export default function Layout({ children }) {
  const { user, signOut, refreshUser, adoptSessionResponse } = useAuth();
  const { tenant, branding, hasFeature, showOutOfPlanFeatures, hasSessions } = useTenant();
  const { version: locationVersion } = useLocationScope();
  const { t, isRtl } = useI18n();
  const { openHelpModal } = useWalkthrough();
  const navigate = useNavigate();
  const location = useLocation();
  const [mob, setMob]         = useState(false);
  const [drop, setDrop]       = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [showMobileSearch, setShowMobileSearch] = useState(false);
  const [editProfile, setEditProfile] = useState(false);
  const [profileForm, setProfileForm] = useState({ name: '', username: '', currentPassword: '', newPassword: '', confirmPassword: '' });
  const [profileErrors, setProfileErrors] = useState({});
  const [profileSaving, setProfileSaving] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState('idle');
  const dropRef         = useRef(null);

  // My Sessions is the coach's own session calendar: coaches and head coaches only.
  const isCoachRole = COACH_ROLES.includes(user?.role);
  const items = useMemo(
    // Session pages only exist for gyms that run a session schedule.
    () => visibleNavItems(user, hasFeature, showOutOfPlanFeatures)
      .filter((item) => hasSessions || !SESSION_SCHEDULE_PATHS.has(item.to))
      .filter((item) => item.to !== '/coach/classes' || isCoachRole),
    [user, hasFeature, showOutOfPlanFeatures, hasSessions, isCoachRole],
  );
  const bottomNavItems = useMemo(
    () => bottomNavFor(user?.role, user, hasFeature, showOutOfPlanFeatures),
    [user, hasFeature, showOutOfPlanFeatures],
  );

  const showNotif = ['Sales', 'Sales Manager', 'Accountant', 'Owner', 'General Manager', 'Head Coach'].includes(user?.role) && hasFeature('notifications');
  const showWhatsNew = hasFeature('notifications');
  const showConnectWhatsApp = routeFeatureAllowed(hasFeature, '/account/whatsapp');

  const homeTo = useMemo(
    () => items.find((item) => item.label === 'Dashboard')?.to || items[0]?.to || '/',
    [items],
  );

  // Pages render <Layout> themselves, so every page state change (picking a
  // date, typing in a filter) re-renders the shell. The nav lists below hold
  // ~100 links and only depend on the nav items and the current path: keep
  // their elements stable so React skips them.
  const pathname = location.pathname;
  const closeMob = useCallback(() => setMob(false), []);

  const tabNav = useMemo(
    () => <TabNavBar items={items} pathname={pathname} />,
    [items, pathname],
  );

  const drawerNavItems = useMemo(() => items.map(item => (
    <DrawerItem
      key={item.to}
      item={item}
      active={isNavItemActive(item, pathname, items)}
      onNavigate={closeMob}
    />
  )), [items, pathname, closeMob]);

  const bottomNavLinks = useMemo(() => bottomNavItems.map(item => {
    const isActive = isNavItemActive(item, pathname, bottomNavItems);
    const activeColor = 'color-mix(in srgb, var(--accent, var(--navy-2)) 40%, #ffffff)';
    return (
      <NavLink
        key={item.to}
        to={item.to}
        style={{ textDecoration: 'none', flex: 1, minWidth: 0 }}
      >
        <div
          data-walkthrough={navWalkthroughId(item.label)}
          style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          height: 56, gap: 3,
          color: isActive ? activeColor : 'rgba(255,255,255,0.60)',
          transition: 'color 0.12s, transform 0.12s',
          position: 'relative',
        }}>
          <NavIcon name={item.icon} size={20} />
          <span style={{ fontSize: 10, fontWeight: isActive ? 700 : 500, letterSpacing: '0.2px' }}>
            {t(item.label)}
          </span>
          {isActive && (
            <span style={{
              position: 'absolute', bottom: 2, width: 14, height: 2.5,
              borderRadius: 2, background: activeColor,
              boxShadow: '0 0 8px color-mix(in srgb, var(--accent, var(--navy-2)) 55%, transparent)',
            }} />
          )}
        </div>
      </NavLink>
    );
  }), [bottomNavItems, pathname, t]);

  const logoKey = branding?.logoKey;
  const logoFile = logoKey ? String(logoKey).split(/[/\\]/).pop() : null;
  const logoUrl = logoFile ? `${apiOrigin}/uploads/${encodeURIComponent(logoFile)}` : '/forma-favicon.png';
  const displayName = branding?.displayName || tenant?.name || t('Workspace');

  useEffect(() => {
    const h = e => { if (dropRef.current && !dropRef.current.contains(e.target)) setDrop(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  useEffect(() => {
    document.body.style.overflow = mob ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [mob]);

  // Close mobile search when route changes
  useEffect(() => {
    setShowMobileSearch(false);
  }, [location.pathname]);

  const logout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div style={{ minHeight: '100svh', display: 'flex', flexDirection: 'column', background: 'var(--bg)' }}>

      {/* ── Platform Impersonation Session Banner ─────────────────── */}
      {user?.isImpersonation && (
        <div style={{
          position: 'sticky', top: 0, zIndex: 100,
          background: 'linear-gradient(90deg, #d97706, #b45309)',
          color: '#ffffff',
          padding: '8px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 12,
          fontWeight: 600,
          boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, overflow: 'hidden' }}>
            <AlertTriangle size={14} aria-hidden="true" />
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {t('Support Mode ({mode})', { mode: t(user?.readOnly ? 'READ-ONLY' : 'READ-WRITE') })}
            </span>
          </div>
          <button
            onClick={async () => {
              await signOut();
              window.close();
              window.location.href = '/platform/support';
            }}
            style={{
              background: '#111827',
              color: '#f9fafb',
              border: 'none',
              padding: '4px 10px',
              borderRadius: 6,
              fontSize: 11,
              fontWeight: 700,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            {t('Exit')}
          </button>
        </div>
      )}

      {/* ── ROW 1 — sticky top bar ─────────────────────────────── */}
      <header className="app-topbar" style={{
        position: 'sticky', top: 0, zIndex: 50,
        background: NAVBAR_BG,
        boxShadow: '0 2px 12px rgba(0,0,0,0.45)',
        borderBottom: '1px solid rgba(255,255,255,0.06)',
      }}>
        <div className="topbar-inner" style={{
          display: 'flex', alignItems: 'center', gap: 12,
          height: 72, padding: '0 24px',
        }}>

          {/* Logo */}
          <div onClick={() => navigate(homeTo)} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', flexShrink: 0 }} role="link" aria-label={t('Go to dashboard')}>
            <div className="nav-logo-box" style={{
              width: 44, height: 44, borderRadius: 12,
              flexShrink: 0,
              lineHeight: 0,
              boxShadow: '0 3px 12px color-mix(in srgb, var(--navy) 50%, transparent)',
              overflow: 'hidden',
              background: 'color-mix(in srgb, var(--nav-bg, var(--navy)) 75%, #ffffff)',
            }}>
              <img key={logoUrl} src={logoUrl} alt={displayName} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            </div>
            <span className="nav-logo-text" style={{ fontSize: 18, fontWeight: 900, color: '#fff', letterSpacing: '2px', textTransform: 'uppercase' }}>{displayName}</span>
          </div>

          <div className="nav-location-switcher" data-walkthrough="location-switcher" style={{ flexShrink: 0, marginInlineStart: 4 }}>
            <LocationSwitcher />
          </div>

          {/* Desktop Search */}
          <div id="desk-search" data-walkthrough="global-search" style={{ flex: '1 1 auto', maxWidth: 460, minWidth: 0, marginInlineStart: 8 }}>
            <GlobalSearch />
          </div>

          {/* Right Controls */}
          <div className="topbar-actions" style={{ display: 'flex', alignItems: 'center', gap: 8, marginInlineStart: 'auto', flexShrink: 0 }}>
            {/* Mobile Search Toggle Button */}
            <button
              id="mob-search-btn"
              onClick={() => setShowMobileSearch(p => !p)}
              aria-label={t('Search members')}
              style={{
                display: 'none',
                background: showMobileSearch ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)',
                border: '1px solid rgba(255,255,255,0.14)',
                borderRadius: 8, width: 40, height: 40, cursor: 'pointer',
                alignItems: 'center', justifyContent: 'center',
                color: '#fff',
                transition: 'background 0.15s',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
              </svg>
            </button>

            {hasFeature('forma_bot') && <BotButton />}
            <HelpButton />

            {showWhatsNew && (
              <WhatsNewButton open={whatsNewOpen} onOpenChange={setWhatsNewOpen} />
            )}

            {/* Notification Bell (Visible on both desktop & mobile) */}
            {showNotif && (
              <div className="topbar-notif" data-walkthrough="notif-bell" style={{ display: 'flex', alignItems: 'center' }}>
                <NotificationBell />
              </div>
            )}

            {/* Profile Menu */}
            <div ref={dropRef} style={{ position: 'relative' }}>
              <button className="topbar-profile" data-walkthrough="profile-menu" onClick={() => setDrop(p => !p)} style={{
                display: 'flex', alignItems: 'center', gap: 8,
                background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)',
                borderRadius: 8, paddingBlock: 5, paddingInlineStart: 5, paddingInlineEnd: 10,
                cursor: 'pointer', transition: 'background 0.12s',
                minHeight: 40,
              }}
                onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.13)'}
                onMouseLeave={e => { if (!drop) e.currentTarget.style.background = 'rgba(255,255,255,0.08)'; }}
                aria-label={t('User Profile Menu')}
              >
                <div style={{
                  width: 34, height: 34, borderRadius: '50%',
                  background: 'linear-gradient(135deg, var(--navy), var(--navy-2))',
                  border: '2px solid rgba(255,255,255,0.20)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 12, fontWeight: 800, color: '#fff', flexShrink: 0,
                }}>
                  {ini(user?.name)}
                </div>
                <div id="prof-text" style={{ textAlign: 'start', lineHeight: 1.25 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>{user?.name}</div>
                  <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.50)' }}>{t(user?.role || '')}</div>
                </div>
                <svg id="prof-arrow" width="10" height="10" viewBox="0 0 10 10" fill="none" style={{ color: 'rgba(255,255,255,0.40)', transition: 'transform 0.15s', transform: drop ? 'rotate(180deg)' : 'none' }}>
                  <path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>

              {drop && (
                <div className="overlay-in" style={{
                  position: 'absolute', top: 'calc(100% + 8px)', insetInlineEnd: 0,
                  background: 'var(--card)', border: '1px solid var(--border)',
                  borderRadius: 8, width: 240, padding: 4,
                  boxShadow: '0 8px 24px rgba(0,0,0,0.15)', zIndex: 100,
                }}>
                  <div style={{ padding: '8px 12px 10px', borderBottom: '1px solid var(--border)', marginBottom: 4 }}>
                    <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{user?.name}</p>
                    {user?.username && (
                      <p style={{ fontSize: 11, color: 'var(--t3)', marginTop: 2, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' }} dir="ltr">
                        @{user.username}
                      </p>
                    )}
                    <p style={{ fontSize: 11, color: 'var(--t4)', marginTop: 2 }}>{t(user?.role || '')}</p>
                  </div>
                  {user?.role === 'Owner' && (
                    <button onClick={() => { setDrop(false); navigate('/owner/settings'); }} style={{
                      width: '100%', display: 'flex', alignItems: 'center', gap: 8,
                      padding: '8px 12px', borderRadius: 6, border: 'none',
                      background: 'transparent', cursor: 'pointer',
                      fontSize: 13, fontWeight: 600, color: 'var(--t2)', fontFamily: 'inherit',
                      transition: 'background 0.12s',
                    }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                      {t('Gym Settings')}
                    </button>
                  )}
                  {showConnectWhatsApp && (
                    <button onClick={() => { setDrop(false); navigate('/account/whatsapp'); }} style={{
                      width: '100%', display: 'flex', alignItems: 'center', gap: 8,
                      padding: '8px 12px', borderRadius: 6, border: 'none',
                      background: 'transparent', cursor: 'pointer',
                      fontSize: 13, fontWeight: 600, color: 'var(--t2)', fontFamily: 'inherit',
                      transition: 'background 0.12s',
                    }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.8 11.8 0 0 0 12.04 0C5.5 0 .2 5.3.2 11.84c0 2.09.55 4.13 1.59 5.93L0 24l6.4-1.67a11.86 11.86 0 0 0 5.64 1.44h.01c6.54 0 11.84-5.3 11.84-11.84 0-3.16-1.23-6.13-3.37-8.45z"/></svg>
                      {t('Connect WhatsApp')}
                    </button>
                  )}
                  <button onClick={() => { setDrop(false); setProfileForm({ name: user?.name || '', username: user?.username || '', currentPassword: '', newPassword: '', confirmPassword: '' }); setProfileErrors({}); setUsernameStatus('idle'); setEditProfile(true); }} style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 8,
                    padding: '8px 12px', borderRadius: 6, border: 'none',
                    background: 'transparent', cursor: 'pointer',
                    fontSize: 13, fontWeight: 600, color: 'var(--t2)', fontFamily: 'inherit',
                    transition: 'background 0.12s',
                  }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    {t('Edit Profile')}
                  </button>
                  <div style={{ padding: '8px 12px', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)', margin: '4px 0' }}>
                    <LanguageSwitch tone="menu" />
                  </div>
                  <button onClick={logout} style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 8,
                    padding: '8px 12px', borderRadius: 6, border: 'none',
                    background: 'transparent', cursor: 'pointer',
                    fontSize: 13, fontWeight: 600, color: 'var(--red)', fontFamily: 'inherit',
                    transition: 'background 0.12s',
                  }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--red-bg)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <svg className="rtl-flip" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
                    {t('Sign Out')}
                  </button>
                </div>
              )}
            </div>

            {/* Mobile burger button */}
            <button id="mob-btn" onClick={() => setMob(true)} style={{
              display: 'none', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: 8, width: 40, height: 40, cursor: 'pointer', alignItems: 'center', justifyContent: 'center',
            }} aria-label={t('Open Navigation Menu')}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2" strokeLinecap="round">
                <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
              </svg>
            </button>
          </div>
        </div>

        {/* Mobile Search Dropdown Bar */}
        {showMobileSearch && (
          <div className="fade-up" style={{
            padding: '10px 16px 14px',
            background: 'var(--nav-tab-bg, var(--nav-bg))',
            borderTop: '1px solid rgba(255,255,255,0.08)',
          }}>
            <GlobalSearch />
          </div>
        )}
      </header>
      {/* END sticky row 1 */}

      {/* ── ROW 2 — tab nav (scrolls away with page on desktop) ── */}
      {tabNav}

      {/* ── MOBILE DRAWER ──────────────────────────────────────── */}
      {mob && <div onClick={() => setMob(false)} className="modal-backdrop-in" style={{ position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(3px)' }} />}
      <div style={{
        position: 'fixed', top: 0, insetInlineStart: 0, bottom: 0, width: 280, maxWidth: '85vw', zIndex: 100,
        background: NAVBAR_BG,
        borderInlineEnd: '1px solid rgba(255,255,255,0.06)',
        transform: mob ? 'translateX(0)' : `translateX(${isRtl ? '100%' : '-100%'})`,
        transition: 'transform 0.24s cubic-bezier(.4,0,.2,1)',
        display: 'flex', flexDirection: 'column',
        boxShadow: `${isRtl ? -4 : 4}px 0 32px rgba(0,0,0,0.4)`,
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 16px 14px', borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
              <img src={logoUrl} alt={displayName} style={{ width: 26, height: 26, objectFit: 'contain' }} />
            </div>
            <span style={{ fontSize: 15, fontWeight: 900, color: '#fff', letterSpacing: '2px', textTransform: 'uppercase' }}>{displayName}</span>
          </div>
          <button onClick={() => setMob(false)} aria-label={t('Close menu')} style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.10)', borderRadius: 6, width: 32, height: 32, cursor: 'pointer', color: 'rgba(255,255,255,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={16} /></button>
        </div>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid rgba(255,255,255,0.07)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <LocationSwitcher compact />
          <GlobalSearch />
        </div>
        <nav style={{ flex: 1, padding: '10px 12px', overflowY: 'auto' }}>
          {drawerNavItems}
        </nav>
        <div style={{ padding: '14px 16px 18px', borderTop: '1px solid rgba(255,255,255,0.07)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <div style={{ width: 34, height: 34, borderRadius: '50%', background: 'rgba(255,255,255,0.20)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, color: '#fff', flexShrink: 0 }}>
              {ini(user?.name)}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <p style={{ fontSize: 13, fontWeight: 600, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user?.name}</p>
              <p style={{ fontSize: 11, color: 'rgba(255,255,255,0.45)' }}>{t(user?.role || '')}</p>
            </div>
          </div>
          <LanguageSwitch tone="dark" style={{ marginBottom: 10 }} />
          <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            <button type="button" onClick={() => { setMob(false); openHelpModal(); }} style={{ flex: '1 1 auto', whiteSpace: 'nowrap', minHeight: 42, padding: '9px 12px', borderRadius: 8, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 8 }}>
              <HelpCircle size={15} aria-hidden="true" /> {t('Guides')}
            </button>
            {showWhatsNew && (
              <button type="button" onClick={() => { setMob(false); setWhatsNewOpen(true); }} style={{ flex: '1 1 auto', whiteSpace: 'nowrap', minHeight: 42, padding: '9px 12px', borderRadius: 8, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Megaphone size={15} aria-hidden="true" /> {t("What's new")}
              </button>
            )}
          </div>
          {showConnectWhatsApp && (
            <button onClick={() => { setMob(false); navigate('/account/whatsapp'); }} style={{ width: '100%', minHeight: 42, padding: '9px 12px', borderRadius: 8, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              {t('Connect WhatsApp')}
            </button>
          )}
          <button onClick={logout} style={{ width: '100%', minHeight: 42, padding: '9px 12px', borderRadius: 8, background: 'rgba(239,68,68,0.15)', border: '1px solid rgba(239,68,68,0.30)', color: '#f87171', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 8 }}>
            <svg className="rtl-flip" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
            {t('Sign Out')}
          </button>
        </div>
      </div>

      <PlanUsageBanner tenant={tenant} user={user} />

      {/* ── PAGE CONTENT ───────────────────────────────────────── */}
      <main className="app-main-content" key={`loc-${locationVersion}`}>{children}</main>
      <PushTracker />

      {/* ── MOBILE BOTTOM NAVIGATION BAR (1-Thumb Ergonomics) ────── */}
      <nav className="mobile-bottom-nav" data-walkthrough="mobile-nav" aria-label={t('Quick Navigation')} style={{
        position: 'fixed', bottom: 0, insetInlineStart: 0, insetInlineEnd: 0,
        height: 'calc(60px + env(safe-area-inset-bottom, 0px))',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        background: 'color-mix(in srgb, var(--nav-bg, var(--navy)) 96%, transparent)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        borderTop: '1px solid rgba(255,255,255,0.10)',
        zIndex: 45,
        display: 'none',
        alignItems: 'center',
        justifyContent: 'space-around',
        boxShadow: '0 -4px 20px rgba(0,0,0,0.35)',
      }}>
        {bottomNavLinks}

        {/* Quick Menu Button to open Drawer */}
        <button
          type="button"
          onClick={() => setMob(true)}
          style={{
            background: 'none', border: 'none', cursor: 'pointer',
            flex: 1, minWidth: 0, height: 56,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3,
            color: 'rgba(255,255,255,0.60)',
            fontFamily: 'inherit',
          }}
          aria-label={t('More Options')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/>
          </svg>
          <span style={{ fontSize: 10, fontWeight: 500, letterSpacing: '0.2px' }}>{t('More')}</span>
        </button>
      </nav>

      {/* ── Edit Profile Modal ───────────────────────────────── */}
      {editProfile && (
        <div onClick={() => !profileSaving && setEditProfile(false)} className="modal-backdrop-in" style={{
          position: 'fixed', inset: 0, zIndex: 200,
          background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(6px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        }}>
          <div onClick={e => e.stopPropagation()} className="modal-panel modal-panel-in" style={{
            background: 'var(--card)', border: '1px solid var(--border)',
            borderRadius: 14, width: '100%', maxWidth: 440,
            boxShadow: '0 8px 40px rgba(0,0,0,0.15)', overflow: 'hidden',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
              <h2 style={{ fontSize: 15, fontWeight: 700, color: 'var(--t1)', margin: 0 }}>{t('Edit Profile')}</h2>
              <button onClick={() => setEditProfile(false)} disabled={profileSaving} aria-label={t('Close')} style={{ background: 'none', border: '1px solid var(--border)', borderRadius: 6, width: 28, height: 28, cursor: 'pointer', color: 'var(--t3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                onMouseEnter={e => { e.currentTarget.style.background = 'var(--red-bg)'; e.currentTarget.style.color = 'var(--red)'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'none'; e.currentTarget.style.color = 'var(--t3)'; }}
              ><X size={14} /></button>
            </div>

            <div style={{ padding: '20px' }}>
              <form onSubmit={async e => {
                e.preventDefault();
                const errs = {};
                if (!profileForm.name.trim()) errs.name = t('Name is required');
                if (!profileForm.username.trim()) {
                  errs.username = t('Username is required');
                } else {
                  const usernameError = validateUsernameClient(profileForm.username, t);
                  if (usernameError) errs.username = usernameError;
                  else if (usernameStatus === 'taken') errs.username = t('This username is already taken');
                  else if (usernameStatus === 'checking') errs.username = t('Checking availability…');
                }
                if (profileForm.newPassword) {
                  if (!profileForm.currentPassword) errs.currentPassword = t('Required to change password');
                  const passwordError = getPasswordStrengthError(profileForm.newPassword, t);
                  if (passwordError) errs.newPassword = passwordError;
                  if (profileForm.newPassword !== profileForm.confirmPassword) errs.confirmPassword = t('Passwords do not match');
                }
                setProfileErrors(errs);
                if (Object.keys(errs).length) return;
                setProfileSaving(true);
                try {
                  const payload = {
                    name: profileForm.name.trim(),
                    username: profileForm.username.trim().toLowerCase(),
                  };
                  if (profileForm.newPassword) {
                    payload.currentPassword = profileForm.currentPassword;
                    payload.newPassword = profileForm.newPassword;
                  }
                  const res = await updateMyProfile(payload);
                  // A password change returns a fresh session (old one is revoked).
                  if (payload.newPassword && res?.data?.user?.tenantId) adoptSessionResponse?.(res.data);
                  refreshUser?.();
                  toast.success(t('Profile updated successfully'));
                  setEditProfile(false);
                } catch (err) {
                  const msg = err.response?.data?.message || t('Failed to update profile');
                  const field = err.response?.data?.field;
                  if (field === 'username' || msg.toLowerCase().includes('username')) {
                    setProfileErrors({ username: msg });
                  } else if (msg.toLowerCase().includes('password')) {
                    setProfileErrors({ currentPassword: msg });
                  } else {
                    toast.error(msg);
                  }
                } finally {
                  setProfileSaving(false);
                }
              }} noValidate>

                {/* Name */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--t3)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.3px' }}>{t('Display Name')}</label>
                  <input value={profileForm.name} onChange={e => setProfileForm(f => ({ ...f, name: e.target.value }))} placeholder={t('Your name')}
                    style={{ width: '100%', padding: '10px 13px', fontSize: 13, border: `1px solid ${profileErrors.name ? 'var(--red-bd)' : 'var(--border)'}`, borderRadius: 8, outline: 'none', background: 'var(--card)', color: 'var(--t1)', boxSizing: 'border-box', fontFamily: 'inherit' }}
                    onFocus={e => { e.target.style.borderColor = 'var(--navy)'; e.target.style.boxShadow = '0 0 0 3px color-mix(in srgb, var(--navy) 10%, transparent)'; }}
                    onBlur={e => { e.target.style.borderColor = profileErrors.name ? 'var(--red-bd)' : 'var(--border)'; e.target.style.boxShadow = 'none'; }} />
                  {profileErrors.name && <p style={{ fontSize: 11, color: 'var(--red)', marginTop: 4 }}>{profileErrors.name}</p>}
                </div>

                <div style={{ marginBottom: 16 }}>
                  <UsernameField
                    label={t('Username')}
                    value={profileForm.username}
                    onChange={(v) => setProfileForm((f) => ({ ...f, username: v }))}
                    error={profileErrors.username}
                    required
                    optionalHint={false}
                    currentUsername={user?.username || ''}
                    disabled={profileSaving}
                    onAvailabilityChange={setUsernameStatus}
                  />
                </div>

                <div style={{ height: 1, background: 'var(--border)', margin: '18px 0 14px' }} />
                <p style={{ fontSize: 12, fontWeight: 600, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.3px', marginBottom: 14 }}>
                  {t('Change Password')} <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>{t('(optional)')}</span>
                </p>

                <PasswordInput
                  label={t('Current Password')}
                  value={profileForm.currentPassword}
                  onChange={e => setProfileForm(f => ({ ...f, currentPassword: e.target.value }))}
                  placeholder={t('Enter current password')}
                  error={profileErrors.currentPassword}
                  autoComplete="current-password"
                  fieldStyle={{ marginBottom: 12 }}
                />

                <PasswordInput
                  label={t('New Password')}
                  value={profileForm.newPassword}
                  onChange={e => setProfileForm(f => ({ ...f, newPassword: e.target.value }))}
                  placeholder={t(PASSWORD_REQUIREMENTS_HINT)}
                  error={profileErrors.newPassword}
                  autoComplete="new-password"
                  fieldStyle={{ marginBottom: 12 }}
                />

                <PasswordInput
                  label={t('Confirm New Password')}
                  value={profileForm.confirmPassword}
                  onChange={e => setProfileForm(f => ({ ...f, confirmPassword: e.target.value }))}
                  placeholder={t('Repeat new password')}
                  error={profileErrors.confirmPassword}
                  autoComplete="new-password"
                  fieldStyle={{ marginBottom: 24 }}
                />

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button type="button" onClick={() => setEditProfile(false)} disabled={profileSaving}
                    style={{ padding: '9px 18px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--t2)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                    {t('Cancel')}
                  </button>
                  <button type="submit" disabled={profileSaving}
                    style={{ padding: '9px 22px', borderRadius: 8, border: 'none', background: 'linear-gradient(135deg, var(--navy), var(--navy-2))', color: '#fff', fontSize: 13, fontWeight: 700, cursor: profileSaving ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: profileSaving ? 0.7 : 1, display: 'flex', alignItems: 'center', gap: 6 }}>
                    {profileSaving
                      ? <><span style={{ width: 12, height: 12, border: '2px solid rgba(255,255,255,0.3)', borderTopColor: '#fff', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.6s linear infinite' }} />{t('Saving…')}</>
                      : t('Save Changes')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* i18n-ignore */}
      <style>{`
        #tab-nav-bar .tab-nav-scroll::-webkit-scrollbar { display: none; }
        #desk-search > * { width: 100% !important; max-width: 100% !important; flex: none !important; }
        .bot-btn { padding-inline: 8px 14px !important; gap: 8px; }
        .bot-btn-badge { display: none; }
        @media (max-width: 1280px) { #prof-text, #prof-arrow { display: none !important; } }
        @media (max-width: 1024px) {
          .app-topbar { max-width: 100%; }
          .topbar-inner {
            height: 56px !important;
            padding: 0 12px !important;
            gap: 6px !important;
            min-width: 0;
            max-width: 100%;
          }
          .nav-logo-box { width: 34px !important; height: 34px !important; border-radius: 8px !important; }
          .nav-logo-text { display: none !important; }
          .nav-location-switcher {
            flex: 1 1 auto !important;
            min-width: 0 !important;
            max-width: 180px;
            margin-inline-start: 0 !important;
            overflow: hidden;
          }
          .nav-location-switcher > div {
            width: 100% !important;
            max-width: 100% !important;
          }
          .topbar-actions { gap: 4px !important; }
          .topbar-actions > button:not(.topbar-profile),
          .topbar-notif > div > button.notif-bell-trigger {
            width: 36px !important;
            height: 36px !important;
            min-height: 36px !important;
            flex-shrink: 0;
          }
          .topbar-profile {
            padding: 2px !important;
            min-height: 36px !important;
            width: auto !important;
            height: auto !important;
            flex-shrink: 0;
          }
          .bot-btn { padding: 0 !important; }
          .bot-btn-label { display: none; }
          .bot-btn-badge { display: flex; }
          #tab-nav-bar, #desk-search { display: none !important; }
          #mob-btn, #mob-search-btn, .mobile-bottom-nav { display: flex !important; }
        }
        @media (max-width: 640px) {
          /* Guides and What's new are in the More menu on a phone. */
          .topbar-actions > [data-walkthrough="help-btn"],
          .topbar-actions > .whats-new-btn { display: none !important; }
          .topbar-actions { gap: 8px !important; }
          .topbar-inner { gap: 8px !important; }
        }
        @media (max-width: 380px) {
          #mob-btn { display: none !important; }
        }
      `}</style>
    </div>
  );
}

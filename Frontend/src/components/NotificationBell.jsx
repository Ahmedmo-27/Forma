import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  getNotifications,
  getUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
} from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { I18nContext, useI18n } from '../i18n/useI18n';
import { localizeNotification } from '../lib/notificationLocalize';
import FollowUpReminder from './FollowUpReminder';
import { REMINDER_TOAST, nextReminder } from '../lib/followUpReminder';

/** The last unread count per person. Every page mounts its own bell, so it lives outside them. */
const seenUnread = new Map();

function timeAgo(date, t) {
  const diff = Date.now() - new Date(date).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t('just now');
  if (mins < 60) return t('{count}m ago', { count: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t('{count}h ago', { count: hrs });
  const days = Math.floor(hrs / 24);
  return t('{count}d ago', { count: days });
}

/** Keep the panel inside the viewport on every screen size. */
function computeNotifPanelRect(anchorEl, {
  preferredWidth = 320,
  preferredMaxHeight = 400,
  gap = 8,
  margin = 12,
} = {}) {
  if (!anchorEl || typeof window === 'undefined') return null;

  const rect = anchorEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(preferredWidth, Math.max(0, vw - margin * 2));
  const isRtl = document.documentElement.getAttribute('dir') === 'rtl';

  // Prefer aligning the panel's inline-end with the trigger's inline-end.
  let left = isRtl ? rect.left : rect.right - width;
  if (left < margin) left = margin;
  if (left + width > vw - margin) left = Math.max(margin, vw - margin - width);

  const spaceBelow = Math.max(0, vh - rect.bottom - gap);
  const spaceAbove = Math.max(0, rect.top - gap);
  const openUp = spaceBelow < 200 && spaceAbove > spaceBelow;

  if (openUp) {
    return {
      top: undefined,
      bottom: Math.max(margin, vh - rect.top + 4),
      left,
      width,
      maxHeight: Math.min(preferredMaxHeight, Math.max(140, spaceAbove - 4)),
    };
  }

  const top = Math.min(rect.bottom + gap, Math.max(margin, vh - margin - 140));
  return {
    top,
    bottom: undefined,
    left,
    width,
    maxHeight: Math.min(preferredMaxHeight, Math.max(140, spaceBelow - 4)),
  };
}

export default function NotificationBell({ variant = 'bar' }) {
  const navigate = useNavigate();
  const i18n = useI18n();
  const { t } = i18n;
  const { user } = useAuth();
  const userId = user?._id || user?.id;
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(false);
  const [panelRect, setPanelRect] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const latest = useRef({});

  const fetchCount = useCallback(async () => {
    try {
      const res = await getUnreadCount();
      const unread = res.data.count ?? 0;
      setCount(unread);
      const grew = unread > (seenUnread.get(userId) ?? 0);
      seenUnread.set(userId, unread);
      if (!grew) return;
      const list = await getNotifications({ limit: 30, page: 1 });
      const reminder = nextReminder(list.data.notifications ?? []);
      if (!reminder) return;
      toast.custom((item) => (
        // Toasts render outside the language provider, so hand the language over.
        <I18nContext.Provider value={latest.current.i18n}>
          <FollowUpReminder notification={reminder} visible={item.visible}
            onOpen={() => { toast.dismiss(item.id); latest.current.open(reminder); }}
            onDismiss={() => toast.dismiss(item.id)} />
        </I18nContext.Provider>
      ), { id: REMINDER_TOAST, duration: Infinity });
    } catch { /* silent */ }
  }, [userId]);

  const fetchNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getNotifications({ limit: 30, page: 1 });
      setNotifications(res.data.notifications ?? []);
    } catch { /* silent */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    fetchCount();
    const interval = setInterval(() => {
      if (!document.hidden) fetchCount();
    }, 60000);
    const onVisible = () => {
      if (!document.hidden) fetchCount();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchCount]);

  const updatePanelRect = useCallback(() => {
    setPanelRect(computeNotifPanelRect(triggerRef.current));
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPanelRect(null);
      return undefined;
    }
    updatePanelRect();
    window.addEventListener('resize', updatePanelRect);
    window.addEventListener('scroll', updatePanelRect, true);
    return () => {
      window.removeEventListener('resize', updatePanelRect);
      window.removeEventListener('scroll', updatePanelRect, true);
    };
  }, [open, updatePanelRect]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      const inRoot = rootRef.current?.contains(e.target);
      const inPanel = panelRef.current?.contains(e.target);
      if (!inRoot && !inPanel) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      fetchNotifications();
      fetchCount();
    }
  };

  const handleClick = async (n) => {
    if (!n.read) {
      try {
        await markNotificationRead(n._id);
        setCount((c) => Math.max(0, c - 1));
        setNotifications((prev) =>
          prev.map((item) => (item._id === n._id ? { ...item, read: true } : item))
        );
      } catch { /* silent */ }
    }
    setOpen(false);
    if (n.type === 'maintenance_due') {
      const locationId = n.metadata?.locationId;
      navigate(locationId ? `/maintenance?locationId=${encodeURIComponent(locationId)}` : '/maintenance');
      return;
    }
    if (n.type === 'subscription_reminder' || n.type === 'subscription_overdue') {
      // Owner / GM / Accountant all have accounting access; owner settings is Owner-only.
      navigate('/accounting/dashboard');
      return;
    }
    if (n.type === 'package_payment_overdue') {
      const memberId = n.member?.systemId || n.member?._id;
      if (memberId) {
        navigate(`/members/${memberId}?tab=packages`);
        return;
      }
    }
    if (n.type === 'lead_followups_due') {
      navigate('/sales/pipeline?view=today');
      return;
    }
    if (n.type === 'pt_interest') {
      navigate('/coach/pt-app');
      return;
    }
    if (n.type === 'sales_rep_request_pending') {
      navigate('/sales/requests');
      return;
    }
    if (n.type === 'coach_rep_request_pending') {
      navigate('/tasks');
      return;
    }
    if (n.type === 'task_assigned' || n.title?.toLowerCase() === 'tasks') {
      navigate('/tasks');
      return;
    }
    const memberId = n.member?.systemId || n.member?._id;
    if (!memberId) return;
    const tab = (n.type === 'package_exception_pending' || n.type === 'package_exception_resolved') ? '?tab=packages'
      : n.type === 'coaching_form_clip' ? '?tab=plans' : '';
    navigate(`/members/${memberId}${tab}`);
  };

  useLayoutEffect(() => { latest.current = { open: handleClick, i18n }; });

  const handleMarkAll = async () => {
    try {
      await markAllNotificationsRead();
      setCount(0);
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch { /* silent */ }
  };

  const isDrawer = variant === 'drawer';

  const panel = open && panelRect ? (
    <div
      ref={panelRef}
      className="overlay-in notif-panel"
      role="dialog"
      aria-label={t('Notifications')}
      style={{
        position: 'fixed',
        top: panelRect.top,
        bottom: panelRect.bottom,
        left: panelRect.left,
        width: panelRect.width,
        maxWidth: `calc(100vw - 24px)`,
        maxHeight: panelRect.maxHeight,
        background: 'var(--card)',
        border: '1px solid var(--border)',
        borderRadius: 8,
        boxShadow: '0 4px 20px rgba(0,0,0,0.12)',
        zIndex: 1200,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        insetInlineEnd: 'auto',
      }}
    >
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 8, padding: '10px 14px', borderBottom: '1px solid var(--border)',
        flexShrink: 0,
      }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{t('Notifications')}</span>
        {count > 0 && (
          <button
            type="button"
            className="notif-mark-all"
            onClick={handleMarkAll}
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              fontSize: 11, fontWeight: 600, color: 'var(--blue)', fontFamily: 'inherit',
              flexShrink: 0, padding: 0, height: 'auto', width: 'auto',
            }}
          >
            {t('Mark all read')}
          </button>
        )}
      </div>

      <div className="notif-list" style={{ overflowY: 'auto', flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {loading ? (
          <div style={{ padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--t4)' }}>{t('Loading…')}</div>
        ) : !notifications.length ? (
          <div style={{ padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--t4)' }}>{t('No notifications')}</div>
        ) : (
          notifications.map((n) => {
            const copy = localizeNotification(n, t);
            return (
              <button
                type="button"
                key={n._id}
                className="notif-item"
                onClick={() => handleClick(n)}
                style={{
                  display: 'block', width: '100%', maxWidth: '100%', boxSizing: 'border-box',
                  textAlign: 'start', padding: '10px 14px',
                  border: 'none', borderBottom: '1px solid var(--border)',
                  background: n.read ? 'var(--card)' : 'color-mix(in srgb, var(--navy) 6%, transparent)',
                  cursor: 'pointer', fontFamily: 'inherit',
                  transition: 'background 0.1s',
                  height: 'auto', minHeight: 0, flexShrink: 0,
                }}
                onMouseEnter={e => e.currentTarget.style.background = 'color-mix(in srgb, var(--navy) 25%, transparent)'}
                onMouseLeave={e => e.currentTarget.style.background = n.read ? 'var(--card)' : 'color-mix(in srgb, var(--navy) 6%, transparent)'}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t1)', marginBottom: 2, wordBreak: 'break-word' }}>{copy.title}</div>
                <div style={{ fontSize: 12, color: 'var(--t3)', marginBottom: 4, wordBreak: 'break-word', whiteSpace: 'normal' }}>{copy.message}</div>
                <div style={{ fontSize: 10, color: 'var(--t4)' }}>{timeAgo(n.createdAt, t)}</div>
              </button>
            );
          })
        )}
      </div>
    </div>
  ) : null;

  return (
    <div ref={rootRef} style={{ position: 'relative', width: isDrawer ? '100%' : 'auto' }}>
      <button
        ref={triggerRef}
        type="button"
        className="notif-bell-trigger"
        onClick={handleOpen}
        aria-label={t('Notifications')}
        aria-haspopup="dialog"
        aria-expanded={open}
        style={{
          position: 'relative',
          background: 'color-mix(in srgb, var(--navy) 7%, transparent)',
          border: '1px solid rgba(255,255,255,0.12)',
          borderRadius: 8,
          width: isDrawer ? '100%' : 42,
          height: 42,
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: isDrawer ? 'flex-start' : 'center',
          gap: isDrawer ? 10 : 0,
          padding: isDrawer ? '0 12px' : 0,
          transition: 'background 0.12s',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.background = 'color-mix(in srgb, var(--navy) 10%, transparent)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = 'color-mix(in srgb, var(--navy) 7%, transparent)'; }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.80)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {isDrawer && (
          <span style={{ fontSize: 13, fontWeight: 600, color: 'rgba(255,255,255,0.85)' }}>{t('Notifications')}</span>
        )}
        {count > 0 && (
          <span style={{
            position: 'absolute', top: -4, insetInlineEnd: -4,
            minWidth: 16, height: 16, borderRadius: 8,
            background: '#ef4444', color: '#fff',
            fontSize: 10, fontWeight: 700,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '0 4px',
          }}>
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {panel && createPortal(panel, document.body)}
    </div>
  );
}

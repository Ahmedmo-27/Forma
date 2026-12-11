import { CalendarX2 } from 'lucide-react';
import { fmtDate } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { memberPtState } from '../../lib/progress';

/**
 * "PT ended" notice for coaching screens (coaching phase C4, docs/COACHING_PLANS_PLAN.md §4 and §6.2).
 *   <PtExpiredBanner access={access} />   `access` from GET /api/coaching/plans/:kind/member/:id
 *   <PtExpiredBanner member={member} />   a member with pt_subscriptions
 * Shows only when the member has no active PT period: plans are read-only, published plans were hidden from the
 * member automatically, and the coach can still show or hide them. Renders nothing otherwise. Read-only.
 */
export default function PtExpiredBanner({ access, member, allowWithoutActivePt = false, style }) {
  const { t, lang } = useI18n();
  const state = member ? memberPtState(member) : null;
  const expired = access ? access.reason === 'no_active_pt' || (!access.activePt && state?.hadPt && !state?.active) : state?.hadPt && !state?.active;
  if (!expired || allowWithoutActivePt) return null;
  const endedOn = state?.latest?.endDate;

  return (
    <div
      role="status"
      style={{
        display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 14px', borderRadius: 10,
        border: '1px solid color-mix(in srgb, var(--amber, #b45309) 40%, transparent)',
        background: 'color-mix(in srgb, var(--amber, #b45309) 8%, transparent)', color: 'var(--t1)', ...style,
      }}
    >
      <CalendarX2 size={18} color="var(--amber, #b45309)" style={{ flexShrink: 0, marginTop: 1 }} />
      <div style={{ display: 'grid', gap: 2, textAlign: 'start' }}>
        <strong style={{ fontSize: 13 }}>
          {endedOn ? t('PT period ended on {date}', { date: fmtDate(endedOn, lang) }) : t('This member has no active PT period')}
        </strong>
        <span style={{ fontSize: 12.5, color: 'var(--t2)' }}>
          {t('Plans are read-only until the PT is renewed. Published plans were hidden from the member automatically; you can still show or hide them.')}
        </span>
      </div>
    </div>
  );
}

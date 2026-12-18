import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquare } from 'lucide-react';
import { Btn, Card, CardHeader } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';

const PAGE = 8;

/**
 * PT Clients → workouts from the last 14 days that have no coach note yet (backend: adherence.reviewQueue).
 * Each opens the member's Plans tab, where the coach writes the note under the workout.
 */
export default function ReviewQueue({ queue }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const [shown, setShown] = useState(PAGE);
  if (!queue) return null;
  const items = queue.items || [];
  const target = queue.responseTargetHours;
  // Waiting longer than the gym's target (none when the gym has no target).
  const isLate = (item) => Boolean(target && item.sentAt && Date.now() - new Date(item.sentAt).getTime() > target * 3600000);
  return (
    <Card>
      <CardHeader
        title={t('Workouts waiting for your note ({count})', { count: queue.total ?? items.length })}
        sub={t('Workouts from the last 14 days, form clips and weekly check-ins, from clients with active PT. A note clears it from this list.')}
      />
      {items.length === 0 ? (
        <div style={{ fontSize: 12.5, color: 'var(--t4)' }}>{t('Every recent workout has a note. Nice work.')}</div>
      ) : (
        <div style={{ display: 'grid', gap: 6 }}>
          {items.slice(0, shown).map((item) => (
            <Link
              key={item.logId}
              to={`/members/${item.memberId}?tab=plans`}
              style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, textDecoration: 'none', color: 'var(--t2)', fontSize: 13 }}
            >
              <MessageSquare size={14} color="var(--t3)" aria-hidden="true" />
              <b style={{ color: 'var(--t1)' }}><bdi>{item.name}</bdi></b>
              <span>{fmtDate(`${item.date}T12:00:00`, { weekday: 'short', day: '2-digit', month: 'short' })}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <bdi>{item.title || (item.kind === 'self' ? t('Logged alone') : item.kind === 'clip' ? t('Form clip') : item.kind === 'checkin' ? t('Weekly check-in') : t('Plan workout'))}</bdi>
                {item.kind !== 'clip' && item.kind !== 'checkin' && <>{' · '}{t('{count} sets', { count: item.sets })}</>}
              </span>
              {item.kind === 'self' && <span style={{ fontSize: 11, color: 'var(--t3)' }}>{t('My training')}</span>}
              {item.kind === 'clip' && <span style={{ fontSize: 11, color: 'var(--t3)' }}>{t('Form clip')}</span>}
              {isLate(item) && <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--amber)' }}>{t('Late')}</span>}
            </Link>
          ))}
          {items.length > shown && <Btn size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}>{t('Show more')}</Btn>}
        </div>
      )}
    </Card>
  );
}

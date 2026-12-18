import { useEffect, useState } from 'react';
import { Alert, Card, CardHeader, Spinner } from '../ui';
import { getMemberCheckIns } from '../../api/coachingOversight';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { CoachNote } from './adherence/WorkoutLogList';

/**
 * Member profile → Plans: the weekly check-ins the member sent from the app (energy, sleep, stress 1-5, optional
 * weight, one comment). Shown only while PT is active; the coach answers each with a note.
 */
export default function MemberCheckIns({ memberId }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const [state, setState] = useState({ data: null, error: null });

  useEffect(() => {
    let alive = true;
    setState({ data: null, error: null });
    getMemberCheckIns(memberId)
      .then((res) => { if (alive) setState({ data: res.data, error: null }); })
      .catch((err) => { if (alive) setState({ data: null, error: err?.response?.data?.message || t('Could not load weekly check-ins') }); });
    return () => { alive = false; };
  }, [memberId, t]);

  if (state.data && (!state.data.activePt || !state.data.checkIns.length)) return null;
  const score = (label, value) => <span>{label} <b style={{ color: 'var(--t1)' }}>{value}/5</b></span>;
  return (
    <Card>
      <CardHeader title={t('Weekly check-ins')} sub={t('How the member says their week went. 1 is low, 5 is high.')} />
      {state.error && <Alert type="error">{state.error}</Alert>}
      {!state.error && !state.data && <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}><Spinner /></div>}
      {state.data && (
        <div style={{ display: 'grid', gap: 10 }}>
          {state.data.checkIns.map((c) => (
            <div key={c.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, display: 'grid', gap: 6 }}>
              <div style={{ fontSize: 13, color: 'var(--t2)', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <b style={{ color: 'var(--t1)' }}>{t('Week of {date}', { date: fmtDate(`${c.weekKey}T12:00:00`, { day: '2-digit', month: 'short' }) })}</b>
                {score(t('Energy'), c.energy)}
                {score(t('Sleep'), c.sleep)}
                {score(t('Stress'), c.stress)}
                {c.weightKg != null && <span>{t('Weight')} <b style={{ color: 'var(--t1)' }}>{t('{value} kg', { value: c.weightKg })}</b></span>}
              </div>
              {c.comment && <div style={{ fontSize: 12.5, color: 'var(--t2)' }}><bdi>{c.comment}</bdi></div>}
              <CoachNote memberId={memberId} workout={{ kind: 'checkin', logId: c.id, feedback: c.feedback }} />
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

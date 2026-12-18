import { useEffect, useState } from 'react';
import { Alert, Card, CardHeader, Spinner } from '../ui';
import { getMemberOwnWorkouts } from '../../api/ptApp';
import { useI18n } from '../../i18n/useI18n';
import WorkoutLogList from './adherence/WorkoutLogList';

/** Member profile → Plans: workouts this member logged alone in My training. The server sends them only while PT is active. */
export default function MemberOwnWorkouts({ memberId }) {
  const { t } = useI18n();
  const [state, setState] = useState({ data: null, error: null });

  useEffect(() => {
    let alive = true;
    setState({ data: null, error: null });
    getMemberOwnWorkouts(memberId)
      .then((res) => { if (alive) setState({ data: res.data, error: null }); })
      .catch((err) => { if (alive) setState({ data: null, error: err?.response?.data?.message || t('Could not load logged workouts') }); });
    return () => { alive = false; };
  }, [memberId, t]);

  if (state.data && !state.data.activePt) return null;
  return (
    <Card>
      <CardHeader title={t('Workouts they logged themselves')} sub={t('Visible to you only while their PT is active')} />
      {state.error && <Alert type="error">{state.error}</Alert>}
      {!state.error && !state.data && <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}><Spinner /></div>}
      {state.data && (state.data.workouts.length
        ? <WorkoutLogList workouts={state.data.workouts} memberId={memberId} />
        : <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('No workouts logged yet')}</div>)}
    </Card>
  );
}

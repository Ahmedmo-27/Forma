import { useEffect, useState } from 'react';
import { Alert, Card, CardHeader, Spinner } from '../../ui';
import { getMemberAdherence } from '../../../api/coachingOversight';
import { useI18n } from '../../../i18n/useI18n';
import WorkoutLogList from './WorkoutLogList';

/** Member profile → Plans: the workouts this member logged in the app over the last 90 days. */
export default function MemberWorkoutLogs({ memberId }) {
  const { t } = useI18n();
  const [state, setState] = useState({ workouts: null, error: null });

  useEffect(() => {
    let alive = true;
    setState({ workouts: null, error: null });
    getMemberAdherence(memberId, 90)
      .then((res) => { if (alive) setState({ workouts: res.data.workouts || [], error: null }); })
      .catch((err) => { if (alive) setState({ workouts: null, error: err?.response?.data?.message || t('Could not load logged workouts') }); });
    return () => { alive = false; };
  }, [memberId, t]);

  return (
    <Card>
      <CardHeader title={t('Logged workouts (last 90 days)')} />
      {state.error && <Alert type="error">{state.error}</Alert>}
      {!state.error && !state.workouts && <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}><Spinner /></div>}
      {state.workouts && <WorkoutLogList workouts={state.workouts} memberId={memberId} />}
    </Card>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Spinner, Alert } from '../../../components/ui';
import { getMemberPlans } from '../../../api/coaching';
import { useI18n } from '../../../i18n/useI18n';
import WorkoutPlansSection from '../../../components/coaching/WorkoutPlansSection';
import MemberWorkoutLogs from '../../../components/coaching/adherence/MemberWorkoutLogs';
import MemberOwnWorkouts from '../../../components/coaching/MemberOwnWorkouts';
import MemberFormClips from '../../../components/coaching/MemberFormClips';
import MemberCheckIns from '../../../components/coaching/MemberCheckIns';
import MemberMonthlyReport from '../../../components/coaching/MemberMonthlyReport';
import NutritionPlansSection from '../../../components/coaching/NutritionPlansSection';

/**
 * Member profile → Plans: the member's workout plans (C2) and nutrition plans (C3), with what this user may do.
 * The shell loads both kinds once; each section renders its own list, "new plan" and builder links.
 */
export default function PlansTab({ member, user, hasFeature }) {
  const { t } = useI18n();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const showWorkouts = typeof hasFeature !== 'function' || hasFeature('coaching_workouts');
  const showNutrition = typeof hasFeature !== 'function' || hasFeature('coaching_nutrition');

  const showOwn = typeof hasFeature !== 'function' || hasFeature('app_training');

  // Each kind has its own module and endpoint; `access` is the same for both (it depends on the member).
  const load = useCallback(async () => {
    try {
      const [workout, nutrition] = await Promise.all([
        showWorkouts ? getMemberPlans('workout', member._id) : null,
        showNutrition ? getMemberPlans('nutrition', member._id) : null,
      ]);
      const first = (workout || nutrition)?.data;
      setData({
        access: first?.access || { canEdit: false, canToggleVisibility: false },
        workoutPlans: workout?.data.plans || [],
        nutritionPlans: nutrition?.data.plans || [],
      });
      setError(null);
    } catch (err) {
      setError(err?.response?.data?.message || t('Failed to load plans'));
    }
  }, [member._id, showWorkouts, showNutrition, t]);

  useEffect(() => { load(); }, [load]);

  if (error) return <Alert type="error">{error}</Alert>;
  if (!data) return <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner /></div>;

  const { access, workoutPlans, nutritionPlans } = data;

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {(showWorkouts || showNutrition) && !access.canEdit && (
        <Alert type="info">
          {access.reason === 'no_active_pt'
            ? t('This member has no active PT period. Plans can be hidden or unhidden, but not changed.')
            : t('You can view these plans but not change them.')}
        </Alert>
      )}
      {showWorkouts && (
        <WorkoutPlansSection member={member} user={user} access={access} plans={workoutPlans} onRefresh={load} />
      )}
      {showWorkouts && workoutPlans.length > 0 && <MemberWorkoutLogs memberId={member._id} />}
      {showWorkouts && <MemberFormClips memberId={member._id} />}
      {showWorkouts && <MemberCheckIns memberId={member._id} />}
      {showWorkouts && <MemberMonthlyReport member={member} />}
      {showOwn && <MemberOwnWorkouts memberId={member._id} />}
      {showNutrition && (
        <NutritionPlansSection member={member} user={user} access={access} plans={nutritionPlans} onRefresh={load} />
      )}
    </div>
  );
}

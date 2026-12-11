import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dumbbell, Plus, ExternalLink } from 'lucide-react';
import { Btn, Card, CardHeader, EmptyState } from '../ui';
import PlanLifecycleControls, { PlanStatusBadge } from './PlanLifecycleControls';
import NewWorkoutPlanModal from './workout/NewWorkoutPlanModal';
import { goalLabels } from './workout/workoutLabels';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';

/**
 * The member's workout plans on the Plans tab (docs/COACHING_PLANS_PLAN.md §5 C2): status, dates, version,
 * a link to the builder and the lifecycle controls. "New workout plan" (blank, from a template, or a copy of an
 * earlier plan) when the user may edit. `plans` are summaries from /api/coaching/plans/workout/member/:id.
 */
export default function WorkoutPlansSection({ member, plans = [], access, onRefresh }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const goals = goalLabels(t);

  const open = (id) => navigate(`/coach/plans/workout/${id}`);
  const dates = (p) => {
    if (!p.startDate && !p.endDate) return null;
    if (!p.endDate) return t('From {start}', { start: fmtDate(p.startDate) });
    return t('{start} to {end}', { start: p.startDate ? fmtDate(p.startDate) : '…', end: fmtDate(p.endDate) });
  };

  return (
    <Card>
      <CardHeader title={t('Workout plans')}>
        {access?.canEdit && (
          <Btn size="sm" onClick={() => setCreating(true)}>
            <Plus size={13} /> {t('New workout plan')}
          </Btn>
        )}
      </CardHeader>

      {plans.length === 0 ? (
        <EmptyState
          icon={Dumbbell}
          message={t('No workout plans yet')}
          sub={access?.canEdit ? t('Start from scratch, a gym template or an earlier plan.') : null}
        />
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {plans.map((p) => (
            <div
              key={p.id}
              style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'grid', gap: 8, background: 'var(--card, #fff)' }}
            >
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
                  <button
                    type="button"
                    onClick={() => open(p.id)}
                    style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', textAlign: 'start', fontFamily: 'inherit', fontSize: 15, fontWeight: 700, color: 'var(--navy)' }}
                  >
                    {p.title}
                  </button>
                  <span style={{ fontSize: 12, color: 'var(--t3)' }}>
                    {[goals[p.goal] || null, dates(p), p.coachName ? t('Coach: {name}', { name: p.coachName }) : null].filter(Boolean).join(' · ')}
                  </span>
                </div>
                <PlanStatusBadge plan={p} />
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <Btn size="sm" variant="outline" onClick={() => open(p.id)}>
                  <ExternalLink size={13} /> {p.canEdit ? t('Open builder') : t('View plan')}
                </Btn>
                <PlanLifecycleControls plan={p} onChange={() => onRefresh?.()} />
              </div>
            </div>
          ))}
        </div>
      )}

      {creating && (
        <NewWorkoutPlanModal
          member={member}
          plans={plans}
          onClose={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); open(id); }}
        />
      )}
    </Card>
  );
}

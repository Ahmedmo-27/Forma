import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, ArrowRight, Copy, Plus, Save, Trash2, BookmarkPlus, Printer } from 'lucide-react';
import Layout from '../../../components/Layout';
import usePageTitle from '../../../hooks/usePageTitle';
import { Alert, Btn, Card, Input, PageHeader, Select, Spinner, Textarea } from '../../../components/ui';
import PlanLifecycleControls, { PlanStatusBadge } from '../../../components/coaching/PlanLifecycleControls';
import PlanExerciseCard from '../../../components/coaching/workout/PlanExerciseCard';
import ExercisePicker from '../../../components/coaching/workout/ExercisePicker';
import SaveTemplateModal from '../../../components/coaching/workout/SaveTemplateModal';
import PlanPrintView from '../../../components/coaching/PlanPrintView';
import { goalLabels, problemMessage, weekdayShortLabels } from '../../../components/coaching/workout/workoutLabels';
import { getWorkoutPlan, updateWorkoutPlan } from '../../../api/coachingWorkouts';
import { getExerciseDevices } from '../../../api/endpoints';
import { useI18n } from '../../../i18n/useI18n';
import { useAuth } from '../../../context/AuthContext';
import useDragReorder from '../../../hooks/useDragReorder';
import { hasAccess } from '../../../lib/access';
import {
  LIMITS, PLAN_GOALS, WEEKDAYS, copyDay, dateInputValue, draftPayload, draftProblems, exerciseFromLibrary, moveItem,
  newDayKey, removeAt, replaceAt, supersetBlocks, toggleWeekday, workingSetCount,
} from '../../../lib/workoutPlan';

/**
 * Workout plan builder (docs/COACHING_PLANS_PLAN.md §5 C2). The coach edits the draft: plan details, days with
 * weekdays, exercises from the library with sets, rest, tempo, supersets, machines and notes. "Save draft" sends
 * everything at once; publishing saves pending edits first. Members only see what is published.
 * Read-only when the user may not edit (another coach's client, PT ended, view-only roles, archived plans).
 */

function detailsOf(plan) {
  return {
    title: plan.title || '',
    notes: plan.notes || '',
    startDate: dateInputValue(plan.startDate),
    endDate: dateInputValue(plan.endDate),
  };
}

function snapshotOf(details, draft) {
  return JSON.stringify({ details, draft: draftPayload(draft) });
}

const dayTab = (active) => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 8, cursor: 'pointer',
  fontSize: 13, fontWeight: 700, fontFamily: 'inherit', whiteSpace: 'nowrap',
  border: `1px solid ${active ? 'var(--navy)' : 'var(--border-md)'}`,
  background: active ? 'color-mix(in srgb, var(--navy) 10%, transparent)' : 'var(--card, #fff)',
  color: active ? 'var(--navy)' : 'var(--t2)',
});

const chip = (on, disabled) => ({
  padding: '5px 10px', borderRadius: 14, fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
  cursor: disabled ? 'default' : 'pointer',
  border: `1px solid ${on ? 'var(--navy)' : 'var(--border-md)'}`,
  background: on ? 'var(--navy)' : 'var(--card, #fff)',
  color: on ? '#fff' : 'var(--t2)',
});

export default function WorkoutPlanBuilder() {
  const { planId } = useParams();
  const navigate = useNavigate();
  const { t, isRtl } = useI18n();
  const { user } = useAuth();
  const canSaveTemplate = hasAccess(user, 'coach_templates_save');
  usePageTitle(t('Workout plan'));

  const [data, setData] = useState(null); // { plan, member, access } from the API
  const [error, setError] = useState(null);
  const [details, setDetails] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState('');
  const [activeDay, setActiveDay] = useState(0);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [templating, setTemplating] = useState(false);
  const [devices, setDevices] = useState([]);

  const goals = goalLabels(t);
  const weekdays = weekdayShortLabels(t);

  const apply = useCallback((res) => {
    const next = res.data;
    const nextDetails = detailsOf(next.plan);
    setData(next);
    setDetails(nextDetails);
    setDraft(next.plan.draft);
    setSaved(snapshotOf(nextDetails, next.plan.draft));
    setActiveDay((i) => Math.min(i, Math.max((next.plan.draft.days || []).length - 1, 0)));
  }, []);

  useEffect(() => {
    let alive = true;
    getWorkoutPlan(planId)
      .then((res) => { if (alive) { apply(res); setError(null); } })
      .catch((err) => { if (alive) setError(err?.response?.data?.message || t('Failed to load the plan')); });
    return () => { alive = false; };
  }, [planId, apply, t]);

  const readOnly = !data?.plan?.canEdit;

  useEffect(() => {
    if (readOnly) return;
    getExerciseDevices().then((res) => setDevices(res.data.devices || [])).catch(() => setDevices([]));
  }, [readOnly]);

  const dirty = Boolean(draft && details) && snapshotOf(details, draft) !== saved;
  const problems = useMemo(() => (draft ? draftProblems(draft) : []), [draft]);
  const dragExercise = useDragReorder((from, to) => setDraft((d) => ({
    ...d,
    days: d.days.map((x, k) => (k === activeDay ? { ...x, exercises: moveItem(x.exercises, from, to - from) } : x)),
  })));

  // Leaving the page (reload, close tab) with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const memberPath = data?.member ? `/members/${data.member.id}?tab=plans` : '/';
  const goBack = () => {
    if (dirty && !window.confirm(t('You have unsaved changes. Leave without saving?'))) return;
    navigate(memberPath);
  };

  /** Saves pending edits. Returns false when there is something to fix or the save failed. */
  const save = async () => {
    if (!dirty) return true;
    if (problems.length) {
      toast.error(problemMessage(problems[0], t));
      return false;
    }
    if (!details.title.trim()) {
      toast.error(t('Give the plan a title'));
      return false;
    }
    setSaving(true);
    try {
      const res = await updateWorkoutPlan(planId, {
        title: details.title.trim(),
        notes: details.notes,
        startDate: details.startDate || null,
        endDate: details.endDate || null,
        draft: draftPayload(draft),
      });
      apply(res);
      toast.success(t('Draft saved'));
      return true;
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Could not save the plan'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openTemplate = async () => {
    if (dirty && !(await save())) return;
    setTemplating(true);
  };

  if (error) {
    return (
      <Layout>
        <PageHeader title={t('Workout plan')} onBack={() => navigate(-1)} />
        <Alert type="error">{error}</Alert>
      </Layout>
    );
  }
  if (!data || !draft) {
    return <Layout><div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><Spinner /></div></Layout>;
  }

  const { plan, member, access } = data;
  const days = draft.days || [];
  const day = days[activeDay] || null;
  const setDays = (next) => setDraft((d) => ({ ...d, days: next }));
  const setDay = (next) => setDays(replaceAt(days, activeDay, next));
  const setDetail = (field) => (e) => setDetails((d) => ({ ...d, [field]: e.target.value }));
  const lifecyclePlan = { ...plan, hasUnpublishedChanges: plan.hasUnpublishedChanges || dirty };
  const PrevIcon = isRtl ? ArrowRight : ArrowLeft;
  const NextIcon = isRtl ? ArrowLeft : ArrowRight;

  const addDay = () => {
    const next = [...days, { key: newDayKey(days), name: t('Day {n}', { n: days.length + 1 }), weekdays: [], notes: '', exercises: [] }];
    setDays(next);
    setActiveDay(next.length - 1);
  };
  const duplicateDay = () => {
    const next = [...days, copyDay(day, days, t('{name} (copy)', { name: day.name }))];
    setDays(next);
    setActiveDay(next.length - 1);
  };
  const deleteDay = () => {
    if (!window.confirm(t('Delete "{name}" and its exercises?', { name: day.name || t('this day') }))) return;
    setDays(removeAt(days, activeDay));
    setActiveDay((i) => Math.max(0, i - 1));
  };
  const moveDay = (delta) => {
    const next = moveItem(days, activeDay, delta);
    if (next === days) return;
    setDays(next);
    setActiveDay(activeDay + delta);
  };
  const pickExercise = (exercise) => {
    setDraft((d) => {
      const list = d.days.map((x, i) => {
        if (i !== activeDay) return x;
        const row = exerciseFromLibrary(exercise);
        // A machine the gym linked to this exercise is the likely one.
        if (exercise.devices?.length === 1) {
          row.equipmentId = exercise.devices[0].id;
          row.equipmentLabel = exercise.devices[0].title;
        }
        return { ...x, exercises: [...(x.exercises || []), row] };
      });
      return { ...d, days: list };
    });
  };

  return (
    <Layout>
      <PageHeader title={plan.title || t('Workout plan')} onBack={goBack} backLabel={member?.name}>
        <PlanStatusBadge plan={lifecyclePlan} />
      </PageHeader>

      <div style={{ display: 'grid', gap: 14, paddingBottom: 12 }}>
        {readOnly && (
          <Alert type="info">
            {plan.status === 'archived'
              ? t('This plan is archived. It is kept as history and can no longer be changed.')
              : access.reason === 'no_active_pt'
                ? t('This member has no active PT period. Plans can be hidden or unhidden, but not changed.')
                : t('You can view this plan but not change it.')}
          </Alert>
        )}

        <Card>
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <Input label={t('Plan title')} value={details.title} maxLength={120} disabled={readOnly} onChange={setDetail('title')} />
              <Select
                label={t('Goal')}
                value={draft.goal || 'general'}
                disabled={readOnly}
                onChange={(e) => setDraft((d) => ({ ...d, goal: e.target.value }))}
                options={PLAN_GOALS.map((g) => ({ value: g, label: goals[g] }))}
              />
              <Input label={t('Start date')} type="date" value={details.startDate} disabled={readOnly} onChange={setDetail('startDate')} />
              <Input label={t('End date')} type="date" value={details.endDate} disabled={readOnly} onChange={setDetail('endDate')} />
            </div>
            <Textarea label={t('Plan notes')} rows={2} maxLength={2000} value={details.notes} disabled={readOnly} onChange={setDetail('notes')} />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <PlanLifecycleControls
                plan={lifecyclePlan}
                beforePublish={save}
                onChange={(summary) => summary && setData((d) => ({ ...d, plan: { ...d.plan, ...summary } }))}
              />
              {canSaveTemplate && (
                <Btn size="sm" variant="outline" onClick={openTemplate} disabled={saving || !days.length}>
                  <BookmarkPlus size={13} /> {t('Save as template')}
                </Btn>
              )}
              <Btn size="sm" variant="ghost" onClick={() => window.print()} disabled={!days.length}>
                <Printer size={13} /> {t('Print')}
              </Btn>
              <span style={{ fontSize: 12, color: 'var(--t3)' }}>
                {plan.version ? t('Members see version {version}. Edits stay in the draft until you publish.', { version: plan.version }) : t('Members see nothing until you publish.')}
              </span>
            </div>
          </div>
        </Card>

        {problems.length > 0 && !readOnly && (
          <Alert type="error">
            <div style={{ display: 'grid', gap: 2 }}>
              {problems.slice(0, 5).map((p) => <span key={`${p.code}-${p.day}-${p.exercise}-${p.set}`}>{problemMessage(p, t)}</span>)}
            </div>
          </Alert>
        )}

        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4 }}>
          {days.map((d, i) => (
            <button key={d.key} type="button" onClick={() => setActiveDay(i)} style={dayTab(i === activeDay)}>
              {d.name || t('Day {n}', { n: i + 1 })}
              <span style={{ fontSize: 11, fontWeight: 600, opacity: 0.7 }}>{(d.exercises || []).length}</span>
            </button>
          ))}
          {!readOnly && (
            <Btn size="sm" variant="outline" onClick={addDay} disabled={days.length >= LIMITS.days}>
              <Plus size={13} /> {t('Add day')}
            </Btn>
          )}
        </div>

        {!day && (
          <Card>
            <div style={{ textAlign: 'center', padding: 20, color: 'var(--t3)', fontSize: 13 }}>
              {readOnly ? t('This plan has no days yet.') : t('Add a training day to start, for example "Day A – Push".')}
            </div>
          </Card>
        )}

        {day && (
          <Card>
            <div style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <div style={{ flex: '1 1 220px' }}>
                  <Input label={t('Day name')} value={day.name} maxLength={80} disabled={readOnly} onChange={(e) => setDay({ ...day, name: e.target.value })} />
                </div>
                {!readOnly && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Btn size="sm" variant="outline" onClick={() => moveDay(-1)} disabled={activeDay === 0}>
                      <PrevIcon size={13} /> {t('Move earlier')}
                    </Btn>
                    <Btn size="sm" variant="outline" onClick={() => moveDay(1)} disabled={activeDay >= days.length - 1}>
                      {t('Move later')} <NextIcon size={13} />
                    </Btn>
                    <Btn size="sm" variant="outline" onClick={duplicateDay} disabled={days.length >= LIMITS.days}>
                      <Copy size={13} /> {t('Copy day')}
                    </Btn>
                    <Btn size="sm" variant="danger" onClick={deleteDay}>
                      <Trash2 size={13} /> {t('Delete day')}
                    </Btn>
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)' }}>{t('Training weekdays (optional)')}</span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {WEEKDAYS.map((w) => {
                    const on = (day.weekdays || []).includes(w);
                    return (
                      <button
                        key={w}
                        type="button"
                        aria-pressed={on}
                        disabled={readOnly}
                        onClick={() => setDay({ ...day, weekdays: toggleWeekday(day.weekdays, w) })}
                        style={chip(on, readOnly)}
                      >
                        {weekdays[w]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Textarea
                label={t('Day notes')}
                rows={2}
                maxLength={1000}
                value={day.notes || ''}
                disabled={readOnly}
                placeholder={t('Warm-up, cardio or anything else for this day')}
                onChange={(e) => setDay({ ...day, notes: e.target.value })}
              />

              <div style={{ fontSize: 12, color: 'var(--t3)' }}>
                {t('{exercises} exercises · {sets} working sets', { exercises: (day.exercises || []).length, sets: workingSetCount(day) })}
              </div>

              <div style={{ display: 'grid', gap: 10 }}>
                {supersetBlocks(day.exercises || []).map((block) => {
                  const cards = block.indexes.map((i) => {
                    const row = day.exercises[i];
                    return (
                      <div key={row.id || `${row.exerciseKind}:${row.exerciseId}:${i}`} {...dragExercise.row(i)}>
                      <PlanExerciseCard
                        gripProps={dragExercise.grip(i)}
                        row={row}
                        index={i}
                        count={day.exercises.length}
                        devices={devices}
                        readOnly={readOnly}
                        onChange={(next) => setDay({ ...day, exercises: replaceAt(day.exercises, i, next) })}
                        onMove={(delta) => setDay({ ...day, exercises: moveItem(day.exercises, i, delta) })}
                        onRemove={() => setDay({ ...day, exercises: removeAt(day.exercises, i) })}
                      />
                      </div>
                    );
                  });
                  if (!block.group || block.indexes.length < 2) return cards;
                  return (
                    <div
                      key={`group-${block.group}-${block.indexes[0]}`}
                      style={{ borderInlineStart: '3px solid var(--navy)', paddingInlineStart: 10, display: 'grid', gap: 8 }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--navy)' }}>
                        {t('Superset {letter}: do these back to back', { letter: block.group })}
                      </span>
                      {cards}
                    </div>
                  );
                })}
              </div>

              {!readOnly && (
                <div>
                  <Btn onClick={() => setPicking(true)} disabled={(day.exercises || []).length >= LIMITS.exercisesPerDay}>
                    <Plus size={14} /> {t('Add exercises')}
                  </Btn>
                </div>
              )}
            </div>
          </Card>
        )}
      </div>

      {!readOnly && (
        <div
          style={{
            position: 'sticky', bottom: 0, zIndex: 5, display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'flex-end',
            flexWrap: 'wrap', padding: '10px 12px', borderTop: '1px solid var(--border)',
            background: 'color-mix(in srgb, var(--card, #fff) 92%, transparent)', backdropFilter: 'blur(6px)',
          }}
        >
          <span style={{ fontSize: 12, color: dirty ? 'var(--amber, #b45309)' : 'var(--t3)', fontWeight: 600 }}>
            {dirty ? t('Unsaved changes') : t('All changes saved')}
          </span>
          <Btn onClick={save} disabled={!dirty || saving}>
            <Save size={14} /> {saving ? t('Saving…') : t('Save draft')}
          </Btn>
        </div>
      )}

      {day && (
        <ExercisePicker
          open={picking}
          onClose={() => setPicking(false)}
          onPick={pickExercise}
          remaining={LIMITS.exercisesPerDay - (day.exercises || []).length}
        />
      )}
      {templating && <SaveTemplateModal plan={plan} onClose={() => setTemplating(false)} />}
      <PlanPrintView kind="workout" plan={{ ...plan, ...details }} member={member} content={draft} />
    </Layout>
  );
}

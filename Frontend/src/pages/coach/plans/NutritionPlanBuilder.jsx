import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Save, Plus, Calculator, Copy, BookmarkPlus } from 'lucide-react';
import Layout from '../../../components/Layout';
import usePageTitle from '../../../hooks/usePageTitle';
import { PageHeader, Btn, Input, Textarea, Select, Alert, Spinner, Modal, Tabs } from '../../../components/ui';
import { useI18n } from '../../../i18n/useI18n';
import { useAuth } from '../../../context/AuthContext';
import useDragReorder from '../../../hooks/useDragReorder';
import { hasAccess } from '../../../lib/access';
import PlanLifecycleControls, { PlanStatusBadge } from '../../../components/coaching/PlanLifecycleControls';
import { getNutritionPlan, updateNutritionPlan, saveNutritionTemplate } from '../../../api/coachingNutrition';
import {
  LIMITS, GOALS, DAY_MODES, WEEK_ORDER, dayTypeTotals, publishWarnings, dayTypesForMode, copyMeals,
  validateContent, draftPayload, mergeServings, move, effectiveTargets,
} from '../../../lib/nutritionPlan';
import TargetsEditor from '../../../components/coaching/nutrition/TargetsEditor';
import TargetBar from '../../../components/coaching/nutrition/TargetBar';
import MealCard from '../../../components/coaching/nutrition/MealCard';
import PrintButton from '../../../components/PrintButton';
import { printPage } from '../../../lib/printBrand';
import PlanPrintView from '../../../components/coaching/PlanPrintView';
import SuggestTargetsModal from '../../../components/coaching/nutrition/SuggestTargetsModal';
import { goalLabels, dayModeLabels, weekdayName, nutrientLabels, problemMessages } from '../../../components/coaching/nutrition/labels';

const dateOnly = (v) => (v ? String(v).slice(0, 10) : '');

const section = { border: '1px solid var(--border)', borderRadius: 12, padding: 14, background: 'var(--card, #fff)', display: 'grid', gap: 12 };
const sectionTitle = { fontSize: 14, fontWeight: 700, margin: 0 };

function metaFrom(plan) {
  return { title: plan.title || '', notes: plan.notes || '', startDate: dateOnly(plan.startDate), endDate: dateOnly(plan.endDate) };
}

/** Nutrition plan builder (docs/COACHING_PLANS_PLAN.md §5 C3): targets, day types, meals, foods and alternatives. */
export default function NutritionPlanBuilder() {
  const { planId } = useParams();
  const { t } = useI18n();
  const { user } = useAuth();
  const canSaveTemplate = hasAccess(user, 'coach_templates_save');
  usePageTitle(t('Nutrition plan'));

  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [content, setContent] = useState(null);
  const [meta, setMeta] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activeKey, setActiveKey] = useState(null);
  const [suggesting, setSuggesting] = useState(false);
  const [templateForm, setTemplateForm] = useState(null);
  const [copyFrom, setCopyFrom] = useState('');

  const goals = goalLabels(t);
  const modes = dayModeLabels(t);
  const nLabels = nutrientLabels(t);
  const problems = problemMessages(t);

  const apply = useCallback((res, local) => {
    setData(res);
    const next = local ? mergeServings(res.draft, local) : res.draft;
    setContent(next);
    setMeta(metaFrom(res.plan));
    setDirty(false);
    setActiveKey((k) => (next?.dayTypes?.some((d) => d.key === k) ? k : next?.dayTypes?.[0]?.key || null));
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await getNutritionPlan(planId);
      apply(res.data);
      setError(null);
    } catch (err) {
      setError(err?.response?.data?.message || t('Failed to load the plan'));
    }
  }, [planId, apply, t]);

  useEffect(() => { load(); }, [load]);

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    if (!dirty) return undefined;
    const handler = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const readOnly = !data?.access?.canEdit;
  const edit = (patch) => { setContent((c) => ({ ...c, ...patch })); setDirty(true); };
  const editMeta = (patch) => { setMeta((m) => ({ ...m, ...patch })); setDirty(true); };
  const dayTypes = useMemo(() => content?.dayTypes || [], [content]);
  const active = dayTypes.find((d) => d.key === activeKey) || dayTypes[0];
  const setDayType = (key, patch) => edit({ dayTypes: dayTypes.map((d) => (d.key === key ? { ...d, ...patch } : d)) });
  const summary = active ? dayTypeTotals(content, active) : null;
  const dragMeal = useDragReorder((from, to) => active && setDayType(active.key, { meals: move(active.meals, from, to) }));

  const save = async () => {
    const found = validateContent(content);
    if (!meta.title.trim()) { toast.error(t('Title is required')); return false; }
    if (found.length) { toast.error(problems[found[0]]); return false; }
    setSaving(true);
    try {
      const res = await updateNutritionPlan(planId, {
        meta: { title: meta.title.trim(), notes: meta.notes, startDate: meta.startDate || null, endDate: meta.endDate || null },
        draft: draftPayload(content),
      });
      apply(res.data, content);
      toast.success(t('Plan saved'));
      return true;
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to save the plan'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const beforePublish = async () => {
    if (dirty && !(await save())) return false;
    const warnings = publishWarnings(content);
    if (!warnings.length) return true;
    const list = warnings.map((w) => `${w.name}: ${w.off.map((k) => nLabels[k]).join(', ')}`).join('; ');
    return window.confirm(t('Some day types are outside the target range: {list}. Publish anyway?', { list }));
  };

  const changeMode = (mode) => {
    if (mode === content.dayMode) return;
    const next = dayTypesForMode(mode, dayTypes, {
      everyDay: t('Every day'), training: t('Training day'), rest: t('Rest day'), weekday: (w) => weekdayName(t, w),
    });
    edit({ dayMode: mode, dayTypes: next });
    setActiveKey(next[0].key);
  };

  // training_rest: a weekday belongs to one day type; clicking moves it here.
  const toggleWeekday = (w) => {
    const has = (active.weekdays || []).includes(w);
    edit({
      dayTypes: dayTypes.map((d) => {
        if (d.key === active.key) return { ...d, weekdays: has ? d.weekdays.filter((x) => x !== w) : [...(d.weekdays || []), w].sort() };
        return { ...d, weekdays: (d.weekdays || []).filter((x) => x !== w) };
      }),
    });
  };

  const addMeal = () => {
    const meals = active.meals || [];
    setDayType(active.key, { meals: [...meals, { name: t('Meal {n}', { n: meals.length + 1 }), time: null, notes: '', items: [] }] });
  };

  const copyMealsHere = () => {
    const source = dayTypes.find((d) => d.key === copyFrom);
    if (!source) return;
    if ((active.meals || []).length && !window.confirm(t('Replace the meals of {name} with a copy of {source}?', { name: active.name, source: source.name }))) return;
    setDayType(active.key, { meals: copyMeals(source.meals) });
    setCopyFrom('');
  };

  const saveTemplate = async () => {
    if (!templateForm.name.trim()) { toast.error(t('Template name is required')); return; }
    if (dirty && !(await save())) return;
    try {
      await saveNutritionTemplate({ planId, name: templateForm.name.trim(), description: templateForm.description.trim() });
      toast.success(t('Saved as a template for the gym'));
      setTemplateForm(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to save the template'));
    }
  };

  if (error) return <Layout><Alert type="error">{error}</Alert></Layout>;
  if (!data || !content || !meta) return <Layout><div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><Spinner /></div></Layout>;

  const { plan, member, access } = data;
  const backTo = member ? `/members/${member.id}` : undefined;

  return (
    <Layout>
      <PageHeader title={meta.title || t('Nutrition plan')} backTo={backTo} backLabel={member?.name}>
        <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <PlanStatusBadge plan={plan} />
          {!readOnly && (
            <Btn size="sm" onClick={save} disabled={saving || !dirty}>
              {saving ? <Spinner size="sm" /> : <Save size={13} />} {dirty ? t('Save draft') : t('Saved')}
            </Btn>
          )}
          <PlanLifecycleControls plan={plan} beforePublish={beforePublish} onChange={(updated) => (dirty ? setData((d) => ({ ...d, plan: { ...d.plan, ...updated } })) : load())} />
          {canSaveTemplate && (
            <Btn size="sm" variant="outline" onClick={() => setTemplateForm({ name: meta.title, description: '' })}>
              <BookmarkPlus size={13} /> {t('Save as template')}
            </Btn>
          )}
          <PrintButton doc="plan" onPrint={printPage} />
        </span>
      </PageHeader>

      <div style={{ display: 'grid', gap: 14, maxWidth: 1100 }}>
        {member && <div style={{ fontSize: 13, color: 'var(--t3)' }}>{t('Member')}: <strong style={{ color: 'var(--t1)' }}>{member.name}</strong></div>}
        {readOnly && (
          <Alert type="info">
            {access.reason === 'no_active_pt'
              ? t('This member has no active PT period. Plans can be hidden or unhidden, but not changed.')
              : t('You can view these plans but not change them.')}
          </Alert>
        )}

        <div style={section}>
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <Input label={t('Title')} value={meta.title} maxLength={120} onChange={(e) => editMeta({ title: e.target.value })} disabled={readOnly} />
            <Select label={t('Goal')} value={content.goal || 'general'} onChange={(e) => edit({ goal: e.target.value })} disabled={readOnly}>
              {GOALS.map((g) => <option key={g} value={g}>{goals[g]}</option>)}
            </Select>
            <Input label={t('Start date')} type="date" value={meta.startDate} onChange={(e) => editMeta({ startDate: e.target.value })} disabled={readOnly} />
            <Input label={t('End date')} type="date" value={meta.endDate} onChange={(e) => editMeta({ endDate: e.target.value })} disabled={readOnly} />
          </div>
          <Textarea label={t('Notes for the member')} value={meta.notes} maxLength={2000} rows={2} onChange={(e) => editMeta({ notes: e.target.value })} disabled={readOnly} />
        </div>

        <div style={section}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 style={sectionTitle}>{t('Daily targets')}</h3>
            {!readOnly && member && (
              <Btn size="sm" variant="outline" onClick={() => setSuggesting(true)}><Calculator size={13} /> {t('Suggest targets')}</Btn>
            )}
          </div>
          <TargetsEditor targets={content.targets || {}} onChange={(targets) => edit({ targets })} readOnly={readOnly} />
          <div style={{ maxWidth: 220 }}>
            <Input
              label={t('On-target band (±%)')}
              type="number"
              min="0"
              max="50"
              value={content.tolerancePct ?? 5}
              onChange={(e) => edit({ tolerancePct: e.target.value === '' ? '' : Number(e.target.value) })}
              disabled={readOnly}
            />
          </div>
        </div>

        <div style={section}>
          <h3 style={sectionTitle}>{t('Days')}</h3>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {DAY_MODES.map((m) => (
              <Btn key={m} size="sm" variant={content.dayMode === m ? 'primary' : 'outline'} onClick={() => changeMode(m)} disabled={readOnly}>{modes[m]}</Btn>
            ))}
          </div>

          {dayTypes.length > 1 && (
            <Tabs tabs={dayTypes.map((d) => ({ id: d.key, label: d.name }))} active={active?.key} onChange={setActiveKey} />
          )}

          {active && summary && (
            <div style={{ display: 'grid', gap: 12 }}>
              <TargetBar summary={summary} tolerancePct={content.tolerancePct} />

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                {content.dayMode !== 'same' && (
                  <div style={{ flex: '1 1 180px' }}>
                    <Input label={t('Day name')} value={active.name} maxLength={60} onChange={(e) => setDayType(active.key, { name: e.target.value })} disabled={readOnly} />
                  </div>
                )}
                {dayTypes.length > 1 && !readOnly && (
                  <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flex: '1 1 260px' }}>
                    <div style={{ flex: 1 }}>
                      <Select label={t('Copy meals from')} value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                        <option value="">{t('Choose a day')}</option>
                        {dayTypes.filter((d) => d.key !== active.key).map((d) => <option key={d.key} value={d.key}>{d.name}</option>)}
                      </Select>
                    </div>
                    <div style={{ paddingBottom: 14 }}>
                      <Btn size="sm" variant="outline" onClick={copyMealsHere} disabled={!copyFrom}><Copy size={13} /> {t('Copy')}</Btn>
                    </div>
                  </div>
                )}
              </div>

              {content.dayMode === 'training_rest' && (
                <div style={{ display: 'grid', gap: 6 }}>
                  <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Which weekdays use this day? (optional)')}</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {WEEK_ORDER.map((w) => {
                      const on = (active.weekdays || []).includes(w);
                      return (
                        <Btn key={w} size="xs" variant={on ? 'primary' : 'outline'} onClick={() => toggleWeekday(w)} disabled={readOnly}>
                          {weekdayName(t, w)}
                        </Btn>
                      );
                    })}
                  </div>
                </div>
              )}

              {content.dayMode !== 'same' && (
                <div style={{ display: 'grid', gap: 8 }}>
                  <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(active.targets)}
                      disabled={readOnly}
                      onChange={(e) => setDayType(active.key, { targets: e.target.checked ? effectiveTargets(content.targets) : null })}
                    />
                    {t('Own targets for this day')}
                  </label>
                  {active.targets && (
                    <TargetsEditor targets={active.targets} fallback={content.targets} onChange={(targets) => setDayType(active.key, { targets })} readOnly={readOnly} />
                  )}
                </div>
              )}

              <div style={{ display: 'grid', gap: 10 }}>
                {(active.meals || []).map((meal, i) => (
                  <div key={meal._id || `${active.key}-${i}`} {...dragMeal.row(i)}>
                  <MealCard
                    gripProps={dragMeal.grip(i)}
                    meal={meal}
                    index={i}
                    count={active.meals.length}
                    readOnly={readOnly}
                    onChange={(next) => setDayType(active.key, { meals: active.meals.map((m, j) => (j === i ? next : m)) })}
                    onRemove={() => {
                      if (meal.items?.length && !window.confirm(t('Remove this meal and its foods?'))) return;
                      setDayType(active.key, { meals: active.meals.filter((_, j) => j !== i) });
                    }}
                    onMove={(dir) => setDayType(active.key, { meals: move(active.meals, i, i + dir) })}
                  />
                  </div>
                ))}
                {!(active.meals || []).length && <div style={{ fontSize: 13, color: 'var(--t3)' }}>{t('No meals yet.')}</div>}
                {!readOnly && (active.meals || []).length < LIMITS.mealsPerDay && (
                  <div><Btn variant="outline" onClick={addMeal}><Plus size={14} /> {t('Add meal')}</Btn></div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {suggesting && (
        <SuggestTargetsModal
          memberId={member.id}
          goal={content.goal}
          onClose={() => setSuggesting(false)}
          onApply={(targets, goal) => {
            edit({ targets: { ...(content.targets || {}), ...targets }, goal });
            setSuggesting(false);
          }}
        />
      )}

      {templateForm && (
        <Modal
          open
          onClose={() => setTemplateForm(null)}
          title={t('Save as template')}
          footer={(
            <>
              <Btn variant="outline" onClick={() => setTemplateForm(null)}>{t('Cancel')}</Btn>
              <Btn onClick={saveTemplate}>{t('Save')}</Btn>
            </>
          )}
        >
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ fontSize: 13, color: 'var(--t3)' }}>{t('Every coach in the gym can start a new plan from this template. The member is not saved in it.')}</div>
            <Input label={t('Template name')} value={templateForm.name} maxLength={120} onChange={(e) => setTemplateForm((f) => ({ ...f, name: e.target.value }))} />
            <Textarea label={t('Description (optional)')} value={templateForm.description} maxLength={500} onChange={(e) => setTemplateForm((f) => ({ ...f, description: e.target.value }))} />
          </div>
        </Modal>
      )}
      <PlanPrintView kind="nutrition" plan={{ ...plan, ...meta }} member={member} content={content} />
    </Layout>
  );
}

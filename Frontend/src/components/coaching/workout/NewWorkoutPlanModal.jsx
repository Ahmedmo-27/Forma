import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Trash2 } from 'lucide-react';
import { Alert, Btn, FilterTabs, Input, Modal, Select, Spinner } from '../../ui';
import { createWorkoutPlan, deleteWorkoutTemplate, getWorkoutTemplates } from '../../../api/coachingWorkouts';
import { useI18n } from '../../../i18n/useI18n';
import { useFormat } from '../../../i18n/useFormat';
import { PLAN_GOALS } from '../../../lib/workoutPlan';
import { goalLabels } from './workoutLabels';

/**
 * New workout plan for a member: blank, from a gym template, or a copy of one of the member's earlier plans
 * (for example the last PT period's). Dates default to the active PT period on the server.
 * Calls onCreated(planId) with the new plan.
 */
export default function NewWorkoutPlanModal({ member, plans = [], onClose, onCreated }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const goals = goalLabels(t);
  const [source, setSource] = useState('blank');
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [templates, setTemplates] = useState(null);
  const [templateId, setTemplateId] = useState('');
  const [copyFromPlanId, setCopyFromPlanId] = useState(plans[0]?.id || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (source !== 'template' || templates) return;
    getWorkoutTemplates()
      .then((res) => setTemplates(res.data.templates || []))
      .catch(() => { setTemplates([]); toast.error(t('Could not load templates')); });
  }, [source, templates, t]);

  const template = templates?.find((x) => x.id === templateId) || null;
  const copyFrom = plans.find((p) => p.id === copyFromPlanId) || null;

  const pickTemplate = (id) => {
    setTemplateId(id);
    const tpl = templates?.find((x) => x.id === id);
    if (tpl && !title.trim()) setTitle(tpl.name);
  };

  const removeTemplate = async () => {
    if (!template || !window.confirm(t('Delete the template "{name}"? Plans made from it are not affected.', { name: template.name }))) return;
    try {
      await deleteWorkoutTemplate(template.id);
      setTemplates((list) => list.filter((x) => x.id !== template.id));
      setTemplateId('');
      toast.success(t('Template deleted'));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Something went wrong'));
    }
  };

  const ready = title.trim()
    && (source !== 'template' || templateId)
    && (source !== 'copy' || copyFromPlanId)
    && (!startDate || !endDate || endDate >= startDate);

  const create = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const res = await createWorkoutPlan({
        memberId: member._id,
        title: title.trim(),
        goal: goal || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        fromTemplateId: source === 'template' ? templateId : undefined,
        copyFromPlanId: source === 'copy' ? copyFromPlanId : undefined,
      });
      toast.success(t('Workout plan created'));
      onCreated(res.data.plan.id);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Could not create the plan'));
      setBusy(false);
    }
  };

  const sources = [
    { value: 'blank', label: t('Blank') },
    { value: 'template', label: t('From a template') },
    ...(plans.length ? [{ value: 'copy', label: t('Copy an earlier plan') }] : []),
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title={t('New workout plan')}
      footer={(
        <>
          <Btn variant="outline" onClick={onClose}>{t('Cancel')}</Btn>
          <Btn onClick={create} disabled={busy || !ready}>{t('Create plan')}</Btn>
        </>
      )}
    >
      <div style={{ display: 'grid', gap: 12 }}>
        <FilterTabs options={sources} active={source} onChange={setSource} />

        {source === 'template' && (
          templates === null ? <div style={{ display: 'flex', justifyContent: 'center', padding: 12 }}><Spinner /></div>
            : templates.length === 0 ? (
              <Alert type="info">{t('No templates yet. Open any plan and choose "Save as template".')}</Alert>
            ) : (
              <div style={{ display: 'grid', gap: 6 }}>
                <Select
                  label={t('Template')}
                  value={templateId}
                  onChange={(e) => pickTemplate(e.target.value)}
                  options={[{ value: '', label: t('Choose a template') }, ...templates.map((x) => ({ value: x.id, label: x.name }))]}
                />
                {template && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: 'var(--t3)' }}>
                    <span>
                      {[goals[template.goal], t('{days} days · {exercises} exercises', { days: template.dayCount, exercises: template.exerciseCount }), template.createdByName].filter(Boolean).join(' · ')}
                    </span>
                    {template.canDelete && (
                      <Btn size="sm" variant="ghost" onClick={removeTemplate}><Trash2 size={13} /> {t('Delete template')}</Btn>
                    )}
                  </div>
                )}
              </div>
            )
        )}

        {source === 'copy' && (
          <div style={{ display: 'grid', gap: 6 }}>
            <Select
              label={t('Copy from')}
              value={copyFromPlanId}
              onChange={(e) => setCopyFromPlanId(e.target.value)}
              options={plans.map((p) => ({
                value: p.id,
                label: [p.title, p.startDate ? fmtDate(p.startDate) : null].filter(Boolean).join(' · '),
              }))}
            />
            {copyFrom && <span style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Days, exercises and target weights are copied. Update the weights for the new period.')}</span>}
          </div>
        )}

        <Input label={t('Plan title')} value={title} maxLength={120} placeholder={t('e.g. Push / Pull / Legs')} onChange={(e) => setTitle(e.target.value)} />
        <Select clearable
          label={t('Goal')}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          options={[{ value: '', label: source === 'blank' ? goals.general : t('Same as the source') }, ...PLAN_GOALS.map((g) => ({ value: g, label: goals[g] }))]}
        />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
          <Input label={t('Start date')} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          <Input label={t('End date')} type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
        <span style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Leave the dates empty to use the current PT period.')}</span>
      </div>
    </Modal>
  );
}

import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Plus, Salad, ExternalLink, Trash2 } from 'lucide-react';
import { Btn, Modal, Input, Select, Spinner } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import PlanLifecycleControls, { PlanStatusBadge } from './PlanLifecycleControls';
import { createNutritionPlan, getNutritionTemplates, deleteNutritionTemplate } from '../../api/coachingNutrition';
import { GOALS } from '../../lib/nutritionPlan';
import { goalLabels, dayModeLabels } from './nutrition/labels';

function NewPlanModal({ member, plans, onClose }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const goals = goalLabels(t);
  const modes = dayModeLabels(t);
  const [source, setSource] = useState('blank');
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('general');
  const [templates, setTemplates] = useState(null);
  const [templateId, setTemplateId] = useState('');
  const [copyId, setCopyId] = useState(plans[0]?.id || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (source !== 'template' || templates) return;
    getNutritionTemplates()
      .then((res) => setTemplates(res.data.templates || []))
      .catch(() => { setTemplates([]); toast.error(t('Failed to load templates')); });
  }, [source, templates, t]);

  const template = templates?.find((x) => x.id === templateId);
  // The server decides (author, or the coach_templates_delete access key).
  const canDeleteTemplate = Boolean(template?.canDelete);

  const removeTemplate = async () => {
    if (!window.confirm(t('Delete the template "{name}" for every coach in the gym?', { name: template.name }))) return;
    try {
      await deleteNutritionTemplate(template.id);
      setTemplates((list) => list.filter((x) => x.id !== template.id));
      setTemplateId('');
      toast.success(t('Template deleted'));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Something went wrong'));
    }
  };

  const create = async () => {
    const name = title.trim() || (source === 'template' && template?.name) || '';
    if (!name) { toast.error(t('Title is required')); return; }
    if (source === 'template' && !templateId) { toast.error(t('Choose a template')); return; }
    if (source === 'copy' && !copyId) { toast.error(t('Choose a plan to copy')); return; }
    setBusy(true);
    try {
      const res = await createNutritionPlan({
        memberId: member._id,
        title: name,
        ...(source === 'blank' ? { goal } : {}),
        ...(source === 'template' ? { fromTemplateId: templateId } : {}),
        ...(source === 'copy' ? { copyFromPlanId: copyId } : {}),
      });
      toast.success(t('Plan created'));
      navigate(`/coach/plans/nutrition/${res.data.plan.id}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to create the plan'));
      setBusy(false);
    }
  };

  const choice = (value, label) => (
    <Btn key={value} size="sm" variant={source === value ? 'primary' : 'outline'} onClick={() => setSource(value)}>{label}</Btn>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={t('New nutrition plan')}
      footer={(
        <>
          <Btn variant="outline" onClick={onClose}>{t('Cancel')}</Btn>
          <Btn onClick={create} disabled={busy}>{busy ? <Spinner size="sm" /> : <Plus size={13} />} {t('Create')}</Btn>
        </>
      )}
    >
      <div style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {choice('blank', t('Blank'))}
          {choice('template', t('From a template'))}
          {plans.length > 0 && choice('copy', t('Copy a previous plan'))}
        </div>
        <Input label={t('Title')} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={source === 'template' && template ? template.name : ''} />
        {source === 'blank' && (
          <Select label={t('Goal')} value={goal} onChange={(e) => setGoal(e.target.value)}>
            {GOALS.map((g) => <option key={g} value={g}>{goals[g]}</option>)}
          </Select>
        )}
        {source === 'template' && (
          templates == null ? <Spinner /> : templates.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--t3)' }}>{t('No templates yet. Open a plan and use "Save as template".')}</div>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              <Select label={t('Template')} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">{t('Choose a template')}</option>
                {templates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
              {template && (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', fontSize: 12, color: 'var(--t3)' }}>
                  <span>
                    {goals[template.goal]} · {modes[template.dayMode]} · {t('{n} meals', { n: template.mealCount })}
                    {template.targets?.kcal ? ` · ${template.targets.kcal} ${t('kcal')}` : ''}
                    {template.createdByName ? ` · ${t('by {name}', { name: template.createdByName })}` : ''}
                  </span>
                  {canDeleteTemplate && (
                    <Btn size="xs" variant="ghost" onClick={removeTemplate}><Trash2 size={12} /> {t('Delete')}</Btn>
                  )}
                </div>
              )}
              {template?.description && <div style={{ fontSize: 12 }}>{template.description}</div>}
            </div>
          )
        )}
        {source === 'copy' && (
          <Select label={t('Plan to copy')} value={copyId} onChange={(e) => setCopyId(e.target.value)}>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </Select>
        )}
      </div>
    </Modal>
  );
}

/** The member's nutrition plans on the Plans tab: list, new plan (blank / template / copy), open the builder. */
export default function NutritionPlansSection({ member, plans, access, onRefresh }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const goals = goalLabels(t);

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14, background: 'var(--card, #fff)', display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, fontSize: 15, display: 'inline-flex', gap: 8, alignItems: 'center' }}><Salad size={16} /> {t('Nutrition plans')}</h3>
        {access?.canEdit && (
          <Btn size="sm" onClick={() => setCreating(true)}><Plus size={13} /> {t('New nutrition plan')}</Btn>
        )}
      </div>

      {!plans.length && <div style={{ fontSize: 13, color: 'var(--t3)' }}>{t('No nutrition plans yet.')}</div>}

      {plans.map((p) => (
        <div key={p.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ minWidth: 0 }}>
              <button
                type="button"
                onClick={() => navigate(`/coach/plans/nutrition/${p.id}`)}
                style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 700, fontSize: 14, color: 'var(--navy)', fontFamily: 'inherit', textAlign: 'start' }}
              >
                {p.title} <ExternalLink size={12} />
              </button>
              <div style={{ fontSize: 12, color: 'var(--t3)' }}>
                {goals[p.goal] || goals.general}
                {p.startDate ? ` · ${fmtDate(p.startDate)}` : ''}
                {p.endDate ? ` → ${fmtDate(p.endDate)}` : ''}
                {p.coachName ? ` · ${p.coachName}` : ''}
              </div>
            </div>
            <PlanStatusBadge plan={p} />
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Btn size="sm" variant="outline" onClick={() => navigate(`/coach/plans/nutrition/${p.id}`)}>
              {p.canEdit ? t('Open builder') : t('View')}
            </Btn>
            <PlanLifecycleControls plan={p} onChange={() => onRefresh?.()} />
          </div>
        </div>
      ))}

      {creating && <NewPlanModal member={member} plans={plans} onClose={() => setCreating(false)} />}
    </div>
  );
}

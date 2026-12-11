import { useState } from 'react';
import toast from 'react-hot-toast';
import { Btn, Input, Modal, Select } from '../../ui';
import { saveWorkoutTemplate } from '../../../api/coachingWorkouts';
import { useI18n } from '../../../i18n/useI18n';
import { PLAN_GOALS } from '../../../lib/workoutPlan';
import { goalLabels } from './workoutLabels';

/** Saves a plan's saved draft as a gym-wide template. The caller saves pending edits first. */
export default function SaveTemplateModal({ plan, onClose }) {
  const { t } = useI18n();
  const goals = goalLabels(t);
  const [name, setName] = useState(plan.title || '');
  const [goal, setGoal] = useState(plan.draft?.goal || 'general');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await saveWorkoutTemplate({ planId: plan.id, name: name.trim(), goal });
      toast.success(t('Template saved. Every coach in the gym can use it.'));
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Something went wrong'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('Save as template')}
      footer={(
        <>
          <Btn variant="outline" onClick={onClose}>{t('Cancel')}</Btn>
          <Btn onClick={save} disabled={busy || !name.trim()}>{t('Save template')}</Btn>
        </>
      )}
    >
      <div style={{ display: 'grid', gap: 10 }}>
        <div style={{ fontSize: 13, color: 'var(--t3)' }}>
          {t('The days and exercises are saved for the whole gym. Weights are kept; adjust them for each client.')}
        </div>
        <Input label={t('Template name')} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        <Select label={t('Goal')} value={goal} onChange={(e) => setGoal(e.target.value)} options={PLAN_GOALS.map((g) => ({ value: g, label: goals[g] }))} />
      </div>
    </Modal>
  );
}

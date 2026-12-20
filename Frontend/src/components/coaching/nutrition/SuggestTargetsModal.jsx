import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Calculator, Check } from 'lucide-react';
import { Btn, Modal, Input, Select, Spinner, Alert } from '../../ui';
import { suggestNutritionTargets } from '../../../api/coachingNutrition';
import { useI18n } from '../../../i18n/useI18n';
import { useFormat } from '../../../i18n/useFormat';
import { GOALS, ACTIVITY_LEVELS } from '../../../lib/nutritionPlan';
import { goalLabels, activityLabels, nutrientLabels, nutrientUnit } from './labels';

const FIELDS = ['weightKg', 'heightCm', 'age', 'bodyFatPct', 'bmrKcal'];
const str = (v) => (v == null ? '' : String(v));

/**
 * "Suggest targets": BMR (measured InBody BMR, Katch–McArdle with body fat, or Mifflin–St Jeor) × activity, plus
 * a goal offset. Prefilled from the member's latest body measurement and profile. The coach confirms the numbers.
 */
export default function SuggestTargetsModal({ memberId, goal, onClose, onApply }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const [form, setForm] = useState({ weightKg: '', heightCm: '', age: '', sex: '', bodyFatPct: '', bmrKcal: '', activity: 'moderate', goal: goal || 'general' });
  const [result, setResult] = useState(null);
  const [measuredAt, setMeasuredAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const goals = goalLabels(t);
  const activities = activityLabels(t);
  const labels = nutrientLabels(t);
  const methods = {
    measured: t('Measured BMR (InBody)'),
    katch_mcardle: t('Katch–McArdle (from body fat)'),
    mifflin_st_jeor: t('Mifflin–St Jeor'),
  };
  const missingLabels = { weightKg: t('Weight'), heightCm: t('Height'), age: t('Age') };

  const run = async (body, { prefill = false } = {}) => {
    setLoading(true);
    try {
      const res = await suggestNutritionTargets(body);
      setResult(res.data.suggestion);
      if (prefill) {
        const input = res.data.input || {};
        setMeasuredAt(res.data.measuredAt || null);
        setForm((f) => ({ ...f, ...Object.fromEntries(FIELDS.map((k) => [k, str(input[k])])), sex: input.sex || '' }));
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Something went wrong'));
    } finally {
      setLoading(false);
    }
  };

  // Prefill once from the member's latest measurement and profile.
  useEffect(() => {
    run({ memberId, activity: 'moderate', goal: goal || 'general' }, { prefill: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);

  const calculate = () => {
    const body = { activity: form.activity, goal: form.goal, sex: form.sex || null };
    for (const k of FIELDS) body[k] = form[k] === '' ? null : Number(form[k]);
    run(body);
  };

  const numberInput = (k, label) => (
    <Input key={k} label={label} type="number" min="0" step="0.1" inputMode="decimal" value={form[k]} onChange={(e) => set(k, e.target.value)} />
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={t('Suggest targets')}
      size="lg"
      footer={(
        <>
          <Btn variant="outline" onClick={calculate} disabled={loading}><Calculator size={13} /> {t('Recalculate')}</Btn>
          <Btn onClick={() => onApply(result.targets, form.goal)} disabled={loading || !result?.ok}><Check size={13} /> {t('Use these targets')}</Btn>
        </>
      )}
    >
      <div style={{ display: 'grid', gap: 12 }}>
        {measuredAt && <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Prefilled from the body measurement of {date}.', { date: fmtDate(measuredAt) })}</div>}
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))' }}>
          {numberInput('weightKg', t('Weight (kg)'))}
          {numberInput('heightCm', t('Height (cm)'))}
          {numberInput('age', t('Age'))}
          <Select clearable label={t('Sex')} value={form.sex} onChange={(e) => set('sex', e.target.value)}>
            <option value="">{t('Not set')}</option>
            <option value="male">{t('Male')}</option>
            <option value="female">{t('Female')}</option>
          </Select>
          {numberInput('bodyFatPct', t('Body fat %'))}
          {numberInput('bmrKcal', t('Measured BMR (kcal)'))}
        </div>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <Select label={t('Activity')} value={form.activity} onChange={(e) => set('activity', e.target.value)}>
            {ACTIVITY_LEVELS.map((a) => <option key={a} value={a}>{activities[a]}</option>)}
          </Select>
          <Select label={t('Goal')} value={form.goal} onChange={(e) => set('goal', e.target.value)}>
            {GOALS.map((g) => <option key={g} value={g}>{goals[g]}</option>)}
          </Select>
        </div>
        {loading && <div style={{ display: 'flex', justifyContent: 'center' }}><Spinner /></div>}
        {!loading && result && !result.ok && (
          <Alert type="warning">
            {t('Enter {fields} to calculate.', { fields: result.missing.map((m) => missingLabels[m] || m).join(', ') })}
          </Alert>
        )}
        {!loading && result?.ok && (
          <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 12, color: 'var(--t3)' }}>
              {t('BMR {bmr} kcal ({method}) × {factor} = {tdee} kcal maintenance', { bmr: result.bmr, method: methods[result.bmrMethod], factor: result.activityFactor, tdee: result.tdee })}
              {result.goalOffsetPct ? ` · ${t('Goal adjustment {pct}%', { pct: result.goalOffsetPct > 0 ? `+${result.goalOffsetPct}` : result.goalOffsetPct })}` : ''}
            </div>
            <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))' }}>
              {Object.entries(result.targets).map(([k, v]) => (
                <div key={k}>
                  <div style={{ fontSize: 11, color: 'var(--t3)' }}>{labels[k]}</div>
                  <div style={{ fontWeight: 700 }}>{v} <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--t3)' }}>{nutrientUnit(t, k)}</span></div>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 11, color: 'var(--t3)' }}>{t('A starting point only. Adjust to the member and review progress every 2–4 weeks.')}</div>
          </div>
        )}
      </div>
    </Modal>
  );
}

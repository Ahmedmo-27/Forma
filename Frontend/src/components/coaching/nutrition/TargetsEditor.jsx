import { Input } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { kcalFromMacros, pctOfKcal, gramsFromPct } from '../../../lib/nutritionPlan';
import { nutrientLabels, nutrientUnit } from './labels';

const MACROS = ['proteinG', 'carbsG', 'fatG'];
const str = (v) => (v == null ? '' : String(v));

/**
 * kcal and macro targets. Grams and % of kcal convert both ways: typing a % sets the grams from the kcal.
 * `fallback` shows the plan targets as placeholders when editing a day type's own targets.
 */
export default function TargetsEditor({ targets = {}, onChange, readOnly, fallback }) {
  const { t } = useI18n();
  const labels = nutrientLabels(t);
  const set = (k, v) => onChange({ ...targets, [k]: v === '' ? null : Number(v) });
  const kcal = targets.kcal ?? fallback?.kcal;
  const fromMacros = Math.round(kcalFromMacros({
    proteinG: targets.proteinG ?? fallback?.proteinG,
    carbsG: targets.carbsG ?? fallback?.carbsG,
    fatG: targets.fatG ?? fallback?.fatG,
  }));

  const field = (k, step = '1') => (
    <Input
      key={k}
      label={`${labels[k]} (${nutrientUnit(t, k)})`}
      type="number"
      min="0"
      step={step}
      inputMode="decimal"
      value={str(targets[k])}
      placeholder={fallback?.[k] != null ? String(fallback[k]) : ''}
      onChange={(e) => set(k, e.target.value)}
      disabled={readOnly}
    />
  );

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
        {field('kcal')}
        {MACROS.map((k) => (
          <div key={k} style={{ display: 'grid', gap: 4 }}>
            {field(k)}
            <Input
              label={t('% of kcal')}
              type="number"
              min="0"
              max="100"
              inputMode="decimal"
              value={str(pctOfKcal(k, targets[k] ?? fallback?.[k], kcal))}
              onChange={(e) => {
                const g = gramsFromPct(k, e.target.value, kcal);
                if (g != null) onChange({ ...targets, [k]: g });
              }}
              disabled={readOnly || !kcal}
            />
          </div>
        ))}
        {field('fiberG')}
        {field('waterL', '0.1')}
      </div>
      {kcal && fromMacros ? (
        <div style={{ fontSize: 12, color: Math.abs(fromMacros - kcal) > kcal * 0.05 ? 'var(--amber, #b45309)' : 'var(--t3)' }}>
          {t('Macros add up to {kcal} kcal', { kcal: fromMacros })}
        </div>
      ) : null}
    </div>
  );
}

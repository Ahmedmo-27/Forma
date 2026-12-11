import { useI18n } from '../../../i18n/useI18n';
import { NUTRIENTS, STATUS_COLORS } from '../../../lib/nutritionPlan';
import { nutrientLabels, nutrientUnit } from './labels';

/**
 * Sticky bar: the day type's totals against its targets. Green inside the tolerance band, amber within twice it,
 * red beyond. Nutrients without a target show the total only.
 */
export default function TargetBar({ summary, tolerancePct }) {
  const { t } = useI18n();
  const labels = nutrientLabels(t);
  return (
    <div
      style={{
        position: 'sticky', top: 0, zIndex: 5, background: 'var(--card, #fff)', border: '1px solid var(--border)',
        borderRadius: 10, padding: '10px 12px', display: 'grid', gap: 8,
        gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
      }}
    >
      {NUTRIENTS.map((k) => {
        const actual = summary.totals[k];
        const target = summary.targets[k];
        const vs = summary.vsTargets[k];
        const color = vs ? STATUS_COLORS[vs.status] : 'var(--t3)';
        const pct = target ? Math.min(100, Math.round((actual / target) * 100)) : 0;
        return (
          <div key={k} style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, color: 'var(--t3)', fontWeight: 600 }}>{labels[k]}</div>
            <div style={{ fontSize: 14, fontWeight: 700, color }}>
              {actual}
              {target ? <span style={{ color: 'var(--t3)', fontWeight: 500 }}> / {target}</span> : null}
              <span style={{ fontSize: 11, color: 'var(--t3)', fontWeight: 500 }}> {nutrientUnit(t, k)}</span>
            </div>
            {target ? (
              <div style={{ height: 4, borderRadius: 2, background: 'var(--border)', marginTop: 4, overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: color }} />
              </div>
            ) : null}
            {vs && vs.status !== 'on' ? (
              <div style={{ fontSize: 10, color, marginTop: 2 }}>
                {vs.diffPct > 0 ? t('{pct}% over', { pct: vs.diffPct }) : t('{pct}% under', { pct: Math.abs(vs.diffPct) })}
              </div>
            ) : null}
          </div>
        );
      })}
      <div style={{ fontSize: 11, color: 'var(--t3)', alignSelf: 'center' }}>{t('On target: ±{pct}%', { pct: tolerancePct ?? 5 })}</div>
    </div>
  );
}

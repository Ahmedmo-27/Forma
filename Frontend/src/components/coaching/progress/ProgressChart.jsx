import { Card } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { useFormat } from '../../../i18n/useFormat';
import { chartGeometry, chartSeries, fieldMeta, formatDelta, deltaTone } from '../../../lib/progress';
import LineChart from './LineChart';

const TONE = { good: 'var(--green)', bad: 'var(--red)', neutral: 'var(--t3)' };

/**
 * One measurement over time (hand-drawn SVG like the reports' charts). PT periods are shaded bands; the active
 * one is darker. Shows the latest value and its change since the first entry.
 */
export default function ProgressChart({ measurements, periods, field }) {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  const meta = fieldMeta(field);
  const series = chartSeries(measurements, field);
  const geo = chartGeometry(series, periods);
  const latest = series[series.length - 1];
  const total = series.length > 1 ? latest.v - series[0].v : null;
  const fmt = (v) => fmtNumber(Number(v.toFixed(meta.digits)));

  return (
    <Card style={{ padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t2)' }}>{t(meta.label)}</span>
        {latest && (
          <span style={{ fontSize: 13, color: 'var(--t1)', fontWeight: 700 }}>
            {fmt(latest.v)} {meta.unit}
            {total != null && (
              <span style={{ marginInlineStart: 6, fontSize: 12, color: TONE[deltaTone(field, total)] }} dir="ltr">
                {formatDelta(total, meta.digits)}
              </span>
            )}
          </span>
        )}
      </div>
      {!geo ? (
        <div style={{ fontSize: 12.5, color: 'var(--t3)', padding: '24px 0', display: 'flex', justifyContent: 'center' }}>{t('No readings yet')}</div>
      ) : (
        <LineChart geo={geo} label={t(meta.label)} fmt={fmt} formatPoint={(p) => `${fmt(p.v)} ${meta.unit}`} />
      )}
    </Card>
  );
}

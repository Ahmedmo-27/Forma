import { Card } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { useFormat } from '../../../i18n/useFormat';
import { chartGeometry, chartSeries, fieldMeta, formatDelta, deltaTone } from '../../../lib/progress';

const TONE = { good: 'var(--green)', bad: 'var(--red)', neutral: 'var(--t3)' };

/**
 * One measurement over time (hand-drawn SVG like the reports' charts). PT periods are shaded bands; the active
 * one is darker. Shows the latest value and its change since the first entry.
 */
export default function ProgressChart({ measurements, periods, field }) {
  const { t } = useI18n();
  const { fmtNumber, fmtDate } = useFormat();
  const meta = fieldMeta(field);
  const series = chartSeries(measurements, field);
  const geo = chartGeometry(series, periods);
  const latest = series[series.length - 1];
  const total = series.length > 1 ? latest.v - series[0].v : null;
  const fmt = (v) => fmtNumber(Number(v.toFixed(meta.digits)));
  const dateLabel = (ms) => fmtDate(new Date(ms), { day: 'numeric', month: 'short' });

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
        <svg dir="ltr" viewBox={`0 0 ${geo.width} ${geo.height}`} width="100%" role="img" aria-label={t(meta.label)}>
          {geo.bands.map((b) => (
            <rect
              key={`${b.id}-${b.x1}`}
              x={b.x1}
              y={geo.pad.top}
              width={Math.max(b.x2 - b.x1, 1)}
              height={geo.height - geo.pad.top - geo.pad.bottom}
              fill="var(--navy)"
              opacity={b.active ? 0.12 : 0.06}
            />
          ))}
          {[geo.yMin, (geo.yMin + geo.yMax) / 2, geo.yMax].map((v, i) => {
            const y = geo.pad.top + (1 - (v - geo.yMin) / (geo.yMax - geo.yMin)) * (geo.height - geo.pad.top - geo.pad.bottom);
            return (
              <g key={i}>
                <line x1={geo.pad.left} x2={geo.width - geo.pad.right} y1={y} y2={y} stroke="#E5E7EB" strokeDasharray="3 3" />
                <text x={geo.pad.left - 6} y={y + 4} textAnchor="end" fontSize="10" fill="#94A3B8">{fmt(v)}</text>
              </g>
            );
          })}
          <path d={geo.path} fill="none" stroke="var(--navy)" strokeWidth="2.5" strokeLinejoin="round" />
          {geo.points.map((p) => (
            <circle key={p.id} cx={p.x} cy={p.y} r="3.5" fill="var(--navy)">
              <title>{`${dateLabel(p.t)}: ${fmt(p.v)} ${meta.unit}`}</title>
            </circle>
          ))}
          <text x={geo.pad.left} y={geo.height - 6} fontSize="10" fill="#94A3B8">{dateLabel(geo.tMin)}</text>
          <text x={geo.width - geo.pad.right} y={geo.height - 6} fontSize="10" fill="#94A3B8" textAnchor="end">{dateLabel(geo.tMax)}</text>
        </svg>
      )}
    </Card>
  );
}

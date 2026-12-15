import { useFormat } from '../../../i18n/useFormat';

/** The line of a chartGeometry() result, with its axes, dates, PT-period bands and a hover value per dot. */
export default function LineChart({ geo, label, fmt, formatPoint }) {
  const { fmtDate } = useFormat();
  const dateLabel = (ms) => fmtDate(new Date(ms), { day: 'numeric', month: 'short' });
  return (
    <svg style={{ direction: 'ltr' }} viewBox={`0 0 ${geo.width} ${geo.height}`} width="100%" role="img" aria-label={label}>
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
          <title>{`${dateLabel(p.t)}: ${formatPoint(p)}`}</title>
        </circle>
      ))}
      <text x={geo.pad.left} y={geo.height - 6} fontSize="10" fill="#94A3B8">{dateLabel(geo.tMin)}</text>
      <text x={geo.width - geo.pad.right} y={geo.height - 6} fontSize="10" fill="#94A3B8" textAnchor="end">{dateLabel(geo.tMax)}</text>
    </svg>
  );
}

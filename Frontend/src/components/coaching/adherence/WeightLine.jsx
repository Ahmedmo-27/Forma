import { weightLayout } from '../../../lib/adherence';

const WIDTH = 600;
const HEIGHT = 110;

/** Weight readings across the period as a line with dots. */
export default function WeightLine({ points, from, to, label, formatPoint }) {
  const layout = weightLayout(points, from, to, { width: WIDTH, height: HEIGHT, pad: 10 });
  if (!layout) return null;
  const line = layout.points.map((p) => `${p.x},${p.y}`).join(' ');
  return (
    <svg dir="ltr" viewBox={`-6 0 ${WIDTH + 12} ${HEIGHT}`} width="100%" height={HEIGHT} preserveAspectRatio="none" role="img" aria-label={label}>
      {layout.points.length > 1 && <polyline fill="none" stroke="var(--navy)" strokeWidth="2" points={line} vectorEffect="non-scaling-stroke" />}
      {layout.points.map((p) => (
        <circle key={`${p.date}-${p.weightKg}`} cx={p.x} cy={p.y} r="4" fill="var(--navy)">
          <title>{formatPoint ? formatPoint(p) : `${p.date}: ${p.weightKg}`}</title>
        </circle>
      ))}
    </svg>
  );
}

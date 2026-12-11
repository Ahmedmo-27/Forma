import { barLayout } from '../../../lib/adherence';

const WIDTH = 600;
const HEIGHT = 110;

/**
 * A bar per day for a 0..1 series. Days with nothing to measure (rest days, no plan) show a faint tick.
 * Time runs left to right in both languages, like the other charts.
 */
export default function DailyBars({ series, valueKey, color = 'var(--navy)', label, formatDay }) {
  const bars = barLayout(series, valueKey, { width: WIDTH, height: HEIGHT });
  return (
    <svg dir="ltr" viewBox={`0 0 ${WIDTH} ${HEIGHT + 2}`} width="100%" height={HEIGHT + 2} preserveAspectRatio="none" role="img" aria-label={label}>
      <line x1="0" x2={WIDTH} y1={HEIGHT - HEIGHT * 0.8} y2={HEIGHT - HEIGHT * 0.8} stroke="var(--border)" strokeDasharray="4 4" />
      {bars.map((b) => (
        <rect
          key={b.date}
          x={b.x}
          y={b.value == null ? HEIGHT - 2 : HEIGHT - Math.max(b.height, 2)}
          width={b.width}
          height={b.value == null ? 2 : Math.max(b.height, 2)}
          rx="2"
          fill={b.value == null ? 'var(--border)' : color}
          opacity={b.value == null ? 0.6 : 0.35 + 0.65 * b.value}
        >
          <title>{formatDay ? formatDay(b) : b.date}</title>
        </rect>
      ))}
    </svg>
  );
}

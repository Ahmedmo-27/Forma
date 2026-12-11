import { FRONT, BACK } from './muscleMapData';
import { useI18n } from '../../i18n/useI18n';

/**
 * Front and back body diagrams with an exercise's muscles coloured in: the main muscle strong, the ones it
 * also works lighter. Outline data: ./muscleMapData.js (react-body-highlighter, MIT).
 */

// Forma muscle → the diagram regions that show it. Side delts sit between the front and rear views, so both
// shoulder caps light up; the lats are part of the diagram's upper back.
const REGIONS = {
  chest: ['chest'],
  upper_back: ['upper-back'],
  lats: ['upper-back'],
  lower_back: ['lower-back'],
  traps: ['trapezius'],
  front_delts: ['front-deltoids'],
  side_delts: ['front-deltoids', 'back-deltoids'],
  rear_delts: ['back-deltoids'],
  biceps: ['biceps'],
  triceps: ['triceps'],
  forearms: ['forearm'],
  abs: ['abs'],
  obliques: ['obliques'],
  glutes: ['gluteal'],
  quads: ['quadriceps'],
  hamstrings: ['hamstring'],
  adductors: ['abductors'],
  abductors: ['abductor'],
  calves: ['calves', 'left-soleus', 'right-soleus'],
  neck: ['neck'],
};
const FULL_BODY = ['chest', 'upper_back', 'lower_back', 'front_delts', 'rear_delts', 'abs', 'glutes', 'quads', 'hamstrings', 'calves', 'triceps', 'biceps'];

function regionsFor(muscle) {
  if (muscle === 'full_body') return [...new Set(FULL_BODY.flatMap((m) => REGIONS[m]))];
  return REGIONS[muscle] || [];
}

const BODY = 'color-mix(in srgb, var(--t4) 28%, transparent)';
const PRIMARY = 'var(--red)';
const SECONDARY = 'color-mix(in srgb, var(--red) 40%, transparent)';

function Figure({ data, primary, secondary, label, height }) {
  return (
    <figure style={{ margin: 0, display: 'grid', justifyItems: 'center', gap: 4 }}>
      <svg viewBox="0 0 100 200" style={{ height, width: height / 2 }} role="img" aria-label={label}>
        {data.map(({ muscle, points }) => {
          const fill = primary.has(muscle) ? PRIMARY : secondary.has(muscle) ? SECONDARY : BODY;
          return points.map((p, i) => <polygon key={`${muscle}-${i}`} points={p} fill={fill} />);
        })}
      </svg>
      <figcaption style={{ fontSize: 11, color: 'var(--t4)' }}>{label}</figcaption>
    </figure>
  );
}

export default function MuscleMap({ primaryMuscle, secondaryMuscles = [], height = 180, showLegend = true }) {
  const { t } = useI18n();
  const primary = new Set(regionsFor(primaryMuscle));
  const secondary = new Set(secondaryMuscles.flatMap(regionsFor).filter((r) => !primary.has(r)));
  if (primaryMuscle === 'cardio') return null;
  return (
    <div style={{ display: 'grid', gap: 8, justifyItems: 'center' }}>
      <div style={{ display: 'flex', gap: 18, justifyContent: 'center' }} dir="ltr">
        <Figure data={FRONT} primary={primary} secondary={secondary} label={t('Front')} height={height} />
        <Figure data={BACK} primary={primary} secondary={secondary} label={t('Back')} height={height} />
      </div>
      {showLegend && (
        <div style={{ display: 'flex', gap: 14, fontSize: 11, color: 'var(--t3)' }}>
          <Legend color={PRIMARY} label={t('Main muscle')} />
          {secondary.size > 0 && <Legend color={SECONDARY} label={t('Also works')} />}
        </div>
      )}
    </div>
  );
}

function Legend({ color, label }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
      <span style={{ width: 10, height: 10, borderRadius: 3, background: color }} />
      {label}
    </span>
  );
}

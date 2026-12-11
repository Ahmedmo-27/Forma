import { useI18n } from '../../../i18n/useI18n';
import { flagTone } from '../../../lib/adherence';

/** One adherence flag as a coloured pill. */
export default function FlagPill({ flag }) {
  const { t } = useI18n();
  const color = flagTone(flag);
  let label;
  if (flag === 'no_logs_4d') label = t('No logs for 4+ days');
  else if (flag === 'low_adherence_14d') label = t('Under 50% in 14 days');
  else if (flag === 'weight_against_goal') label = t('Weight off goal');
  else return null;
  return (
    <span style={{
      display: 'inline-block', fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 10, whiteSpace: 'nowrap',
      color, border: `1px solid color-mix(in srgb, ${color} 40%, transparent)`,
      background: `color-mix(in srgb, ${color} 10%, transparent)`,
    }}>{label}</span>
  );
}

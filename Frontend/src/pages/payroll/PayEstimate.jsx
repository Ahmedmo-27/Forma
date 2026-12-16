import { useEffect, useState } from 'react';
import { Card, CardHeader } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import { hasAccess } from '../../lib/access';
import { getPayEstimate } from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { useMoney } from '../retail/retailShared';
import { PayslipLines, metricLabel, rewardText, usePayDates } from './payrollShared';

/** Progress to the next commission tier, or null when there is none above. */
function nextTier(line) {
  const c = line?.calc;
  if (!c?.target) return null;
  const tier = c.tiers.find((row) => row.minAchievementPct > c.achievementPct && row.ratePct > c.ratePct);
  if (!tier) return null;
  const needed = (c.target * tier.minAchievementPct) / 100;
  return { ...tier, left: needed - c.achieved, progress: Math.min(100, (c.achieved / needed) * 100) };
}

/** This month so far: live, never saved. */
export function EstimateCard({ estimate }) {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  const { monthName } = usePayDates();
  const money = useMoney();
  const next = nextTier(estimate.lines.find((line) => line.key === 'commission'));
  return (
    <Card style={{ marginBottom: 16 }}>
      <CardHeader title={t('Pay so far in {month}', { month: monthName(estimate.period) })} sub={t('An estimate with the full base salary. It changes until payroll is approved.')} />
      <PayslipLines slip={estimate} />
      {next && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12, color: 'var(--t3)', marginBottom: 6 }}>
            {t('{amount} more in sales reaches the {pct}% tier, which pays {rate}% on all sales.', { amount: money(next.left), pct: next.minAchievementPct, rate: next.ratePct })}
          </div>
          <div style={{ height: 6, borderRadius: 3, background: 'var(--border)', overflow: 'hidden' }}>
            <div style={{ width: `${next.progress}%`, height: '100%', background: 'var(--navy)' }} />
          </div>
        </div>
      )}
      {estimate.rules.some((rule) => !rule.earned) && (
        <div style={{ marginTop: 14, fontSize: 12, color: 'var(--t3)' }}>
          <strong style={{ color: 'var(--t2)' }}>{t('Bonuses not reached yet')}</strong>
          {estimate.rules.filter((rule) => !rule.earned).map((rule) => (
            <div key={rule.name} style={{ marginTop: 4 }}>
              {rule.name} ({rewardText(rule.reward, t, money)}): {t('{metric}: {value} (needs {operator} {threshold})', {
                metric: metricLabel(rule.metric, t), value: fmtNumber(rule.value ?? 0), operator: rule.operator, threshold: fmtNumber(rule.threshold),
              })}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/** Pay estimate on a staff profile, for managers who may see it. Renders nothing otherwise. */
export default function PayEstimate({ userId }) {
  const { user } = useAuth();
  const { hasFeature } = useTenant();
  const allowed = hasFeature('payroll') && hasAccess(user, ['payroll', 'payroll_team']);
  const [estimate, setEstimate] = useState(null);
  useEffect(() => {
    setEstimate(null);
    if (!allowed || !userId) return undefined;
    let current = true;
    // A lead opening someone outside their team gets a 404: no card, no error.
    getPayEstimate(userId).then(({ data }) => current && setEstimate(data.estimate)).catch(() => {});
    return () => { current = false; };
  }, [allowed, userId]);
  return estimate ? <EstimateCard estimate={estimate} /> : null;
}

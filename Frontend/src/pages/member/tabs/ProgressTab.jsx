import { useCallback, useEffect, useState } from 'react';
import { Plus, Activity } from 'lucide-react';
import { Alert, Btn, CardListSkeleton, EmptyState } from '../../../components/ui';
import { useI18n } from '../../../i18n/useI18n';
import { getMemberMeasurements } from '../../../api/coachingProgress';
import { CHART_FIELDS } from '../../../lib/progress';
import ProgressChart from '../../../components/coaching/progress/ProgressChart';
import PeriodSummary from '../../../components/coaching/progress/PeriodSummary';
import MeasurementList from '../../../components/coaching/progress/MeasurementList';
import MeasurementFormModal from '../../../components/coaching/progress/MeasurementFormModal';

/**
 * Member profile → Progress: InBody entries, charts across every PT period (shaded), deltas per period.
 * Shown to coaches, Head Coach, Owner, GM and reception (who can add entries). The API decides per member.
 * OWNED BY C4 (docs/COACHING_PLANS_PLAN.md).
 */
// eslint-disable-next-line no-unused-vars
export default function ProgressTab({ member, user }) {
  const { t } = useI18n();
  const memberId = member?._id || member?.id;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(null); // { measurement } when open

  const load = useCallback(async () => {
    if (!memberId) return;
    try {
      const res = await getMemberMeasurements(memberId);
      setData(res.data);
      setError(null);
    } catch (err) {
      setError(err?.response?.data?.message || t('Failed to load progress'));
    }
  }, [memberId, t]);

  useEffect(() => { load(); }, [load]);

  if (error && !data) return <Alert type="error">{error}</Alert>;
  if (!data) return <CardListSkeleton rows={3} />;

  const { measurements, periods, access } = data;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'grid', gap: 2 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>{t('Body progress')}</h3>
          <span style={{ fontSize: 12.5, color: 'var(--t3)' }}>{t('Shaded areas are PT periods.')}</span>
        </div>
        {access?.canAdd && (
          <Btn onClick={() => setForm({ measurement: null })}><Plus size={14} /> {t('Record InBody')}</Btn>
        )}
      </div>

      {measurements.length === 0 ? (
        <EmptyState icon={Activity} message={t('No measurements yet')} sub={t('Record an InBody reading to start tracking progress.')} />
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
            {CHART_FIELDS.map((field) => (
              <ProgressChart key={field} field={field} measurements={measurements} periods={periods} />
            ))}
          </div>
          {periods.length > 0 && (
            <div style={{ display: 'grid', gap: 8 }}>
              <h4 style={{ margin: 0, fontSize: 13.5 }}>{t('Change per PT period')}</h4>
              <PeriodSummary periods={periods} />
            </div>
          )}
          <div style={{ display: 'grid', gap: 8 }}>
            <h4 style={{ margin: 0, fontSize: 13.5 }}>{t('All measurements')}</h4>
            <MeasurementList
              measurements={measurements}
              onEdit={(m) => setForm({ measurement: m })}
              onChanged={load}
              onDeleted={load}
            />
          </div>
        </>
      )}

      {form && (
        <MeasurementFormModal
          memberId={memberId}
          measurement={form.measurement}
          canComment={Boolean(access?.canComment)}
          onClose={() => setForm(null)}
          onSaved={() => { setForm(null); load(); }}
        />
      )}
    </div>
  );
}

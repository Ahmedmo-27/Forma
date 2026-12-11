import { Card } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { useFormat } from '../../../i18n/useFormat';
import { SUMMARY_FIELDS, fieldMeta, formatDelta, deltaTone } from '../../../lib/progress';

const TONE = { good: 'var(--green)', bad: 'var(--red)', neutral: 'var(--t2)' };

/** Start-versus-latest change of the key measurements in each PT period, newest period first. */
export default function PeriodSummary({ periods }) {
  const { t } = useI18n();
  const { fmtDate, fmtNumber } = useFormat();
  if (!periods?.length) return null;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
      {[...periods].reverse().map((p, index) => (
        <Card key={p.id || index} style={{ padding: 12, borderInlineStart: p.active ? '3px solid var(--navy)' : undefined }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
            <strong style={{ fontSize: 13 }}>
              {fmtDate(p.startDate, { day: 'numeric', month: 'short', year: 'numeric' })} – {fmtDate(p.endDate, { day: 'numeric', month: 'short', year: 'numeric' })}
            </strong>
            <span style={{ fontSize: 11.5, color: p.active ? 'var(--navy)' : 'var(--t3)', fontWeight: 700 }}>
              {p.active ? t('Current PT') : t('{count} entries', { count: p.count })}
            </span>
          </div>
          {p.count === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--t3)' }}>{t('No measurements in this PT period')}</div>
          ) : (
            <div style={{ display: 'grid', gap: 4 }}>
              {SUMMARY_FIELDS.map((field) => {
                const change = p.change?.[field];
                if (!change) return null;
                const meta = fieldMeta(field);
                return (
                  <div key={field} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12.5 }}>
                    <span style={{ color: 'var(--t3)' }}>{t(meta.label)}</span>
                    <span dir="ltr" style={{ color: 'var(--t1)' }}>
                      {fmtNumber(change.first)} → {fmtNumber(change.latest)} {meta.unit}
                      {change.delta != null && (
                        <strong style={{ marginInlineStart: 6, color: TONE[deltaTone(field, change.delta)] }}>
                          ({formatDelta(change.delta, meta.digits)})
                        </strong>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}

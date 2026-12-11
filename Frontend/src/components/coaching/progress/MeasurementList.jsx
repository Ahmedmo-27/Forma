import { useState } from 'react';
import toast from 'react-hot-toast';
import { Pencil, Trash2, MessageSquare } from 'lucide-react';
import { Btn, Card, Modal, Textarea } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { useFormat } from '../../../i18n/useFormat';
import { deleteMeasurement, updateMeasurement } from '../../../api/coachingProgress';
import { SUMMARY_FIELDS, MEASUREMENT_FIELDS, fieldMeta, formatDelta, deltaTone } from '../../../lib/progress';
import MeasurementPhoto from './MeasurementPhoto';

const TONE = { good: 'var(--green)', bad: 'var(--red)', neutral: 'var(--t3)' };

function CommentModal({ measurement, onClose, onSaved }) {
  const { t } = useI18n();
  const [text, setText] = useState(measurement.coachComment || '');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const res = await updateMeasurement(measurement.id, { coachComment: text.trim() });
      toast.success(t('Comment saved'));
      onSaved(res.data.measurement);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Something went wrong'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Coach comment')}
      footer={(
        <>
          <Btn variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Btn>
          <Btn onClick={save} disabled={saving}>{t('Save')}</Btn>
        </>
      )}
    >
      <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={4} />
    </Modal>
  );
}

/** Entries newest first, with each key value's change since the previous entry. */
export default function MeasurementList({ measurements, onEdit, onChanged, onDeleted }) {
  const { t } = useI18n();
  const { fmtDate, fmtNumber } = useFormat();
  const [commenting, setCommenting] = useState(null);

  const remove = async (m) => {
    if (!window.confirm(t('Delete this measurement?'))) return;
    try {
      await deleteMeasurement(m.id);
      toast.success(t('Measurement deleted'));
      onDeleted?.(m.id);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Something went wrong'));
    }
  };

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {measurements.map((m) => {
        const extras = MEASUREMENT_FIELDS.filter((f) => !SUMMARY_FIELDS.includes(f.key) && m[f.key] != null);
        return (
          <Card key={m.id} style={{ padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ display: 'grid', gap: 2 }}>
                <strong style={{ fontSize: 13.5 }}>{fmtDate(m.measuredAt, { day: 'numeric', month: 'short', year: 'numeric' })}</strong>
                <span style={{ fontSize: 11.5, color: 'var(--t3)' }}>
                  {m.recordedBy?.kind === 'member'
                    ? t('Logged by the member')
                    : m.recordedBy?.name ? t('Recorded by {name}', { name: m.recordedBy.name }) : t('Recorded by staff')}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <MeasurementPhoto measurement={m} canEdit={m.canEdit} onChange={onChanged} />
                {m.canComment && (
                  <Btn size="sm" variant="ghost" onClick={() => setCommenting(m)}><MessageSquare size={13} /> {t('Comment')}</Btn>
                )}
                {m.canEdit && <Btn size="sm" variant="ghost" onClick={() => onEdit(m)}><Pencil size={13} /> {t('Edit')}</Btn>}
                {m.canDelete && <Btn size="sm" variant="ghost" onClick={() => remove(m)}><Trash2 size={13} /></Btn>}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 10 }}>
              {SUMMARY_FIELDS.map((field) => {
                if (m[field] == null) return null;
                const meta = fieldMeta(field);
                const delta = m.delta?.[field];
                return (
                  <div key={field} style={{ display: 'grid', gap: 1 }}>
                    <span style={{ fontSize: 11, color: 'var(--t3)' }}>{t(meta.label)}</span>
                    <span style={{ fontSize: 14, fontWeight: 700 }}>
                      {fmtNumber(m[field])} <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--t3)' }}>{meta.unit}</span>
                      {delta != null && (
                        <span dir="ltr" style={{ marginInlineStart: 6, fontSize: 12, color: TONE[deltaTone(field, delta)] }}>{formatDelta(delta, meta.digits)}</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
            {extras.length > 0 && (
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 8, fontSize: 12, color: 'var(--t2)' }}>
                {extras.map((f) => (
                  <span key={f.key}>{t(f.label)}: <strong>{fmtNumber(m[f.key])}</strong> {f.unit}</span>
                ))}
              </div>
            )}
            {m.notes && <div style={{ marginTop: 8, fontSize: 12.5, color: 'var(--t2)', whiteSpace: 'pre-wrap' }}>{m.notes}</div>}
            {m.coachComment && (
              <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: 'var(--bg)', fontSize: 12.5, whiteSpace: 'pre-wrap' }}>
                <strong style={{ fontSize: 11.5, color: 'var(--t3)', display: 'block', marginBottom: 2 }}>{t('Coach comment')}</strong>
                {m.coachComment}
              </div>
            )}
          </Card>
        );
      })}
      {commenting && (
        <CommentModal
          measurement={commenting}
          onClose={() => setCommenting(null)}
          onSaved={(saved) => { setCommenting(null); onChanged?.(saved); }}
        />
      )}
    </div>
  );
}

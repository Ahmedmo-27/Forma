import { useState } from 'react';
import toast from 'react-hot-toast';
import { Modal, Btn, Input, Select, Textarea, ConfirmDialog, Spinner } from './ui';
import { updateCheckInRecord, deleteCheckInRecord } from '../api/endpoints';
import { toCairoInputValue, fromCairoInputValue } from '../lib/cairoTime';
import { useI18n } from '../i18n/useI18n';

/** Fix a check-in record's time, branch and note, or delete it. */
export default function CheckInRecordModal({ entry, locations = [], showBranch = false, packageOptions = null, onClose, onSaved }) {
  const { t } = useI18n();
  const [time, setTime] = useState(() => toCairoInputValue(entry.time));
  const [locationId, setLocationId] = useState(() => (entry.locationId ? String(entry.locationId) : ''));
  const [note, setNote] = useState(entry.note || '');
  const [subscriptionId, setSubscriptionId] = useState(() => (entry.subscriptionId ? String(entry.subscriptionId) : ''));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const memberId = entry.member?._id;
  const errMsg = (err) => err.normalized?.message || err.response?.data?.message || t('Something went wrong');

  const save = async () => {
    const when = fromCairoInputValue(time);
    if (!when) { toast.error(t('Enter a valid check-in time')); return; }
    const body = {};
    if (when.getTime() !== new Date(entry.time).getTime()) body.time = when.toISOString();
    if (showBranch && locationId && locationId !== String(entry.locationId || '')) body.locationId = locationId;
    if (note.trim() !== (entry.note || '')) body.note = note.trim();
    if (packageOptions && subscriptionId && subscriptionId !== String(entry.subscriptionId || '')) body.subscriptionId = subscriptionId;
    if (!Object.keys(body).length) { onClose(); return; }
    setSaving(true);
    try {
      await updateCheckInRecord(memberId, entry._id, body);
      toast.success(t('Check-in updated'));
      onSaved();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      const r = await deleteCheckInRecord(memberId, entry._id);
      toast.success(r.data?.refunded ? t('Check-in deleted and the session returned to the package') : t('Check-in deleted'));
      onSaved();
    } catch (err) {
      toast.error(errMsg(err));
      setSaving(false);
      setConfirmDelete(false);
    }
  };

  return (
    <>
      <Modal
        open
        onClose={saving ? undefined : onClose}
        title={t('Edit check-in · {name}', { name: entry.member?.name || '' })}
        size="sm"
        footer={(
          <>
            <Btn variant="danger" size="sm" onClick={() => setConfirmDelete(true)} disabled={saving} style={{ marginInlineEnd: 'auto' }}>
              {t('Delete')}
            </Btn>
            <Btn variant="ghost" size="sm" onClick={onClose} disabled={saving}>{t('Cancel')}</Btn>
            <Btn size="sm" onClick={save} disabled={saving}>{saving ? <Spinner size="sm" /> : t('Save')}</Btn>
          </>
        )}
      >
        <div style={{ display: 'grid', gap: 12 }}>
          {entry.text && <div style={{ fontSize: 12, color: 'var(--t3)' }}>{entry.text}</div>}
          <Input
            label={t('Check-in time')}
            type="datetime-local"
            value={time}
            max={toCairoInputValue(new Date())}
            onChange={(e) => setTime(e.target.value)}
          />
          {showBranch && (
            <Select
              label={t('Branch')}
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              options={[
                ...(locationId ? [] : [{ value: '', label: t('Select a branch') }]),
                ...locations.map((loc) => ({ value: String(loc._id), label: loc.name })),
              ]}
            />
          )}
          {packageOptions?.length > 0 && (
            <Select
              label={t('Package used')}
              value={subscriptionId}
              onChange={(e) => setSubscriptionId(e.target.value)}
              options={[
                ...(subscriptionId ? [] : [{ value: '', label: t('Select a package') }]),
                ...packageOptions.map((opt) => ({ value: String(opt._id), label: opt.name || t('Package') })),
              ]}
            />
          )}
          <Textarea
            label={t('Note')}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </Modal>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        loading={saving}
        danger
        title={t('Delete check-in?')}
        message={t('This removes the visit from the check-in log. If it used a session from a package, the session is returned.')}
        confirmLabel={t('Delete')}
      />
    </>
  );
}

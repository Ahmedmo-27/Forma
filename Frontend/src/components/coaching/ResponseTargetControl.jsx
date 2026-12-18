import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Btn, Input, Switch } from '../ui';
import { saveResponseTarget } from '../../api/coachingOversight';
import { useI18n } from '../../i18n/useI18n';

/**
 * PT Report → the gym's target for how fast coaches answer a client's workout, check-in or form clip.
 * Owner / General Manager only; off means no target at all (no on-time share, no late tags).
 */
export default function ResponseTargetControl({ value, onSaved }) {
  const { t } = useI18n();
  const [on, setOn] = useState(value != null);
  const [hours, setHours] = useState(String(value ?? 24));
  const [saving, setSaving] = useState(false);
  useEffect(() => { setOn(value != null); setHours(String(value ?? 24)); }, [value]);

  const save = async (nextOn, nextHours) => {
    const n = Number(nextHours);
    if (nextOn && (!Number.isInteger(n) || n < 1 || n > 168)) {
      toast.error(t('Enter whole hours from 1 to 168'));
      return;
    }
    setSaving(true);
    try {
      const res = await saveResponseTarget(nextOn ? n : null);
      toast.success(nextOn ? t('Response target saved') : t('Response target turned off'));
      onSaved?.(res.data.responseTargetHours);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Could not save the response target'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
      <Switch
        label={t('Coach response target')}
        hint={t('How fast coaches should answer a workout, check-in or form clip.')}
        checked={on}
        disabled={saving}
        onChange={(next) => { setOn(next); if (!next) save(false); }}
      />
      {on && (
        <>
          <Input
            label={t('Hours')}
            type="number"
            min={1}
            max={168}
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            fieldStyle={{ width: 100 }}
          />
          <Btn size="sm" disabled={saving} onClick={() => save(true, hours)}>{t('Save')}</Btn>
        </>
      )}
    </div>
  );
}

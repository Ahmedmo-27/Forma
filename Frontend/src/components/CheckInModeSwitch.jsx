import { useState } from 'react';
import toast from 'react-hot-toast';
import { CreditCard, QrCode, Settings2 } from 'lucide-react';
import { updateLocationCheckInMode } from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';
import { branchModeChoice, checkInModeLabel, defaultModeOf, effectiveModeOf } from '../lib/checkInMode';

/**
 * Switch for one branch's check-in mode: follow the gym default, QR, or a
 * physical access card. Read-only for staff who may not change it.
 */
export default function CheckInModeSwitch({ location, canEdit = false, onChanged, compact = false }) {
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const choice = branchModeChoice(location);
  const defaultMode = defaultModeOf(location);

  const choose = async (next) => {
    if (!canEdit || saving || next === choice || !location?._id) return;
    setSaving(true);
    try {
      const res = await updateLocationCheckInMode(location._id, next);
      const updated = res.data?.location || {
        ...location,
        checkInModeOverride: next === 'DEFAULT' ? null : next,
        checkInModeSource: next === 'DEFAULT' ? 'DEFAULT' : 'BRANCH',
        checkInMode: next === 'DEFAULT' ? defaultMode : next,
      };
      const mode = effectiveModeOf(updated);
      toast.success(next === 'DEFAULT'
        ? t('{branch} now follows the gym default ({mode})', { branch: location.name, mode: t(checkInModeLabel(mode)) })
        : mode === 'ACCESS_CARD'
          ? t('{branch} now checks in with access cards', { branch: location.name })
          : t('{branch} now checks in with QR codes', { branch: location.name }));
      onChanged?.(updated);
    } catch (err) {
      toast.error(err.normalized?.message || err.response?.data?.message || t('Could not change the check-in mode'));
    } finally {
      setSaving(false);
    }
  };

  const options = [
    {
      value: 'DEFAULT',
      label: compact ? t('Default') : t('Gym default'),
      hint: t('Follows the gym default: {mode}', { mode: t(checkInModeLabel(defaultMode)) }),
      Icon: Settings2,
    },
    { value: 'QR', label: compact ? t('QR') : t('QR check-in'), Icon: QrCode },
    { value: 'ACCESS_CARD', label: t('Access card'), Icon: CreditCard },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: compact ? '100%' : undefined }}>
      <div
        role="radiogroup"
        aria-label={t('Check-in mode for {branch}', { branch: location?.name || '' })}
        style={{
          display: 'inline-flex', padding: 3, gap: 3, borderRadius: 10,
          background: 'var(--bg2, #F3F4F6)', border: '1px solid var(--border, #E5E7EB)',
          opacity: saving ? 0.7 : 1, width: compact ? '100%' : undefined,
        }}
      >
        {options.map(({ value, label, hint, Icon }) => {
          const active = value === choice;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={!canEdit || saving}
              onClick={() => choose(value)}
              title={canEdit ? hint : t('Only the owner or general manager can change this')}
              style={{
                flex: compact ? 1 : undefined,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                padding: compact ? '6px 6px' : '6px 12px', borderRadius: 8, border: 'none',
                fontSize: 12, fontWeight: 700, fontFamily: 'inherit', whiteSpace: 'nowrap',
                cursor: canEdit && !active ? 'pointer' : 'default',
                background: active ? 'var(--card, #fff)' : 'transparent',
                color: active ? 'var(--navy)' : 'var(--t3, #6B7280)',
                boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              <Icon size={13} aria-hidden /> {label}
            </button>
          );
        })}
      </div>
      {choice === 'DEFAULT' && (
        <span style={{ fontSize: 11, color: 'var(--t3, #6B7280)' }}>
          {t('Follows the gym default: {mode}', { mode: t(checkInModeLabel(defaultMode)) })}
        </span>
      )}
    </div>
  );
}

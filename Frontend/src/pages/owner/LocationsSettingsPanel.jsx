import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Activity, CreditCard, MapPin, Pencil, Plus, QrCode, Trash2 } from 'lucide-react';
import { Card, CardHeader, Input, Btn, Spinner } from '../../components/ui';
import {
  listLocations,
  createLocation,
  updateLocation,
  deleteLocation,
  updateDefaultCheckInMode,
} from '../../api/endpoints';
import { useTenant } from '../../context/TenantContext';
import { useLocationScope } from '../../context/LocationContext';
import { useI18n } from '../../i18n/useI18n';
import { useAuth } from '../../context/AuthContext';
import CheckInModeSwitch from '../../components/CheckInModeSwitch';
import BranchOccupancyModal from '../../components/BranchOccupancyModal';
import { canEditCheckInMode } from '../../lib/checkInMode';

export default function LocationsSettingsPanel() {
  const { t } = useI18n();
  const { hasFeature, limits, usage, hasSessions, currency } = useTenant();
  const { refreshLocations } = useLocationScope();
  const { user } = useAuth();
  const canSwitchMode = canEditCheckInMode(user);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: '', branch_location: '', openGymDropInPrice: '' });
  const [editingId, setEditingId] = useState(null);
  const [occupancyFor, setOccupancyFor] = useState(null);
  const [defaultMode, setDefaultMode] = useState('QR');
  const [savingDefault, setSavingDefault] = useState(false);

  const multi = hasFeature('multi_branches');
  const maxBranches = limits?.maxBranches ?? 1;
  const branchCount = usage?.branches ?? locations.length;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await listLocations();
      setLocations(data?.locations || []);
      setDefaultMode(data?.defaultCheckInMode === 'ACCESS_CARD' ? 'ACCESS_CARD' : 'QR');
    } catch (err) {
      toast.error(err.normalized?.message || t('Failed to load locations'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  const resetForm = () => {
    setForm({ name: '', branch_location: '', openGymDropInPrice: '' });
    setEditingId(null);
  };

  const startEdit = (loc) => {
    setEditingId(loc._id);
    setForm({
      name: loc.name || '',
      branch_location: loc.branch_location || '',
      openGymDropInPrice: loc.openGymDropInPrice == null ? '' : String(loc.openGymDropInPrice),
    });
  };

  const handleSave = async () => {
    const name = form.name.trim();
    if (!name) {
      toast.error(t('Location name is required'));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name,
        branch_location: form.branch_location.trim(),
      };
      if (hasSessions) {
        payload.openGymDropInPrice = form.openGymDropInPrice === ''
          ? null
          : Number(form.openGymDropInPrice);
      }
      if (editingId) {
        await updateLocation(editingId, payload);
        toast.success(t('Location updated'));
      } else {
        // Let the API enforce plan/feature/limits — avoid stale client feature flags
        await createLocation(payload);
        toast.success(t('Location created'));
      }
      resetForm();
      await load();
      await refreshLocations();
    } catch (err) {
      toast.error(err.normalized?.message || err.response?.data?.message || t('Save failed'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (loc) => {
    if (!window.confirm(t('Delete location "{name}"? Members must be reassigned first.', { name: loc.name }))) return;
    try {
      await deleteLocation(loc._id);
      toast.success(t('Location deleted'));
      if (editingId === loc._id) resetForm();
      await load();
      await refreshLocations();
    } catch (err) {
      toast.error(err.normalized?.message || err.response?.data?.message || t('Delete failed'));
    }
  };

  const chooseDefaultMode = async (next) => {
    if (!canSwitchMode || savingDefault || next === defaultMode) return;
    setSavingDefault(true);
    try {
      const { data } = await updateDefaultCheckInMode(next);
      setDefaultMode(data?.defaultCheckInMode || next);
      if (Array.isArray(data?.locations)) setLocations(data.locations);
      toast.success(next === 'ACCESS_CARD'
        ? t('Default check-in mode is now access card')
        : t('Default check-in mode is now QR check-in'));
      refreshLocations?.();
    } catch (err) {
      toast.error(err.normalized?.message || err.response?.data?.message || t('Could not change the check-in mode'));
    } finally {
      setSavingDefault(false);
    }
  };

  const followingDefault = locations.filter((loc) => !loc.checkInModeOverride).length;

  if (!multi && locations.length <= 1) {
    // Still show the single location + upgrade hint
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <Card>
        <CardHeader
          title={t('Default check-in mode')}
          sub={t('How members check in at every branch that does not pick its own mode. Each branch below can follow this default or override it.')}
        />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 12 }} role="radiogroup" aria-label={t('Default check-in mode')}>
          {[
            { value: 'QR', Icon: QrCode, title: t('QR check-in'), desc: t('The desk scans the member\'s QR code.') },
            { value: 'ACCESS_CARD', Icon: CreditCard, title: t('Access card'), desc: t('Members tap an RFID/NFC card on the branch reader.') },
          ].map(({ value, Icon, title, desc }) => {
            const active = defaultMode === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={!canSwitchMode || savingDefault}
                onClick={() => chooseDefaultMode(value)}
                style={{
                  flex: '1 1 220px', display: 'flex', alignItems: 'flex-start', gap: 10, textAlign: 'start',
                  padding: '12px 14px', borderRadius: 10, fontFamily: 'inherit',
                  border: active ? '2px solid var(--navy)' : '1px solid #E5E7EB',
                  background: active ? 'color-mix(in srgb, var(--navy) 6%, #fff)' : '#fff',
                  cursor: canSwitchMode && !active ? 'pointer' : 'default',
                  opacity: savingDefault ? 0.7 : 1,
                }}
              >
                <Icon size={18} style={{ color: 'var(--navy)', flexShrink: 0, marginTop: 1 }} aria-hidden />
                <span>
                  <span style={{ display: 'block', fontWeight: 700, fontSize: 14, color: '#111827' }}>{title}</span>
                  <span style={{ display: 'block', fontSize: 12, color: '#6B7280', marginTop: 2 }}>{desc}</span>
                </span>
              </button>
            );
          })}
        </div>
        {!loading && locations.length > 0 && (
          <p style={{ fontSize: 12, color: '#6B7280', margin: '10px 0 0' }}>
            {t('{count} of {total} branches follow the default.', { count: followingDefault, total: locations.length })}
          </p>
        )}
      </Card>
      <Card>
        <CardHeader
          title={t('Locations / Branches')}
          sub={
            multi
              ? (branchCount > 1
                ? t('Manage gym branches. Quota: {count} / {max}', { count: branchCount, max: maxBranches })
                : t('Manage gym branches.'))
              : t('Multi-branch is not enabled for your gym. You can keep one Main location.')
          }
        />
        {loading ? (
          <div style={{ padding: 24, display: 'flex', justifyContent: 'center' }}><Spinner /></div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
            {locations.length === 0 && (
              <p style={{ fontSize: 13, color: '#6B7280', margin: 0 }}>
                {t('No locations yet. Create your Main branch below.')}
              </p>
            )}
            {locations.map((loc) => (
              <div
                key={loc._id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 10,
                  border: '1px solid #E5E7EB',
                  background: editingId === loc._id ? '#F5F3FF' : '#fff',
                }}
              >
                <div style={{
                  width: 36, height: 36, borderRadius: 8,
                  background: 'color-mix(in srgb, var(--navy) 12%, #fff)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: 'var(--navy)', flexShrink: 0,
                }}>
                  <MapPin size={18} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#111827' }}>{loc.name}</div>
                  <div style={{ fontSize: 12, color: '#6B7280' }}>
                    {t('Code:')} <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{loc.locationId}</span>
                    {loc.branch_location ? (
                      <>
                        {' · '}
                        <a href={loc.branch_location} target="_blank" rel="noreferrer" style={{ color: 'var(--navy)' }}>
                          {t('Maps link')}
                        </a>
                      </>
                    ) : null}
                    {hasSessions ? (
                      <>
                        {' · '}
                        {loc.openGymDropInPrice == null
                          ? t('Open gym: default')
                          : t('Open gym: {price} {currency}', { price: loc.openGymDropInPrice, currency })}
                      </>
                    ) : null}
                  </div>
                </div>
                <CheckInModeSwitch
                  location={loc}
                  canEdit={canSwitchMode}
                  onChanged={(updated) => {
                    setLocations((rows) => rows.map((row) => (row._id === updated._id ? { ...row, ...updated } : row)));
                    refreshLocations?.();
                  }}
                />
                {canSwitchMode && (
                  <button
                    type="button"
                    onClick={() => setOccupancyFor(loc)}
                    aria-label={t('Busyness and peak hours')}
                    title={t('Busyness and peak hours')}
                    style={{
                      background: loc.occupancy?.enabled ? 'color-mix(in srgb, var(--navy) 10%, #fff)' : 'none',
                      border: '1px solid #E5E7EB', borderRadius: 8,
                      width: 34, height: 34, cursor: 'pointer', color: loc.occupancy?.enabled ? 'var(--navy)' : '#374151',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}
                  >
                    <Activity size={14} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => startEdit(loc)}
                  aria-label={t('Edit location')}
                  style={{
                    background: 'none', border: '1px solid #E5E7EB', borderRadius: 8,
                    width: 34, height: 34, cursor: 'pointer', color: '#374151',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(loc)}
                  aria-label={t('Delete location')}
                  style={{
                    background: 'none', border: '1px solid #FECACA', borderRadius: 8,
                    width: 34, height: 34, cursor: 'pointer', color: '#DC2626',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title={editingId ? t('Edit location') : t('Add location')}
          sub={t('Name and optional Google Maps link. Location code is generated automatically.')}
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
          <Input
            label={t('Name')}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder={t('e.g. Downtown Branch')}
          />
          <Input
            label={t('Google Maps link')}
            value={form.branch_location}
            onChange={(e) => setForm((f) => ({ ...f, branch_location: e.target.value }))}
            // i18n-ignore
            placeholder="https://maps.google.com/..."
            dir="ltr"
          />
          {hasSessions && (
            <Input
              label={t('Open gym / day-use drop-in ({currency})', { currency })}
              type="number"
              min="0"
              value={form.openGymDropInPrice}
              onChange={(e) => setForm((f) => ({ ...f, openGymDropInPrice: e.target.value }))}
              placeholder={t('Leave blank for gym default')}
              hint={t('Override the default open-gym drop-in price for this branch only')}
            />
          )}
          <div style={{ display: 'flex', gap: 10 }}>
            <Btn variant="primary" onClick={handleSave} disabled={saving}>
              {saving ? <><Spinner size="sm" /> {t('Saving…')}</> : (
                editingId ? t('Save changes') : <><Plus size={16} /> {t('Create location')}</>
              )}
            </Btn>
            {editingId && (
              <Btn variant="ghost" onClick={resetForm} disabled={saving}>{t('Cancel')}</Btn>
            )}
          </div>
        </div>
      </Card>
      {occupancyFor && (
        <BranchOccupancyModal
          location={occupancyFor}
          onClose={() => setOccupancyFor(null)}
          onSaved={(updated) => {
            if (updated) setLocations((rows) => rows.map((row) => (row._id === updated._id ? { ...row, ...updated } : row)));
          }}
        />
      )}
    </div>
  );
}

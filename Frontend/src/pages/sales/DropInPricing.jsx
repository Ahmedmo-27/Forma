import { useCallback, useState } from 'react';
import { Navigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import Layout from '../../components/Layout';
import {
  PageHeader, Card, CardHeader, Btn, Spinner, Input, Table,
} from '../../components/ui';
import {
  getDropInPricing, updateDropInDefaults, updateBranchOpenGymPrice, updateSession,
} from '../../api/endpoints';
import { useTenant } from '../../context/TenantContext';
import { useI18n } from '../../i18n/useI18n';

export default function DropInPricing() {
  const { t } = useI18n();
  const {
    allowsOpenGymDropIns, allowsSessionDropIns, currency, refreshTenant,
  } = useTenant();
  const canUseDropIns = allowsOpenGymDropIns || allowsSessionDropIns;
  usePageTitle(t('Drop-in pricing'));

  const [loading, setLoading] = useState(true);
  const [defaults, setDefaults] = useState({ defaultSessionDropInPrice: 0, defaultOpenGymDropInPrice: 0 });
  const [openGym, setOpenGym] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [busyKey, setBusyKey] = useState('');

  const load = useCallback(async () => {
    if (!canUseDropIns) return;
    setLoading(true);
    try {
      const res = await getDropInPricing({ branchOnly: true });
      setDefaults(res.data?.defaults || { defaultSessionDropInPrice: 0, defaultOpenGymDropInPrice: 0 });
      setOpenGym(res.data?.openGym || []);
      setSessions(res.data?.sessions || []);
    } catch {
      toast.error(t('Failed to load drop-in pricing'));
    } finally {
      setLoading(false);
    }
  }, [t, canUseDropIns]);

  useLocationEffect(() => { load(); }, [load]);

  if (!canUseDropIns) return <Navigate to="/management" replace />;

  const saveDefaults = async () => {
    setSavingDefaults(true);
    try {
      await updateDropInDefaults({
        defaultSessionDropInPrice: Number(defaults.defaultSessionDropInPrice) || 0,
        defaultOpenGymDropInPrice: Number(defaults.defaultOpenGymDropInPrice) || 0,
      });
      toast.success(t('Defaults saved'));
      await refreshTenant?.();
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to save defaults'));
    } finally {
      setSavingDefaults(false);
    }
  };

  const saveBranchPrice = async (row, value) => {
    const key = `branch-${row.locationId}`;
    setBusyKey(key);
    try {
      await updateBranchOpenGymPrice(row.locationId, {
        openGymDropInPrice: value === '' || value == null ? null : Number(value),
      });
      toast.success(t('Branch price updated'));
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to update branch price'));
    } finally {
      setBusyKey('');
    }
  };

  const saveSessionPrice = async (row, { dropInPrice, allowDropIn }) => {
    const key = `session-${row.sessionId}`;
    setBusyKey(key);
    try {
      await updateSession(row.sessionId, {
        dropInPrice: dropInPrice === '' || dropInPrice == null ? null : Number(dropInPrice),
        allowDropIn,
      });
      toast.success(t('Session drop-in updated'));
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to update session price'));
    } finally {
      setBusyKey('');
    }
  };

  return (
    <Layout>
      <PageHeader
        walkthrough="dropin-pricing-header"
        title={t('Drop-in pricing')}
        backTo="/management"
        backLabel={t('Management')}
      />
      <div className="page-wrap" data-walkthrough="dropin-pricing-board" style={{ paddingTop: 20, paddingBottom: 32, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <Card>
          <CardHeader
            title={t('Defaults')}
            sub={t('Used when a session or branch does not set its own drop-in / day-use price')}
          />
          {loading ? (
            <div style={{ padding: 20 }}><Spinner /></div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, paddingTop: 8 }}>
              <Input
                label={t('Default open gym / day-use ({currency})', { currency })}
                type="number"
                min="0"
                value={defaults.defaultOpenGymDropInPrice}
                onChange={(e) => setDefaults({ ...defaults, defaultOpenGymDropInPrice: e.target.value })}
              />
              <Input
                label={t('Default session drop-in ({currency})', { currency })}
                type="number"
                min="0"
                value={defaults.defaultSessionDropInPrice}
                onChange={(e) => setDefaults({ ...defaults, defaultSessionDropInPrice: e.target.value })}
              />
              <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                <Btn variant="blue" size="sm" onClick={saveDefaults} disabled={savingDefaults}>
                  {savingDefaults ? <Spinner size="sm" /> : t('Save defaults')}
                </Btn>
              </div>
            </div>
          )}
        </Card>

        <Card noPad>
          <CardHeader title={t('Open gym by branch')} sub={t('Leave blank to use the default')} />
          <Table headers={[t('Branch'), t('Override'), t('Resolved'), '']} loading={loading} skeletonRows={3}>
            {openGym.map((row) => (
              <BranchPriceRow
                key={`${row.locationId}-${row.openGymDropInPrice ?? 'd'}-${row.resolvedPrice}`}
                row={row}
                currency={currency}
                busy={busyKey === `branch-${row.locationId}`}
                onSave={saveBranchPrice}
                t={t}
              />
            ))}
          </Table>
        </Card>

        <Card noPad>
          <CardHeader title={t('Session drop-ins')} sub={t('Per-session price, or leave blank for the default')} />
          <Table headers={[t('Session'), t('Allow drop-in'), t('Override'), t('Resolved'), '']} loading={loading} skeletonRows={3}>
            {sessions.map((row) => (
              <SessionPriceRow
                key={`${row.sessionId}-${row.dropInPrice ?? 'd'}-${row.allowDropIn}-${row.resolvedPrice}`}
                row={row}
                currency={currency}
                busy={busyKey === `session-${row.sessionId}`}
                onSave={saveSessionPrice}
                t={t}
              />
            ))}
          </Table>
        </Card>
      </div>
    </Layout>
  );
}

function BranchPriceRow({ row, currency, busy, onSave, t }) {
  const [value, setValue] = useState(row.openGymDropInPrice == null ? '' : String(row.openGymDropInPrice));
  return (
    <tr style={{ borderBottom: '1px solid var(--border)' }}>
      <td style={{ padding: '10px 14px', fontWeight: 600 }}>{row.name}</td>
      <td style={{ padding: '10px 14px' }}>
        <Input
          type="number"
          min="0"
          value={value}
          placeholder={t('Default')}
          onChange={(e) => setValue(e.target.value)}
        />
      </td>
      <td style={{ padding: '10px 14px' }}>{row.resolvedPrice} {currency} <span style={{ color: 'var(--t4)', fontSize: 11 }}>({row.source})</span></td>
      <td style={{ padding: '10px 14px' }}>
        <Btn variant="outline" size="xs" disabled={busy} onClick={() => onSave(row, value)}>
          {busy ? <Spinner size="sm" /> : t('Save')}
        </Btn>
      </td>
    </tr>
  );
}

function SessionPriceRow({ row, currency, busy, onSave, t }) {
  const [value, setValue] = useState(row.dropInPrice == null ? '' : String(row.dropInPrice));
  const [allow, setAllow] = useState(row.allowDropIn !== false);
  return (
    <tr style={{ borderBottom: '1px solid var(--border)' }}>
      <td style={{ padding: '10px 14px', fontWeight: 600 }}>{row.name}</td>
      <td style={{ padding: '10px 14px' }}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
          <input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} />
          {allow ? t('Yes') : t('No')}
        </label>
      </td>
      <td style={{ padding: '10px 14px' }}>
        <Input
          type="number"
          min="0"
          value={value}
          placeholder={t('Default')}
          onChange={(e) => setValue(e.target.value)}
          disabled={!allow}
        />
      </td>
      <td style={{ padding: '10px 14px' }}>{row.resolvedPrice} {currency} <span style={{ color: 'var(--t4)', fontSize: 11 }}>({row.source})</span></td>
      <td style={{ padding: '10px 14px' }}>
        <Btn variant="outline" size="xs" disabled={busy} onClick={() => onSave(row, { dropInPrice: value, allowDropIn: allow })}>
          {busy ? <Spinner size="sm" /> : t('Save')}
        </Btn>
      </td>
    </tr>
  );
}

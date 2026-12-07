import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardHeader, Table, EmptyState, Spinner, Btn } from '../../../components/ui';
import { getMemberSessionActivity } from '../../../api/endpoints';
import { useI18n } from '../../../i18n/useI18n';
import { useMemberDates } from '../useMemberDates';
import { useAuth } from '../../../context/AuthContext';
import AddDropInModal from './AddDropInModal';

// Same roles the drop-in endpoints accept.
const DROP_IN_ROLES = ['Owner', 'General Manager', 'Sales Manager', 'Sales', 'Receptionist'];

function methodLabel(t, method) {
  if (method === 'drop_in') return t('Drop-in');
  if (method === 'comp') return t('Comp');
  return t('Package');
}

function TypeChip({ children }) {
  return (
    <span style={{
      fontSize: 11, fontWeight: 600, color: 'var(--t2)',
      background: 'var(--bg)', border: '1px solid var(--border)',
      padding: '2px 7px', borderRadius: 4, whiteSpace: 'nowrap',
    }}>
      {children}
    </span>
  );
}

function kindLabel(t, kind) {
  if (kind === 'session') return t('Session');
  if (kind === 'open_gym') return t('Open gym');
  return kind || '—';
}

export default function SessionActivityTab({ memberId, memberName, isBlocked = false }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const canAddDropIn = DROP_IN_ROLES.includes(user?.role) && !isBlocked;
  const [addOpen, setAddOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const { fmtDateTime } = useMemberDates();
  const [tab, setTab] = useState('attendance'); // 'attendance' | 'dropins'
  const [loading, setLoading] = useState(true);
  const [dropIns, setDropIns] = useState([]);
  const [sessionAttendance, setSessionAttendance] = useState([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!reloadKey) setLoading(true);
      try {
        const res = await getMemberSessionActivity(memberId);
        if (cancelled) return;
        setDropIns(res.data?.dropIns || []);
        setSessionAttendance(res.data?.sessionAttendance || []);
      } catch (err) {
        if (!cancelled) {
          toast.error(err.response?.data?.message || t('Failed to load session activity'));
          setDropIns([]);
          setSessionAttendance([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [memberId, t, reloadKey]);

  if (loading) {
    return (
      <div style={{ padding: 40, display: 'flex', justifyContent: 'center' }}>
        <Spinner />
      </div>
    );
  }

  return (
    <div data-walkthrough="member-session-activity" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
        {[
          { id: 'attendance', label: t('Session attendance ({count})', { count: sessionAttendance.length }) },
          { id: 'dropins', label: t('Drop-ins ({count})', { count: dropIns.length }) },
        ].map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => setTab(st.id)}
            style={{
              padding: '8px 18px', background: 'none', border: 'none',
              borderBottom: `2px solid ${tab === st.id ? 'var(--navy)' : 'transparent'}`,
              marginBottom: -1,
              color: tab === st.id ? 'var(--t1)' : 'var(--t3)',
              fontSize: 13, fontWeight: tab === st.id ? 700 : 400,
              cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
            }}
          >
            {st.label}
          </button>
        ))}
        {canAddDropIn && (
          <div style={{ marginInlineStart: 'auto', paddingBottom: 6 }}>
            <Btn variant="blue" size="sm" onClick={() => setAddOpen(true)}>{t('Add drop-in')}</Btn>
          </div>
        )}
      </div>

      <AddDropInModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        memberId={memberId}
        memberName={memberName}
        onRecorded={() => setReloadKey((k) => k + 1)}
      />

      {tab === 'attendance' && (
        <Card noPad>
          <CardHeader title={t('Session attendance history')} />
          {!sessionAttendance.length ? (
            <EmptyState message={t('No session attendance recorded yet')} />
          ) : (
            <Table headers={[t('When'), t('Session'), t('Branch'), t('Type'), t('Package')]}>
              {sessionAttendance.map((row, idx) => (
                <tr
                  key={row.slotId || `${row.sessionId || 'session'}-${row.checkedInAt || row.startAt || idx}`}
                  className="tbl-row"
                  style={{ borderBottom: '1px solid var(--border)' }}
                >
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)', whiteSpace: 'nowrap' }}>
                    {fmtDateTime(row.checkedInAt || row.startAt)}
                  </td>
                  <td style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>
                    {row.sessionName || t('Session')}
                  </td>
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t3)' }}>
                    {row.locationName || '—'}
                  </td>
                  <td style={{ padding: '10px 14px' }}>
                    <TypeChip>{methodLabel(t, row.method)}</TypeChip>
                  </td>
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>
                    {row.method === 'package' ? (row.packageName || '—') : '—'}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {tab === 'dropins' && (
        <Card noPad>
          <CardHeader title={t('Drop-ins history')} />
          {!dropIns.length ? (
            <EmptyState message={t('No drop-ins yet')} />
          ) : (
            <Table headers={[t('When'), t('Type'), t('Branch / Session'), t('Amount'), t('Payment')]}>
              {dropIns.map((d) => (
                <tr key={d._id} className="tbl-row" style={{ borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)', whiteSpace: 'nowrap' }}>
                    {fmtDateTime(d.createdAt)}
                  </td>
                  <td style={{ padding: '10px 14px', fontSize: 12 }}>
                    {kindLabel(t, d.kind)}
                  </td>
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>
                    {d.kind === 'session'
                      ? (d.sessionId?.name || t('Session'))
                      : (d.locationId?.name || '—')}
                    {d.slotId?.startAt ? (
                      <div style={{ color: 'var(--t4)', fontSize: 11, marginTop: 2 }}>
                        {fmtDateTime(d.slotId.startAt)}
                      </div>
                    ) : null}
                  </td>
                  <td style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600 }}>
                    {d.amount != null ? d.amount : '—'}
                  </td>
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t3)' }}>
                    {d.paymentMethod ? t(d.paymentMethod.charAt(0).toUpperCase() + d.paymentMethod.slice(1)) : '—'}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
    </div>
  );
}

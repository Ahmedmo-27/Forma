import { useState, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import usePageTitle from '../../hooks/usePageTitle';
import useDebounce from '../../hooks/useDebounce';
import useLocationEffect from '../../hooks/useLocationEffect';
import Layout from '../../components/Layout';
import { PageHeader, Card, StatCard, Table, Btn, EmptyState, SearchInput, Avatar, CAIRO_ZONE } from '../../components/ui';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { formatSystemId } from '../../lib/systemId';
import { getAllMembers } from '../../api/endpoints';
import { EXPIRY_WINDOW_DAYS, FETCH_LIMIT, MAX_PAGES, daysLeft, sortBySoonestExpiry, lastOpenSubscription } from './salesExpiring.js';

/**
 * Members whose current package ends within the next month. Sales reps see
 * their own book (the API scopes GET /members for them); a sales manager sees
 * the whole gym.
 */
export default function SalesExpiring() {
  const { t } = useI18n();
  const { fmtDate: fmtLocaleDate } = useFormat();
  const fmtDate = (d) => (d ? fmtLocaleDate(d, { timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric' }, 'en-GB') : '—');
  usePageTitle(t('Expiring Soon'));
  const { user } = useAuth();
  const navigate = useNavigate();
  const isManager = user?.role === 'Sales Manager';

  const [members, setMembers] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const fetchSeq = useRef(0);

  const fetchMembers = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);
    try {
      // The API sorts by ID, so fetch every page and sort by expiry here;
      // a single capped page could leave out members who expire tomorrow.
      const all = [];
      let serverTotal = 0;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const res = await getAllMembers({
          page,
          limit: FETCH_LIMIT,
          expiringWithinDays: EXPIRY_WINDOW_DAYS,
          search: debouncedSearch || undefined,
        });
        // A slower reply for the previous branch must not overwrite this one.
        if (seq !== fetchSeq.current) return;
        const batch = res.data.members ?? [];
        all.push(...batch);
        serverTotal = res.data.pagination?.total ?? res.data.count ?? all.length;
        if (!batch.length || all.length >= serverTotal) break;
      }
      setMembers(all);
      setTotal(Math.max(serverTotal, all.length));
    } catch {
      toast.error(t('Failed to load data.'));
    } finally {
      if (seq === fetchSeq.current) setLoading(false);
    }
  }, [debouncedSearch, t]);

  useLocationEffect(() => { fetchMembers(); }, [fetchMembers]);

  const rows = useMemo(() => sortBySoonestExpiry(members), [members]);
  const counts = useMemo(() => {
    let week = 0;
    let twoWeeks = 0;
    for (const m of rows) {
      const left = daysLeft(lastOpenSubscription(m)?.endDate);
      if (left === null) continue;
      if (left <= 7) week += 1;
      if (left <= 14) twoWeeks += 1;
    }
    return { week, twoWeeks };
  }, [rows]);
  const truncated = total > rows.length;

  const headers = [t('ID'), t('Name'), t('Phone'), t('Package'), t('Expires'), t('Days left')];
  if (isManager) headers.push(t('Sales Rep'));
  headers.push('');

  return (
    <Layout>
      <PageHeader title={t('Expiring Soon')}>
        <SearchInput value={search} onChange={setSearch} placeholder={t('Name, phone, ID…')} width={200} />
      </PageHeader>

      <div className="page-wrap" style={{ paddingTop: 20, paddingBottom: 32 }}>
        <div style={{ fontSize: 13, color: 'var(--t3)', marginBottom: 12 }}>
          {isManager
            ? t('Active members whose package ends within the next 30 days.')
            : t('Your active members whose package ends within the next 30 days.')}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 16 }}>
          <StatCard label={t('Next 30 days')} value={loading ? '—' : total} color="brand" />
          <StatCard label={t('Next 14 days')} value={loading ? '—' : counts.twoWeeks} color="warning" />
          <StatCard label={t('Next 7 days')} value={loading ? '—' : counts.week} color="danger" />
        </div>

        {truncated && !loading && (
          <div style={{ fontSize: 12, color: 'var(--amber)', marginBottom: 8 }}>
            {t('Showing {shown} of {total}. Search to narrow the list.', { shown: rows.length, total })}
          </div>
        )}

        <Card noPad>
          <Table loading={loading} skeletonRows={8} headers={headers}>
            {!rows.length && !loading
              ? <tr><td colSpan={headers.length}><EmptyState message={t('No packages expiring in the next 30 days')} /></td></tr>
              : rows.map(m => {
                  const sub = lastOpenSubscription(m);
                  const pkg = sub?.package;
                  const left = daysLeft(sub?.endDate);
                  const urgent = left !== null && left <= 7;
                  const phone = typeof m.phones === 'string' && m.phones !== 'hidden' && m.phones.trim() ? m.phones : null;
                  return (
                    <tr key={m._id} className="tbl-row" onClick={() => navigate(`/members/${m.systemId}`)}
                      style={{ cursor: 'pointer', borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--t4)', fontFamily: 'monospace' }}>
                        <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{formatSystemId(m.systemId)}</span>
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Avatar name={m.name} size="sm" photo={m.photo} />
                          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{m.name}</span>
                        </div>
                      </td>
                      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>
                        {phone ? <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{phone}</span> : <span style={{ color: 'var(--t4)' }}>—</span>}
                      </td>
                      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{pkg?.name ?? '—'}</td>
                      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t3)' }}>{fmtDate(sub?.endDate)}</td>
                      <td style={{ padding: '10px 14px', fontSize: 12, fontWeight: 700, color: urgent ? 'var(--red)' : 'var(--amber)' }}>
                        {left === null ? '—' : left === 0 ? t('Today') : t('{count} days', { count: left })}
                      </td>
                      {isManager && (
                        <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>
                          {m.assignedSales?.name ?? <span style={{ color: 'var(--t4)' }}>—</span>}
                        </td>
                      )}
                      <td style={{ padding: '10px 14px' }} onClick={e => e.stopPropagation()}>
                        <Btn variant="outline" size="xs" onClick={() => navigate(`/members/${m.systemId}`)}>{t('View')}</Btn>
                      </td>
                    </tr>
                  );
                })}
          </Table>
        </Card>
      </div>
    </Layout>
  );
}

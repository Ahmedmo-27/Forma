import { useState, useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import useLocationPage from '../../hooks/useLocationPage';
import Layout from '../../components/Layout';
import { PageHeader, Card, Table, EmptyState, Pagination, toLocalDateString, StatCardSkeleton, CAIRO_ZONE, Select } from '../../components/ui';
import DatePicker from '../../components/DatePicker';
import { getContracts, getSalesUsers } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import ContractDetailModal from '../../components/accounting/ContractDetailModal';
import ExportExcelButton from '../../components/ExportExcelButton';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { hasAccess } from '../../lib/access';
import { formatPaymentMethods, isOpenPaymentPlan } from '../../lib/paymentMethods';

const PAGE_SIZE = 10;

const CAIRO_DATE = { timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric' };
const CAIRO_DATETIME = {
  timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
};

/** Cairo-zone date helpers that follow the active language (English output matches the shared ui helpers). */
function useCairoDates() {
  const { fmtDate: formatDate, fmtDateTime: formatDateTime } = useFormat();
  return {
    fmtDate: (v) => (v ? formatDate(v, CAIRO_DATE, 'en-GB') : '—'),
    fmtDateTime: (v) => (v ? formatDateTime(v, CAIRO_DATETIME, 'en-US') : '—'),
  };
}

function thirtyDaysAgo() {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return toLocalDateString(d);
}

const NO_PKG_DATES = { startFrom: '', startTo: '', endFrom: '', endTo: '' };

function dropInName(c, t) {
  if (c.dropIn?.kind === 'session') {
    return t('Class drop-in · {name}', { name: c.dropIn.sessionName || t('Session') });
  }
  return t('Gym drop-in · Open gym');
}

export default function ContractHistory() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { fmtNumber } = useFormat();
  const { fmtDate, fmtDateTime } = useCairoDates();
  usePageTitle(t('Contract History'));
  const { currency = 'EGP' } = useTenant() || {};
  const fmt = (n) => fmtNumber(n ?? 0);
  const showManagementBack = hasAccess(user, 'management');
  const navigate = useNavigate();

  const [contracts, setContracts] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
  const [totalRevenue, setTotalRevenue] = useState(0);
  const [dropInStats, setDropInStats] = useState({ gymCount: 0, gymRevenue: 0, classCount: 0, classRevenue: 0 });
  const [typeFilter, setTypeFilter] = useState('');
  const [salesRep, setSalesRep] = useState('');
  const [salesUsers, setSalesUsers] = useState([]);
  const [pkgDates, setPkgDates] = useState(NO_PKG_DATES);
  const [page, setPage] = useLocationPage();
  // Kept from when the page opened, so the default window is still recognised after midnight.
  const [defaultRange] = useState(() => ({ from: thirtyDaysAgo(), to: toLocalDateString() }));
  const [dateFrom, setDateFrom] = useState(defaultRange.from);
  const [dateTo, setDateTo] = useState(defaultRange.to);
  const today = toLocalDateString();
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);

  // Sales reps only ever see their own contracts, so the filter is for everyone else.
  const canFilterByRep = user?.role !== 'Sales';
  useEffect(() => {
    if (!canFilterByRep) return;
    getSalesUsers()
      .then((r) => setSalesUsers(r.data.salesUsers ?? []))
      .catch(() => {});
  }, [canFilterByRep]);

  const setPkgDate = (key, value) => {
    setPage(1);
    setPkgDates((cur) => ({ ...cur, [key]: value }));
    // The default "added in the last 30 days" window would hide most matching packages.
    if (value && dateFrom === defaultRange.from && dateTo === defaultRange.to) {
      setDateFrom('');
      setDateTo('');
    }
  };

  // A slow earlier request must not overwrite the rows of the newest filters.
  const fetchSeq = useRef(0);
  const fetchContracts = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);
    try {
      const params = { page, limit: PAGE_SIZE };
      if (dateFrom) params.dateFrom = dateFrom;
      if (dateTo) params.dateTo = dateTo;
      if (typeFilter) params.type = typeFilter;
      if (salesRep) params.salesRep = salesRep;
      for (const [key, value] of Object.entries(pkgDates)) if (value) params[key] = value;
      const res = await getContracts(params);
      if (seq !== fetchSeq.current) return;
      const list = res.data.contracts ?? [];
      setContracts(list);
      setPagination(res.data.pagination ?? { page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
      setTotalRevenue(res.data.totalRevenue ?? 0);
      setDropInStats({
        gymCount: res.data.gymDropInCount ?? 0,
        gymRevenue: res.data.gymDropInRevenue ?? 0,
        classCount: res.data.classDropInCount ?? 0,
        classRevenue: res.data.classDropInRevenue ?? 0,
      });
      setSelected((cur) => (
        cur ? list.find((item) => String(item._id) === String(cur._id)) ?? null : null
      ));
    } catch {
      if (seq === fetchSeq.current) toast.error(t('Failed to load contract history.'));
    } finally {
      if (seq === fetchSeq.current) setLoading(false);
    }
  }, [page, dateFrom, dateTo, typeFilter, salesRep, pkgDates, t]);

  // Drop-ins have no subscription detail; open the person's session activity instead.
  const openRow = (c) => {
    if (c.type !== 'drop_in') {
      setSelected(c);
      return;
    }
    const personId = c.member?.systemId ?? c.member?._id;
    if (personId) navigate(`/members/${personId}?tab=sessionActivity`);
  };

  useLocationEffect(() => { fetchContracts(); }, [fetchContracts]);

  const rowStyle = { borderBottom: '1px solid var(--border)', cursor: 'pointer' };
  const headers = [
    t('Contract #'), t('Member'), t('Package'), t('Price Paid'), t('Payment method'), t('Start Date'),
    t('Signed'), t('Sales Manager'), t('Processed By'), t('Date Added'),
  ];

  return (
    <Layout>
      <PageHeader
        walkthrough="contracts-header"
        title={t('Contract History')}
        backTo={showManagementBack ? '/management' : undefined}
        backLabel={showManagementBack ? t('Management') : undefined}
      >
        <ExportExcelButton
          resource="contracts"
          params={{
            dateFrom: dateFrom || undefined,
            dateTo: dateTo || undefined,
            type: typeFilter || undefined,
            salesRep: salesRep || undefined,
            startFrom: pkgDates.startFrom || undefined,
            startTo: pkgDates.startTo || undefined,
            endFrom: pkgDates.endFrom || undefined,
            endTo: pkgDates.endTo || undefined,
          }}
        />
      </PageHeader>
      <div className="page-wrap" data-walkthrough="contracts-board" style={{ paddingTop: 20, paddingBottom: 32 }}>
        <Card style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
            <div style={{ flex: 1, minWidth: 150 }}>
              <DatePicker
                label={t('Added from')}
                value={dateFrom}
                max={dateTo || today}
                onChange={(e) => { setPage(1); setDateFrom(e.target.value); }}
                allowClear
                fieldStyle={{ marginBottom: 0 }}
              />
            </div>
            <div style={{ flex: 1, minWidth: 150 }}>
              <DatePicker
                label={t('Added to')}
                value={dateTo}
                min={dateFrom}
                max={today}
                onChange={(e) => { setPage(1); setDateTo(e.target.value); }}
                allowClear
                fieldStyle={{ marginBottom: 0 }}
              />
            </div>
            <div style={{ flex: 1, minWidth: 150 }}>
              <Select clearable
                label={t('Type')}
                value={typeFilter}
                onChange={(e) => { setPage(1); setTypeFilter(e.target.value); }}
                fieldStyle={{ marginBottom: 0 }}
              >
                <option value="">{t('All types')}</option>
                <option value="subscription">{t('Packages')}</option>
                <option value="drop_in">{t('All drop-ins')}</option>
                <option value="drop_in_gym">{t('Gym drop-ins')}</option>
                <option value="drop_in_class">{t('Class drop-ins')}</option>
              </Select>
            </div>
            {canFilterByRep && (
              <div style={{ flex: 1, minWidth: 150 }}>
                <Select clearable
                  label={t('Sales Rep')}
                  value={salesRep}
                  onChange={(e) => { setPage(1); setSalesRep(e.target.value); }}
                  fieldStyle={{ marginBottom: 0 }}
                >
                  <option value="">{t('All sales reps')}</option>
                  {salesUsers.map((u) => <option key={u._id} value={u._id}>{u.name}</option>)}
                </Select>
              </div>
            )}
            <button
              type="button"
              onClick={() => { setPage(1); setDateFrom(''); setDateTo(''); }}
              style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, border: '1px solid var(--border-md)', borderRadius: 6, background: 'var(--card)', cursor: 'pointer', color: 'var(--t3)', fontFamily: 'inherit', whiteSpace: 'nowrap' }}
            >
              {t('All Time')}
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', marginTop: 12 }}>
            <div style={{ flex: 1, minWidth: 150 }}>
              <DatePicker
                label={t('Starts from')}
                value={pkgDates.startFrom}
                max={pkgDates.startTo || undefined}
                onChange={(e) => setPkgDate('startFrom', e.target.value)}
                allowClear
                fieldStyle={{ marginBottom: 0 }}
              />
            </div>
            <div style={{ flex: 1, minWidth: 150 }}>
              <DatePicker
                label={t('Starts to')}
                value={pkgDates.startTo}
                min={pkgDates.startFrom || undefined}
                onChange={(e) => setPkgDate('startTo', e.target.value)}
                allowClear
                fieldStyle={{ marginBottom: 0 }}
              />
            </div>
            <div style={{ flex: 1, minWidth: 150 }}>
              <DatePicker
                label={t('Ends from')}
                value={pkgDates.endFrom}
                max={pkgDates.endTo || undefined}
                onChange={(e) => setPkgDate('endFrom', e.target.value)}
                allowClear
                fieldStyle={{ marginBottom: 0 }}
              />
            </div>
            <div style={{ flex: 1, minWidth: 150 }}>
              <DatePicker
                label={t('Ends to')}
                value={pkgDates.endTo}
                min={pkgDates.endFrom || undefined}
                onChange={(e) => setPkgDate('endTo', e.target.value)}
                allowClear
                fieldStyle={{ marginBottom: 0 }}
              />
            </div>
          </div>
        </Card>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 16 }}>
          {loading ? (
            <>
              <StatCardSkeleton />
              <StatCardSkeleton />
              <StatCardSkeleton />
              <StatCardSkeleton />
            </>
          ) : (
            [
              { label: t('Contracts'), value: pagination.total, color: 'var(--blue)', accent: 'var(--blue)' },
              { label: t('Total Revenue'), value: `${fmt(totalRevenue)} ${currency}`, color: 'var(--green)', accent: 'var(--green)' },
              {
                label: t('Gym drop-ins'),
                value: `${fmt(dropInStats.gymCount)} · ${fmt(dropInStats.gymRevenue)} ${currency}`,
                color: 'var(--t1)',
                accent: 'var(--amber)',
              },
              {
                label: t('Class drop-ins'),
                value: `${fmt(dropInStats.classCount)} · ${fmt(dropInStats.classRevenue)} ${currency}`,
                color: 'var(--t1)',
                accent: 'var(--sky)',
              },
            ].map((s) => (
              <div key={s.label} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderInlineStart: `3px solid ${s.accent}`, borderRadius: 8, padding: '12px 14px' }}>
                <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--t4)', marginBottom: 4 }}>{s.label}</div>
                <div style={{ fontSize: 22, fontWeight: 800, color: s.color }}>{s.value}</div>
              </div>
            ))
          )}
        </div>

        <Card noPad>
          <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{t('Contracts ({count})', { count: pagination.total })}</span>
          </div>
          {!contracts.length && !loading
            ? <EmptyState message={t('No contracts in this period')} sub={t('Try adjusting the date range or approve a package request')} />
            : <>
              <Table loading={loading} skeletonRows={5} headers={headers}>
                {contracts.map((c) => (
                  <tr
                    key={c._id}
                    className="tbl-row"
                    style={rowStyle}
                    onClick={() => openRow(c)}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg)'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--t4)', fontFamily: 'monospace' }}>
                      {c.type === 'drop_in' ? (
                        <span style={{
                          fontFamily: 'inherit', fontSize: 10, fontWeight: 700,
                          color: c.dropIn?.kind === 'session' ? 'var(--sky)' : 'var(--amber)',
                          border: `1px solid ${c.dropIn?.kind === 'session' ? 'var(--sky)' : 'var(--amber)'}`,
                          borderRadius: 4, padding: '1px 6px', whiteSpace: 'nowrap',
                        }}>
                          {c.dropIn?.kind === 'session' ? t('Class drop-in') : t('Gym drop-in')}
                        </span>
                      ) : (c.subscriptionId ?? '—')}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{c.member?.name ?? '—'}</td>
                    <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>
                      {c.type === 'drop_in' ? dropInName(c, t) : (c.package?.name ?? '—')}
                      {c.type === 'drop_in' && c.dropIn?.locationName && (
                        <div style={{ fontSize: 10, color: 'var(--t4)', marginTop: 2 }}>{c.dropIn.locationName}</div>
                      )}
                      {c.hasException && (
                        <div style={{ fontSize: 10, color: 'var(--amber)', fontWeight: 600, marginTop: 2 }}>{t('Exception')}</div>
                      )}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 12, fontWeight: 700, color: 'var(--green)' }}>
                      <bdi>EGP {c.netPaid ?? c.pricePaid}</bdi>
                      {c.reviewStatus === 'under_review' && !c.refunded && !c.cancelled && (
                        <div style={{ fontSize: 10, color: 'var(--amber)', fontWeight: 600, marginTop: 2 }}>{t('Under review')}</div>
                      )}
                      {c.reviewStatus === 'denied' && (
                        <div style={{ fontSize: 10, color: 'var(--red)', fontWeight: 600, marginTop: 2 }} title={c.reviewReason || undefined}>{t('Review denied')}</div>
                      )}
                      {c.refunded && (
                        <div style={{ fontSize: 10, color: 'var(--red)', fontWeight: 600, marginTop: 2 }}>{t('Refunded')}</div>
                      )}
                      {c.cancelled && !c.refunded && (
                        <div style={{ fontSize: 10, color: 'var(--red)', fontWeight: 600, marginTop: 2 }} title={c.cancelReason || undefined}>{t('Cancelled · no refund')}</div>
                      )}
                      {isOpenPaymentPlan(c.paymentPlan) && !c.refunded && !c.cancelled && (
                        <div style={{ fontSize: 10, color: 'var(--amber)', fontWeight: 600, marginTop: 2 }}>
                          {t('Balance due')}: EGP {c.paymentPlan.balanceDue ?? 0}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>
                      {formatPaymentMethods(c.paymentPlan || { method: c.paymentMethod }, t)}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{fmtDate(c.startDate)}</td>
                    <td style={{ padding: '10px 14px', fontSize: 12 }} title={c.signed ? t('Signed by {name}', { name: c.signerName }) : undefined}>
                      {c.type === 'drop_in'
                        ? <span style={{ color: 'var(--t4)' }}>—</span>
                        : c.signed
                        ? <span style={{ color: 'var(--green)', fontWeight: 600 }}>{fmtDate(c.signedAt)}</span>
                        : <span style={{ color: 'var(--t4)' }}>{t('Not signed')}</span>}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{c.salesManager?.name ?? '—'}</td>
                    <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{c.approvedBy?.name ?? '—'}</td>
                    <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--t4)' }}>{fmtDateTime(c.createdAt)}</td>
                  </tr>
                ))}
              </Table>
              <Pagination
                page={pagination.page}
                totalPages={pagination.totalPages}
                total={pagination.total}
                pageSize={pagination.limit ?? PAGE_SIZE}
                onPageChange={setPage}
              />
            </>
          }
        </Card>
      </div>

      <ContractDetailModal
        contract={selected}
        open={!!selected}
        onClose={() => setSelected(null)}
        onSaved={fetchContracts}
      />
    </Layout>
  );
}

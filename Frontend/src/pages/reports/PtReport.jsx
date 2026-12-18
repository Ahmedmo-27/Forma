import { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format, startOfDay, startOfMonth } from 'date-fns';
import { ArrowLeft } from 'lucide-react';
import { Btn, Card, EmptyState, SearchInput, StatCard, Table, Tabs } from '../../components/ui';
import DateRangePicker from '../../components/DateRangePicker';
import ExportExcelButton from '../../components/ExportExcelButton';
import PtClientsTable from '../../components/coach/PtClientsTable';
import { getPtReport } from '../../api/endpoints';
import ReportFrame from './ReportFrame';
import useAnalyticsReport from './useAnalyticsReport';
import { formatEgp, SHORT_DATE } from './analyticsFormat';
import { useI18n } from '../../i18n/useI18n';
import { useAuth } from '../../context/AuthContext';
import ResponseTargetControl from '../../components/coaching/ResponseTargetControl';
import { useFormat } from '../../i18n/useFormat';

const DATE_KEY = 'yyyy-MM-dd';
const cell = { padding: '10px 14px', fontSize: 13, color: 'var(--t2)' };
const strong = { ...cell, fontWeight: 700, color: 'var(--t1)' };
const rowStyle = { cursor: 'pointer', borderBottom: '1px solid var(--border)' };

/** "3/4 · 75%", or a dash when nothing was due. */
const rate = (done, of) => (of ? `${done}/${of} · ${Math.round((done / of) * 100)}%` : '—');

function CoachesTable({ coaches, onOpen, target }) {
  const { t, lang } = useI18n();
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const rows = coaches.filter((c) => (c.name || t('No coach')).toLowerCase().includes(query));
  return (
    <Card noPad>
      <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
        <SearchInput value={search} onChange={setSearch} placeholder={t('Search coach name')} width={240} />
      </div>
      {!rows.length ? <EmptyState message={t('No coaches match')} /> : (
        <Table headers={[t('Coach'), t('Sessions delivered'), t('Packages sold'), t('Revenue'), t('Active clients'), t('Sessions left'), t('Low balance'), t('Expiring in 7 days'), t('Notes written'), t('Average response'), ...(target ? [t('Answered within {hours} h', { hours: target }), t('Waiting past target')] : []), t('Plan follow-through'), t('Renewed'), t('Asked about PT → bought'), t('Free PT sessions → bought')]}>
          {rows.map((c) => (
            <tr key={c.id} className="tbl-row" style={rowStyle} onClick={() => onOpen(c.id)}>
              <td style={cell}>
                <button type="button" style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', fontWeight: 700, color: 'var(--blue)', cursor: 'pointer' }}>
                  {c.name || t('No coach')}
                </button>
              </td>
              <td style={strong}>{c.sessions}</td>
              <td style={cell}>{c.packages}</td>
              <td style={strong}>{formatEgp(c.revenue, lang)}</td>
              <td style={cell}>{c.activeClients}</td>
              <td style={cell}>{c.sessionsLeft}</td>
              <td style={c.low ? { ...strong, color: 'var(--amber)' } : cell}>{c.low}</td>
              <td style={c.ending ? { ...strong, color: 'var(--amber)' } : cell}>{c.ending}</td>
              <td style={cell}>{c.replies ?? 0}</td>
              <td style={cell}>{c.avgReplyHours == null ? '—' : t('{hours} h', { hours: c.avgReplyHours })}</td>
              {target ? <td style={c.onTargetPct != null && c.onTargetPct < 80 ? { ...strong, color: 'var(--amber)' } : cell}>{c.onTargetPct == null ? '—' : `${c.onTargetPct}%`}</td> : null}
              {target ? <td style={c.waitingPastTarget ? { ...strong, color: 'var(--amber)' } : cell}>{c.waitingPastTarget ?? 0}</td> : null}
              <td style={cell}>{c.planPct == null ? '—' : `${c.planPct}%`}</td>
              <td style={cell}>{rate(c.renewed, c.renewDue)}</td>
              <td style={cell}>{rate(c.interestConverted, c.interested)}</td>
              <td style={cell}>{rate(c.introConverted, c.introMembers)}</td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

/** One coach's sessions or sold packages in the period; `columns`: [{ label, value(row) }] after date and member. */
function ActivityTable({ rows, columns, empty }) {
  const { t } = useI18n();
  const { fmtDateTime } = useFormat();
  const navigate = useNavigate();
  if (!rows.length) return <EmptyState message={empty} />;
  return (
    <Card noPad>
      <Table headers={[t('Date'), t('ID'), t('Name'), ...columns.map((c) => c.label)]}>
        {rows.map((row, i) => (
          <tr key={`${row._id}-${row.at}-${i}`} className="tbl-row" style={rowStyle} onClick={() => navigate(`/members/${row.systemId}`)}>
            <td style={{ ...cell, whiteSpace: 'nowrap' }}>{fmtDateTime(row.at, { ...SHORT_DATE, hour: '2-digit', minute: '2-digit' })}</td>
            <td style={{ ...cell, fontSize: 11, color: 'var(--t4)', fontFamily: 'monospace' }}>{row.memberId ?? '—'}</td>
            <td style={strong}>{row.name}</td>
            {columns.map((c) => <td key={c.label} style={cell}>{c.value(row)}</td>)}
          </tr>
        ))}
      </Table>
    </Card>
  );
}

export default function PtReport() {
  const { t, lang } = useI18n();
  const { fmtDate } = useFormat();
  const [searchParams, setSearchParams] = useSearchParams();
  const coachId = searchParams.get('coach') || '';
  const [range, setRange] = useState(() => ({ from: startOfMonth(new Date()), to: startOfDay(new Date()) }));
  const [tab, setTab] = useState('coaches');
  const [filter, setFilter] = useState('all');

  const from = format(range.from, DATE_KEY);
  const to = format(range.to || range.from, DATE_KEY);
  // `version` reloads the report after the response target changes (the server clears its cached copy).
  const [version, setVersion] = useState(0);
  const load = useCallback(() => getPtReport({ from, to, ...(coachId ? { coachId } : {}) }), [from, to, coachId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, loading, error } = useAnalyticsReport(load);
  const { user } = useAuth();
  const canSetTarget = user?.role === 'Owner' || user?.role === 'General Manager';
  const target = data?.responseTargetHours ?? null;

  const coach = coachId ? data?.coaches.find((c) => c.id === coachId) : null;
  const numbers = coachId ? coach : data?.totals;
  const clients = coachId ? (data?.clients ?? []).filter((m) => m.coachId === coachId) : data?.clients ?? [];
  const tabs = coachId
    ? [
      { id: 'clients', label: t('PT Clients ({count})', { count: clients.length }) },
      { id: 'sessions', label: t('Sessions delivered') },
      { id: 'packages', label: t('Packages sold') },
    ]
    : [
      { id: 'coaches', label: t('Coaches') },
      { id: 'clients', label: t('PT Clients ({count})', { count: clients.length }) },
    ];
  // Back/forward can leave a tab the other view does not have.
  const active = tabs.some((item) => item.id === tab) ? tab : tabs[0].id;

  const openCoach = (id) => { setSearchParams(id ? { coach: id } : {}); setTab(id ? 'clients' : 'coaches'); setFilter('all'); };
  const openClients = (key) => { setFilter(key); setTab('clients'); };

  return (
    <ReportFrame
      title={t('PT Report')}
      definition={t('Sessions delivered and packages sold are for the dates you pick. Clients and sessions left are as of now. A session counts for the coach who gave it; a package counts for the member’s current coach. Low balance means 2 sessions or fewer left. Renewed means another PT package was bought before or up to 30 days after one ended. Asked about PT counts “I’m interested in PT” requests in the period, and bought means a paid PT package came after. Free PT sessions counts memberships with free PT that started in the period, credited to the coach who gave the first PT session.')}
      windowLabel={`${from} – ${to}`}
      loading={loading}
      error={error}
      toolbar={(
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <DateRangePicker value={range} onChange={setRange} loading={loading} />
          <ExportExcelButton resource={`pt-${active}`} params={{ from, to, ...(coachId ? { coachId } : {}) }} disabled={loading} />
          {canSetTarget && data && <ResponseTargetControl value={target} onSaved={() => setVersion((v) => v + 1)} />}
        </div>
      )}
    >
      {coachId && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <Btn variant="outline" size="sm" onClick={() => openCoach('')}>
            <ArrowLeft size={14} className="rtl-flip" aria-hidden /> {t('All coaches')}
          </Btn>
          <h2 style={{ fontSize: 17, fontWeight: 800, color: 'var(--t1)', margin: 0 }}>{coach?.name || t('No coach')}</h2>
        </div>
      )}
      {numbers && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 20 }}>
          <StatCard label={t('Sessions delivered')} value={numbers.sessions} color="brand" />
          <StatCard label={t('Packages sold')} value={numbers.packages} sub={formatEgp(numbers.revenue, lang)} color="success" />
          <StatCard label={t('Active clients')} value={numbers.activeClients} color="info" onClick={() => openClients('active')} />
          <StatCard label={t('Sessions left')} value={numbers.sessionsLeft} />
          <StatCard label={t('Low balance')} value={numbers.low} color="warning" onClick={() => openClients('low')} />
          <StatCard label={t('Expiring in 7 days')} value={numbers.ending} color="danger" onClick={() => openClients('ending')} />
          <StatCard label={t('Renewal rate')} value={rate(numbers.renewed, numbers.renewDue)} sub={t('PT packages that ended')} />
          <StatCard label={t('Asked about PT → bought')} value={rate(numbers.interestConverted, numbers.interested)} sub={t('From “I’m interested in PT”')} />
          <StatCard label={t('Free PT sessions → bought')} value={rate(numbers.introConverted, numbers.introMembers)} sub={t('Memberships with free PT')} />
        </div>
      )}
      <Tabs tabs={tabs} active={active} onChange={setTab} />
      {data && active === 'coaches' && <CoachesTable coaches={data.coaches} onOpen={openCoach} target={target} />}
      {data && active === 'clients' && <PtClientsTable key={`${coachId}-${filter}`} clients={clients} showCoach={!coachId} initialFilter={filter} />}
      {data && active === 'sessions' && (
        <ActivityTable rows={data.sessions} empty={t('No PT sessions in this window')} columns={[{ label: t('Sessions'), value: (row) => row.count }]} />
      )}
      {data && active === 'packages' && (
        <ActivityTable
          rows={data.packages}
          empty={t('No PT packages sold in this window')}
          columns={[
            { label: t('Sessions'), value: (row) => row.sessions },
            { label: t('Amount'), value: (row) => formatEgp(row.amount, lang) },
            { label: t('Expires'), value: (row) => (row.endDate ? fmtDate(row.endDate, SHORT_DATE) : '—') },
          ]}
        />
      )}
    </ReportFrame>
  );
}

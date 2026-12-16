import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Badge, CAIRO_ZONE, EmptyState, FilterTabs, Pagination, SearchInput, Table } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { tr } from '../../i18n/translate';

const cell = { padding: '10px 14px', fontSize: 13, color: 'var(--t2)' };

const FILTERS = [
  { key: 'all', label: tr('All'), match: () => true },
  { key: 'active', label: tr('Active'), match: (pt) => pt.status === 'active' },
  { key: 'completed', label: tr('Completed'), match: (pt) => pt.status === 'completed' },
  { key: 'expired', label: tr('Expired'), match: (pt) => pt.status === 'expired' },
  { key: 'low', label: tr('Low balance'), match: (pt) => pt.low },
  { key: 'ending', label: tr('Expiring in 7 days'), match: (pt) => pt.ending },
];

/** PT clients, latest PT session first. `clients`: members with `pt`; `showCoach` adds the trainer column (needs coachName). */
export default function PtClientsTable({ clients, showCoach = false, initialFilter = 'all' }) {
  const { t } = useI18n();
  const { fmtDate, fmtDateTime } = useFormat();
  const navigate = useNavigate();
  const [filter, setFilter] = useState(initialFilter);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const options = FILTERS.map((f) => ({ value: f.key, label: `${t(f.label)} (${clients.filter((m) => f.match(m.pt)).length})` }));
  const typeLabels = { paid: t('Paid'), free: t('Free') };
  const { match } = FILTERS.find((f) => f.key === filter);
  const query = search.trim().toLowerCase();
  const rows = clients
    .filter((m) => match(m.pt) && (!query || [m.name, m.phones, m.memberId].some((value) => String(value ?? '').toLowerCase().includes(query))))
    .sort((a, b) => new Date(b.pt.lastSessionAt || 0) - new Date(a.pt.lastSessionAt || 0));
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, totalPages);

  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
        <FilterTabs options={options} active={filter} onChange={(value) => { setFilter(value); setPage(1); }} />
        <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder={t('Search by name, phone or ID')} width={240} />
      </div>
      {!rows.length ? (
        <EmptyState message={t('No PT clients match')} />
      ) : (
        <Table headers={[t('Last PT session'), ...(showCoach ? [t('Trainer')] : []), t('ID'), t('Name'), t('Phone'), t('Type'), t('Used'), t('Sessions left'), t('Expires'), t('Status')]}>
          {rows.slice((current - 1) * pageSize, current * pageSize).map((m) => {
            const total = m.PT_sessions || 0;
            const used = m.used_PT_sessions || 0;
            return (
              <tr key={m._id} onClick={() => navigate(`/members/${m.systemId}`)}
                style={{ cursor: 'pointer', borderBottom: '1px solid var(--border)' }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >
                <td style={{ ...cell, whiteSpace: 'nowrap' }}>
                  {m.pt.lastSessionAt
                    ? fmtDateTime(m.pt.lastSessionAt, { timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                    : '—'}
                </td>
                {showCoach && <td style={cell}>{m.coachName || t('No coach')}</td>}
                <td style={{ ...cell, fontSize: 11, color: 'var(--t4)', fontFamily: 'monospace' }}>{m.memberId ?? '—'}</td>
                <td style={cell}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Avatar name={m.name} size="sm" />
                    <span style={{ fontWeight: 600, color: 'var(--t1)' }}>{m.name}</span>
                  </div>
                </td>
                <td style={cell}><span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{m.phones && m.phones !== 'hidden' ? m.phones : '—'}</span></td>
                <td style={cell}>{typeLabels[m.pt.type] || '—'}</td>
                <td style={{ ...cell, whiteSpace: 'nowrap' }}><span dir="ltr">{used} / {total}</span></td>
                <td style={{ ...cell, fontWeight: 700, color: m.pt.low ? 'var(--amber)' : 'var(--blue)' }}>{Math.max(0, total - used)}</td>
                <td style={{ ...cell, whiteSpace: 'nowrap', ...(m.pt.ending ? { fontWeight: 700, color: 'var(--amber)' } : {}) }}>
                  {m.pt.endDate ? fmtDate(m.pt.endDate, { timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                </td>
                <td style={cell}><Badge status={m.pt.status} /></td>
              </tr>
            );
          })}
        </Table>
      )}
      <Pagination
        page={current}
        totalPages={totalPages}
        total={rows.length}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
      />
    </div>
  );
}

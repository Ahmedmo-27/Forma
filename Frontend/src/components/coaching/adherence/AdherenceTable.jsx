import { ArrowDown, ArrowUp } from 'lucide-react';
import { useI18n } from '../../../i18n/useI18n';
import { pctText, pctTone, signedKg } from '../../../lib/adherence';
import FlagPill from './FlagPill';
import { activityText } from './activityText';

const th = {
  padding: '10px 14px', textAlign: 'start', fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
  letterSpacing: '0.6px', color: 'var(--t4)', whiteSpace: 'nowrap', borderBottom: '1px solid var(--border)',
};
const td = { padding: '10px 14px', borderBottom: '1px solid var(--border)', verticalAlign: 'middle' };

function SortHeader({ label, sortKey, sort, onSort }) {
  const active = sort.key === sortKey;
  const Icon = sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th style={th} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        style={{
          background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: active ? 'var(--t1)' : 'inherit',
          textTransform: 'inherit', letterSpacing: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4,
        }}
      >
        {label}
        {active && <Icon size={12} />}
      </button>
    </th>
  );
}

function Pct({ value }) {
  return <span style={{ fontWeight: 700, color: pctTone(value) }}>{pctText(value)}</span>;
}

/** The summary table: one row per PT client, sortable, a click opens the member's detail. */
export default function AdherenceTable({ rows, sort, onSort, onOpen, showCoach, today }) {
  const { t } = useI18n();
  return (
    <div className="table-responsive-container" style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 820 }}>
        <thead>
          <tr style={{ background: 'var(--bg)' }}>
            <SortHeader label={t('Client')} sortKey="name" sort={sort} onSort={onSort} />
            {showCoach && <SortHeader label={t('Coach')} sortKey="coach" sort={sort} onSort={onSort} />}
            <SortHeader label={t('Workout days')} sortKey="workout" sort={sort} onSort={onSort} />
            <SortHeader label={t('Sets done')} sortKey="sets" sort={sort} onSort={onSort} />
            <SortHeader label={t('Meals ticked')} sortKey="nutrition" sort={sort} onSort={onSort} />
            <SortHeader label={t('Streak')} sortKey="streak" sort={sort} onSort={onSort} />
            <SortHeader label={t('Last logged')} sortKey="lastActivity" sort={sort} onSort={onSort} />
            <SortHeader label={t('Weight change')} sortKey="weight" sort={sort} onSort={onSort} />
            <SortHeader label={t('Flags')} sortKey="flags" sort={sort} onSort={onSort} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const delta = signedKg(r.weight?.deltaKg);
            const streak = Math.max(r.streaks?.workout?.current ?? 0, r.streaks?.nutrition?.current ?? 0);
            return (
              <tr
                key={r.memberId}
                onClick={() => onOpen(r)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(r); } }}
                tabIndex={0}
                style={{ cursor: 'pointer' }}
                className="table-row-hover"
              >
                <td style={td}>
                  <div style={{ fontWeight: 700, color: 'var(--t1)' }}>{r.name}</div>
                  {r.memberCode != null && <div style={{ fontSize: 11, color: 'var(--t4)' }}>#{r.memberCode}</div>}
                </td>
                {showCoach && <td style={{ ...td, color: 'var(--t2)' }}>{r.coach?.name || '—'}</td>}
                <td style={td}>
                  <Pct value={r.workout?.adherencePct} />
                  {r.workout?.scheduledDays > 0 && (
                    <div style={{ fontSize: 11, color: 'var(--t4)' }}>
                      {t('{done} of {total} days', { done: r.workout.completedDays, total: r.workout.scheduledDays })}
                    </div>
                  )}
                </td>
                <td style={td}><Pct value={r.workout?.setsPct} /></td>
                <td style={td}><Pct value={r.nutrition?.adherencePct} /></td>
                <td style={{ ...td, color: 'var(--t2)' }}>{streak > 0 ? t('{count} days', { count: streak }) : '—'}</td>
                <td style={{ ...td, color: 'var(--t2)', whiteSpace: 'nowrap' }}>{activityText(r.lastActivity, today, t)}</td>
                <td style={{ ...td, whiteSpace: 'nowrap', color: r.flags?.includes('weight_against_goal') ? 'var(--red)' : 'var(--t2)' }}>
                  {delta == null ? '—' : t('{value} kg', { value: delta })}
                </td>
                <td style={td}>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {(r.flags || []).length ? r.flags.map((f) => <FlagPill key={f} flag={f} />) : <span style={{ color: 'var(--t4)' }}>—</span>}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Activity } from 'lucide-react';
import Layout from '../../components/Layout';
import usePageTitle from '../../hooks/usePageTitle';
import { PageHeader, Card, FilterTabs, Select, SearchInput, StatCard, EmptyState, Alert, Btn, Spinner } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/useI18n';
import { getAdherenceSummary } from '../../api/coachingOversight';
import { PERIODS, sortRows, filterRows, summarize, pctText } from '../../lib/adherence';
import AdherenceTable from '../../components/coaching/adherence/AdherenceTable';
import AdherenceDetail from '../../components/coaching/adherence/AdherenceDetail';

const MANAGER_ROLES = new Set(['Head Coach', 'Owner', 'General Manager']);
const TEXT_SORTS = new Set(['name', 'coach']);

/** Adherence dashboard: how each PT client follows their plans (docs/COACHING_PLANS_PLAN.md §C7). */
export default function CoachAdherence() {
  const { t } = useI18n();
  const { user } = useAuth();
  usePageTitle(t('Adherence'));
  const isManager = MANAGER_ROLES.has(user?.role);

  const [days, setDays] = useState(14);
  const [coachId, setCoachId] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ key: 'flags', dir: 'desc' });
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    getAdherenceSummary({ days, coachId: isManager ? coachId : undefined })
      .then((res) => { if (alive) setState({ loading: false, data: res.data, error: null }); })
      .catch((err) => { if (alive) setState({ loading: false, data: null, error: err?.response?.data?.message || t('Could not load adherence') }); });
    return () => { alive = false; };
  }, [days, coachId, isManager, attempt, t]);

  const rows = useMemo(() => sortRows(filterRows(state.data?.rows || [], search), sort.key, sort.dir), [state.data, search, sort]);
  const totals = useMemo(() => summarize(state.data?.rows || []), [state.data]);

  const onSort = (key) => setSort((s) => (s.key === key
    ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: TEXT_SORTS.has(key) ? 'asc' : 'desc' }));

  const periodOptions = PERIODS.map((n) => ({ value: n, label: t('Last {count} days', { count: n }) }));
  const coachOptions = [{ value: '', label: t('All coaches') }, ...(state.data?.coaches || []).map((c) => ({ value: c.id, label: c.name }))];

  return (
    <Layout>
      <PageHeader title={t('Adherence')} />
      <p style={{ fontSize: 13, color: 'var(--t3)', margin: '-8px 0 16px' }}>
        {t('How well each PT client follows their workout and nutrition plans')}
      </p>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
        <FilterTabs options={periodOptions} active={days} onChange={setDays} />
        {isManager && (
          <div style={{ minWidth: 200 }}>
            <Select clearable value={coachId} onChange={(e) => setCoachId(e.target.value)} options={coachOptions} aria-label={t('Coach')} />
          </div>
        )}
        <div style={{ marginInlineStart: 'auto' }}>
          <SearchInput value={search} onChange={setSearch} placeholder={t('Search clients')} />
        </div>
      </div>

      {state.data && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 16 }}>
          <StatCard label={t('PT clients')} value={totals.clients} />
          <StatCard label={t('Need attention')} value={totals.flagged} color={totals.flagged ? 'warning' : 'default'} />
          <StatCard label={t('Average workout days')} value={pctText(totals.workout)} color="brand" />
          <StatCard label={t('Average meals ticked')} value={pctText(totals.nutrition)} color="success" />
        </div>
      )}

      {state.error && (
        <div style={{ marginBottom: 16 }}>
          <Alert type="error">{state.error}</Alert>
          <Btn variant="outline" onClick={() => setAttempt((n) => n + 1)}>{t('Retry')}</Btn>
        </div>
      )}

      <Card noPad>
        {state.loading && !state.data && <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner /></div>}
        {state.data && rows.length === 0 && (
          <EmptyState
            icon={Activity}
            message={search ? t('No clients match your search') : t('No PT clients to show yet')}
            sub={search ? null : t('Clients appear here once they have a published plan or an active PT period.')}
          />
        )}
        {state.data && rows.length > 0 && (
          <AdherenceTable rows={rows} sort={sort} onSort={onSort} onOpen={setOpen} showCoach={isManager} today={state.data.to} />
        )}
      </Card>

      {open && <AdherenceDetail row={open} days={days} onClose={() => setOpen(null)} />}
    </Layout>
  );
}

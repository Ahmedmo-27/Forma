import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, Dumbbell, Salad, AlertTriangle } from 'lucide-react';
import Layout from '../../components/Layout';
import usePageTitle from '../../hooks/usePageTitle';
import { Alert, Avatar, Card, CardListSkeleton, EmptyState, FilterTabs, PageHeader, Pagination, SearchInput, Select, StatCard } from '../../components/ui';
import { PlanStatusBadge } from '../../components/coaching/PlanLifecycleControls';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { getCoachingClients } from '../../api/coachingProgress';
import { CLIENT_FLAGS } from '../../lib/progress';
import { getReviewQueue } from '../../api/coachingOversight';
import ReviewQueue from '../../components/coaching/ReviewQueue';

/** My PT clients: plan status per client, PT-expired prompts. OWNED BY C4 (docs/COACHING_PLANS_PLAN.md). */

const TONES = { red: 'var(--red)', amber: 'var(--amber, #b45309)', blue: 'var(--blue, #2563eb)' };

function Flag({ flag }) {
  const { t } = useI18n();
  const meta = CLIENT_FLAGS.find((f) => f.key === flag);
  if (!meta) return null;
  const color = TONES[meta.tone];
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 10, color,
      border: `1px solid color-mix(in srgb, ${color} 40%, transparent)`, background: `color-mix(in srgb, ${color} 8%, transparent)`,
    }}>
      {meta.tone === 'red' && <AlertTriangle size={11} />}
      {t(meta.label)}
    </span>
  );
}

function PlanCell({ kind, plan }) {
  const { t } = useI18n();
  const Icon = kind === 'workout' ? Dumbbell : Salad;
  const label = kind === 'workout' ? t('Workout') : t('Nutrition');
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12.5 }}>
      <Icon size={13} color="var(--t3)" />
      <span style={{ color: 'var(--t3)' }}>{label}:</span>
      {plan ? (
        <Link to={`/coach/plans/${kind}/${plan.id}`} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', color: 'var(--t1)', textDecoration: 'none' }}>
          <span style={{ fontWeight: 600 }}>{plan.title}</span>
          <PlanStatusBadge plan={plan} />
        </Link>
      ) : (
        <span style={{ color: 'var(--t4)' }}>{t('None')}</span>
      )}
    </div>
  );
}

function ClientCard({ client, lastWorkout, waiting = 0 }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const pt = client.pt;
  let ptText = t('No PT period');
  if (pt?.active) {
    ptText = pt.daysLeft === 0
      ? t('PT ends today')
      : t('PT ends {date} ({days} days left)', { date: fmtDate(pt.endDate, { day: 'numeric', month: 'short' }), days: pt.daysLeft });
  } else if (pt) {
    ptText = t('PT ended {date}', { date: fmtDate(pt.endDate, { day: 'numeric', month: 'short', year: 'numeric' }) });
  }

  return (
    <Card style={{ padding: 14 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Avatar name={client.name} photo={client.photo} />
        <div style={{ flex: 1, minWidth: 220, display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Link to={`/members/${client.id}?tab=plans`} style={{ fontWeight: 700, fontSize: 14, color: 'var(--t1)', textDecoration: 'none' }}>
              {client.name}
            </Link>
            {client.memberId != null && <span style={{ fontSize: 12, color: 'var(--t3)' }}>#{client.memberId}</span>}
            {client.flags.map((flag) => <Flag key={flag} flag={flag} />)}
          </div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5, color: pt?.active ? 'var(--t2)' : 'var(--red)' }}>
            <span>{ptText}</span>
            {pt?.active && pt.sessionsLeft != null && (
              <span style={{ color: 'var(--t2)' }}>{t('{count} sessions left', { count: pt.sessionsLeft })}</span>
            )}
            {client.coachName && <span style={{ color: 'var(--t3)' }}>{t('Coach: {name}', { name: client.coachName })}</span>}
            <span style={{ color: 'var(--t3)' }}>
              {client.lastMeasuredAt
                ? t('Last InBody: {date}', { date: fmtDate(client.lastMeasuredAt, { day: 'numeric', month: 'short', year: 'numeric' }) })
                : t('No InBody yet')}
            </span>
            {pt?.active && (
              <span style={{ color: 'var(--t3)' }}>
                {lastWorkout
                  ? t('Last workout: {date}', { date: fmtDate(`${lastWorkout}T12:00:00`, { day: 'numeric', month: 'short' }) })
                  : t('No workout in 14 days')}
              </span>
            )}
            {waiting > 0 && (
              <span style={{ color: 'var(--blue)', fontWeight: 700 }}>{t('{count} waiting for your note', { count: waiting })}</span>
            )}
          </div>
          <PlanCell kind="workout" plan={client.workout} />
          <PlanCell kind="nutrition" plan={client.nutrition} />
          {client.flags.includes('pt_expired_visible') && (
            <div style={{ fontSize: 12.5, color: 'var(--red)' }}>
              {t("The PT period ended but plans are still visible to the member. Hide them or renew the PT; tonight's check hides them unless you showed them on purpose.")}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 10, fontSize: 12.5 }}>
          <Link to={`/members/${client.id}?tab=plans`}>{t('Plans')}</Link>
          <Link to={`/members/${client.id}?tab=progress`}>{t('Progress')}</Link>
        </div>
      </div>
    </Card>
  );
}

export default function CoachClients() {
  const { t } = useI18n();
  usePageTitle(t('PT Clients'));
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [flag, setFlag] = useState('');
  const [coachId, setCoachId] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [queue, setQueue] = useState(null);

  useEffect(() => {
    let alive = true;
    // Optional extra: the list still works if this fails.
    getReviewQueue().then((res) => { if (alive) setQueue(res.data); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const waitingByMember = (queue?.items || []).reduce((acc, item) => ({ ...acc, [item.memberId]: (acc[item.memberId] || 0) + 1 }), {});

  useEffect(() => {
    const handle = setTimeout(() => { setSearch(q.trim()); setPage(1); }, 300);
    return () => clearTimeout(handle);
  }, [q]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = { status, page, limit };
    if (search) params.q = search;
    if (flag) params.flag = flag;
    if (coachId) params.coachId = coachId;
    getCoachingClients(params)
      .then((res) => { if (alive) { setData(res.data); setError(null); } })
      .catch((err) => { if (alive) setError(err?.response?.data?.message || t('Failed to load PT clients')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [search, status, flag, coachId, page, limit, t]);

  const statusOptions = [
    { value: 'active', label: t('Active PT') },
    { value: 'ending', label: t('Ending soon') },
    { value: 'expired', label: t('PT ended') },
    ...(data?.scope === 'all' ? [{ value: 'all', label: t('All') }] : []),
  ];
  const counts = data?.counts || {};
  const pick = (setter) => (value) => { setter(value); setPage(1); };
  // A stat card filters by its flag. "PT ended, plans still visible" never matches the active list, so that card
  // opens the "PT ended" view; every other card (and "Active PT clients") opens the active list.
  const showFlag = (key) => {
    pick(setFlag)(key);
    // i18n-ignore: a filter value, not a message (the audit reads setStatus as a message setter)
    setStatus(key === 'pt_expired_visible' ? 'expired' : 'active');
  };

  return (
    <Layout>
      <PageHeader title={t('PT Clients')}>
        <Link to="/coach/adherence" style={{ fontSize: 13, fontWeight: 600, color: 'var(--blue)' }}>{t('Adherence')}</Link>
      </PageHeader>
      <div style={{ display: 'grid', gap: 14 }}>
        <ReviewQueue queue={queue} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 10 }}>
          <StatCard label={t('Active PT clients')} value={counts.total ?? '—'} onClick={() => showFlag('')} />
          {CLIENT_FLAGS.map((f) => (
            <StatCard
              key={f.key}
              label={t(f.label)}
              value={counts[f.key] ?? 0}
              color={f.tone === 'red' ? 'danger' : f.tone === 'amber' ? 'warning' : 'info'}
              onClick={() => showFlag(flag === f.key ? '' : f.key)}
            />
          ))}
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <SearchInput value={q} onChange={setQ} placeholder={t('Search by name, phone or ID')} width={260} />
          <FilterTabs options={statusOptions} active={status} onChange={pick(setStatus)} />
          {data?.scope === 'all' && (
            <Select clearable value={coachId} onChange={(e) => pick(setCoachId)(e.target.value)} fieldStyle={{ width: 200, marginBottom: 0 }}>
              <option value="">{t('All coaches')}</option>
              {data.coaches.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
          <Select clearable value={flag} onChange={(e) => pick(setFlag)(e.target.value)} fieldStyle={{ width: 220, marginBottom: 0 }}>
            <option value="">{t('Any flag')}</option>
            {CLIENT_FLAGS.map((f) => <option key={f.key} value={f.key}>{t(f.label)}</option>)}
          </Select>
        </div>

        {error && <Alert type="error">{error}</Alert>}
        {loading && !data ? (
          <CardListSkeleton rows={4} />
        ) : data?.clients?.length ? (
          <div style={{ display: 'grid', gap: 10, opacity: loading ? 0.6 : 1 }}>
            {data.clients.map((client) => (
              <ClientCard key={client.id} client={client} lastWorkout={queue?.lastWorkout?.[client.id]} waiting={waitingByMember[client.id]} />
            ))}
          </div>
        ) : !error ? (
          <EmptyState icon={Users} message={t('No PT clients match')} sub={t('Members appear here when they have an active PT package, or a package with PT sessions, and a coach is assigned.')} />
        ) : null}

        {data && (
          <Pagination
            page={data.page}
            totalPages={data.pages}
            total={data.total}
            pageSize={limit}
            pageSizeOptions={[10, 25, 50, 100]}
            onPageChange={setPage}
            onPageSizeChange={(size) => { setLimit(size); setPage(1); }}
          />
        )}
      </div>
    </Layout>
  );
}

import { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import Layout from '../../components/Layout';
import { PageHeader, Spinner, EmptyState, Avatar } from '../../components/ui';
import { getCoachTeam } from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { tr } from '../../i18n/translate';

export default function CoachTargets() {
  const { t } = useI18n();
  usePageTitle(t('Coaches Team'));
  const navigate = useNavigate();

  const [team, setTeam]       = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getCoachTeam();
      setTeam((res.data.team ?? []).filter(u => u.role === 'Coach'));
    } catch {
      toast.error(t('Failed to load coach data'));
    } finally { setLoading(false); }
  }, [t]);

  useLocationEffect(() => { load(); }, [load]);

  const totalMembers = team.reduce((s, c) => s + (c.stats?.total ?? 0), 0);
  const totalActive = team.reduce((s, c) => s + (c.stats?.active ?? 0), 0);
  const totalMonthlyPT = team.reduce((s, c) => s + (c.stats?.monthlyPTSessions ?? 0), 0);
  const _totalPT = team.reduce((s, c) => s + (c.stats?.totalPTSessions ?? 0), 0);
  const _totalUsedPT = team.reduce((s, c) => s + (c.stats?.usedPTSessions ?? 0), 0);

  return (
    <Layout>
      <PageHeader
        walkthrough="coach-team-header"
        title={t('Coaches Team')}
        backTo="/management"
        backLabel={t('Management')}
      />

      <div className="page-wrap" data-walkthrough="coach-team-board" style={{ paddingTop: 20, paddingBottom: 32 }}>

        {/* Summary */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 20 }}>
          {[
            { label: tr('Total Coaches'), value: team.length, color: 'var(--navy)', accent: 'var(--navy)' },
            { label: tr('Total Members'), value: totalMembers, color: 'var(--blue)', accent: 'var(--blue)' },
            { label: tr('Active Members'), value: totalActive, color: 'var(--green)', accent: 'var(--green)' },
            { label: tr('Sessions This Month'), value: totalMonthlyPT, color: 'var(--amber)', accent: 'var(--amber)' },
          ].map(s => (
            <div key={s.label} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderInlineStart: `3px solid ${s.accent}`, borderRadius: 8, padding: '14px 16px' }}>
              <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--t4)', marginBottom: 6 }}>{t(s.label)}</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: s.color }}>{s.value}</div>
            </div>
          ))}
        </div>

        {/* Coach cards */}
        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><Spinner size="lg" /></div>
        ) : team.length === 0 ? (
          <EmptyState message={t('No coaches found')} />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))', gap: 14 }}>
            {team.map(coach => (
              <CoachCard key={coach._id} coach={coach} onClick={() => navigate(`/coach/team/${coach._id}`)} />
            ))}
          </div>
        )}
      </div>
    </Layout>
  );
}

function CoachCard({ coach, onClick }) {
  const { t } = useI18n();
  const { stats } = coach;
  const total = stats?.total ?? 0;
  const active = stats?.active ?? 0;
  const transferred = stats?.transferred ?? 0;
  const ptTotal = stats?.totalPTSessions ?? 0;
  const ptUsed = stats?.usedPTSessions ?? 0;
  const monthlyPT = stats?.monthlyPTSessions ?? 0;
  const ptRemaining = ptTotal - ptUsed;
  const ptPct = ptTotal > 0 ? Math.min(100, Math.round((ptUsed / ptTotal) * 100)) : 0;

  return (
    <div onClick={onClick} style={{
      background: 'var(--card)', border: '1px solid var(--border)',
      borderRadius: 8, padding: '16px 18px',
      cursor: 'pointer', transition: 'border-color 0.12s, box-shadow 0.12s',
    }}
      onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--navy)'; e.currentTarget.style.boxShadow = '0 2px 12px rgba(15,23,42,0.08)'; }}
      onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.boxShadow = 'none'; }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
        <Avatar name={coach.name} size="md" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)', marginBottom: 2 }}>{coach.name}</div>
          <div dir="ltr" style={{ fontSize: 11, color: 'var(--t4)', unicodeBidi: 'isolate', textAlign: 'start' }}>{coach.email}</div>
        </div>
      </div>

      {/* Stats grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 1, background: 'var(--border)', borderRadius: 6, overflow: 'hidden', marginBottom: 14 }}>
        {[
          { l: tr('Members'), v: total, c: 'var(--navy)' },
          { l: tr('Active'), v: active, c: 'var(--green)' },
          { l: tr('Transferred'), v: transferred, c: 'var(--sky)' },
          { l: tr('PT Left'), v: ptRemaining, c: ptRemaining > 0 ? 'var(--green)' : 'var(--red)' },
          { l: tr('This Month'), v: monthlyPT, c: 'var(--amber)' },
        ].map(s => (
          <div key={s.l} style={{ background: 'var(--card)', padding: '8px 0', textAlign: 'center' }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: s.c }}>{s.v}</div>
            <div style={{ fontSize: 9, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.4px', marginTop: 1 }}>{t(s.l)}</div>
          </div>
        ))}
      </div>

      {/* PT Progress */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
          <span style={{ fontSize: 11, color: 'var(--t4)', fontWeight: 600, textTransform: 'uppercase' }}>{t('PT Sessions')}</span>
          <span style={{ fontSize: 11, fontWeight: 700, color: ptPct >= 100 ? 'var(--red)' : 'var(--t2)' }}>
            {t('{used} / {total} ({pct}% used)', { used: ptUsed, total: ptTotal, pct: ptPct })}
          </span>
        </div>
        <div style={{ height: 5, background: 'var(--bg)', borderRadius: 3, border: '1px solid var(--border)', overflow: 'hidden' }}>
          <div style={{
            height: '100%',
            width: `${ptPct}%`,
            background: ptPct >= 90 ? 'var(--red)' : ptPct >= 60 ? 'var(--amber)' : 'var(--green)',
            borderRadius: 3, transition: 'width 0.4s ease',
          }} />
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import useLocationEffect from '../../hooks/useLocationEffect';
import { Card, Btn, Spinner } from '../../components/ui';
import { useI18n } from '../../i18n/useI18n';
import { getFollowUps, getSalesUsers } from '../../api/endpoints';
import LeadCard from './LeadCard';
import LeadModal from './LeadModal';
import { isLeadManager } from './leads';

function Group({ title, color, total, leads, empty, children }) {
  const { t } = useI18n();
  return (
    <section aria-label={title} style={{ padding: '12px 18px 16px' }}>
      <h3 style={{ fontSize: 12, fontWeight: 700, color, margin: '0 0 8px' }}>{title} ({total})</h3>
      {!leads.length && <p style={{ fontSize: 12, color: 'var(--t3)', margin: 0 }}>{empty}</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 240px), 1fr))', gap: 10 }}>{children}</div>
      {total > leads.length && <p style={{ fontSize: 12, color: 'var(--t3)', margin: '8px 0 0' }}>{t('{count} more in the pipeline', { count: total - leads.length })}</p>}
    </section>
  );
}

/**
 * Dashboard section: who to contact now and who is next. Reps see their own leads, managers the whole team's.
 * Loads apart from the dashboard, whose refresh on window focus would close a lead opened before a WhatsApp chat.
 */
export default function FollowUps() {
  const { t } = useI18n();
  const { user } = useAuth();
  const navigate = useNavigate();
  const manager = isLeadManager(user);
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [reps, setReps] = useState([]);
  const [openId, setOpenId] = useState(null);
  const fetchSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++fetchSeq.current;
    try {
      const res = await getFollowUps();
      if (seq !== fetchSeq.current) return;
      setData(res.data);
      setFailed(false);
    } catch {
      if (seq === fetchSeq.current) setFailed(true);
    }
  }, []);

  useLocationEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (manager) getSalesUsers().then((res) => setReps(res.data.salesUsers ?? [])).catch(() => {});
  }, [manager]);

  const cards = (leads) => leads.map((lead) => (
    <LeadCard key={lead._id} lead={lead} today={data.today} showOwner={manager} showStage onOpen={setOpenId} />
  ));

  return (
    <Card noPad style={{ marginBottom: 20 }}>
      <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)', margin: 0 }}>{t('Follow-ups')}</h2>
        <Btn variant="outline" size="xs" onClick={() => navigate('/sales/pipeline')}>{t('Open pipeline')}</Btn>
      </div>
      {!data && !failed && <div style={{ padding: 18 }}><Spinner size="sm" /></div>}
      {failed && (
        <div role="alert" style={{ padding: '12px 18px', display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--t2)' }}>
          {t('Failed to load data.')} <Btn variant="outline" size="xs" onClick={load}>{t('Retry')}</Btn>
        </div>
      )}
      {data && (
        <>
          <Group title={t('Contact now')} color={data.due.overdue ? 'var(--red)' : 'var(--t1)'} {...data.due} empty={t('Nobody to contact right now')}>
            {cards(data.due.leads)}
          </Group>
          <div style={{ borderTop: '1px solid var(--border)' }}>
            <Group title={t('Coming up in the next 7 days')} color="var(--t1)" {...data.upcoming} empty={t('Nothing planned yet')}>
              {cards(data.upcoming.leads)}
            </Group>
          </div>
        </>
      )}
      {openId && <LeadModal key={openId} leadId={openId} today={data.today} reps={reps} canReassign={manager} onClose={() => setOpenId(null)} onChanged={load} />}
    </Card>
  );
}

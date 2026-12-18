import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, Flame, Trophy } from 'lucide-react';
import { Modal, Spinner, Alert, Btn, StatCard } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { useFormat } from '../../../i18n/useFormat';
import { getMemberAdherence } from '../../../api/coachingOversight';
import { pctText, signedKg } from '../../../lib/adherence';
import FlagPill from './FlagPill';
import DailyBars from './DailyBars';
import WeightLine from './WeightLine';
import WorkoutLogList from './WorkoutLogList';
import { activityText } from './activityText';

function ChartBlock({ title, children, sub }) {
  return (
    <div style={{ marginTop: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)' }}>{title}</div>
        {sub && <div style={{ fontSize: 11, color: 'var(--t4)' }}>{sub}</div>}
      </div>
      {children}
    </div>
  );
}

function StreakLine({ icon: Icon, label, value }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--t2)' }}>
      <Icon size={14} />
      <span>{label}</span>
      <span style={{ fontWeight: 700, color: 'var(--t1)' }}>{value}</span>
    </div>
  );
}

/** One client's adherence over the chosen period: headline numbers, streaks and daily charts. */
export default function AdherenceDetail({ row, days, onClose }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ loading: true, data: null, error: null });
    getMemberAdherence(row.memberId, days)
      .then((res) => { if (alive) setState({ loading: false, data: res.data, error: null }); })
      .catch((err) => { if (alive) setState({ loading: false, data: null, error: err?.response?.data?.message || t('Could not load adherence') }); });
    return () => { alive = false; };
  }, [row.memberId, days, attempt, t]);

  const dayText = (date) => fmtDate(`${date}T12:00:00`, { day: '2-digit', month: 'short' });
  const { data } = state;
  const m = data?.metrics;
  const weightDelta = signedKg(m?.weight?.deltaKg);
  const profileId = row.systemId ?? row.memberId;

  return (
    <Modal
      open
      onClose={onClose}
      title={row.name}
      size="lg"
      footer={(
        <>
          <Btn variant="outline" onClick={onClose}>{t('Close')}</Btn>
          <Btn onClick={() => navigate(`/members/${profileId}`)}><ExternalLink size={14} /> {t('Open profile')}</Btn>
        </>
      )}
    >
      {state.loading && <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner /></div>}
      {state.error && (
        <div>
          <Alert type="error">{state.error}</Alert>
          <Btn variant="outline" onClick={() => setAttempt((n) => n + 1)}>{t('Retry')}</Btn>
        </div>
      )}
      {m && (
        <div>
          {(data.flags || []).length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
              {data.flags.map((f) => <FlagPill key={f} flag={f} />)}
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
            <StatCard
              label={t('Workout days')}
              value={pctText(m.workout.adherencePct)}
              sub={m.workout.scheduledDays ? t('{done} of {total} days', { done: m.workout.completedDays, total: m.workout.scheduledDays }) : t('No workout plan')}
            />
            <StatCard label={t('Sets done')} value={pctText(m.workout.setsPct)} />
            <StatCard label={t('Meals ticked')} value={pctText(m.nutrition.adherencePct)} sub={m.nutrition.hasPlan ? null : t('No nutrition plan')} />
            <StatCard
              label={t('Weight change')}
              value={weightDelta == null ? '—' : t('{value} kg', { value: weightDelta })}
              sub={m.weight.count >= 2 ? t('{from} → {to} kg', { from: m.weight.first, to: m.weight.last }) : null}
            />
          </div>

          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 14 }}>
            <StreakLine icon={Flame} label={t('Workout streak')} value={t('{current} now · {best} best', m.streaks.workout)} />
            <StreakLine icon={Trophy} label={t('Meals streak')} value={t('{current} now · {best} best', m.streaks.nutrition)} />
            <div style={{ fontSize: 12, color: 'var(--t2)' }}>
              {t('Last logged')}: <b style={{ color: 'var(--t1)' }}>{activityText(m.lastActivity, data.to, t)}</b>
            </div>
          </div>

          {m.workout.hasPlan && (
            <ChartBlock title={t('Workout completion per day')} sub={t('Dashed line: 80% counts as done')}>
              <DailyBars
                series={data.series}
                valueKey="workoutPct"
                color="var(--navy)"
                label={t('Workout completion per day')}
                formatDay={(b) => `${dayText(b.date)}: ${b.value == null ? t('Rest day') : pctText(b.value)}`}
              />
            </ChartBlock>
          )}
          {(m.workout.hasPlan || data.workouts?.length > 0) && (
            <ChartBlock title={t('Logged workouts')}>
              <WorkoutLogList workouts={data.workouts} memberId={row.memberId} />
            </ChartBlock>
          )}
          {m.nutrition.hasPlan && (
            <ChartBlock title={t('Meals ticked per day')}>
              <DailyBars
                series={data.series}
                valueKey="mealsPct"
                color="var(--green)"
                label={t('Meals ticked per day')}
                formatDay={(b) => `${dayText(b.date)}: ${pctText(b.value)}`}
              />
            </ChartBlock>
          )}
          <ChartBlock title={t('Weight (kg)')}>
            {data.weightPoints?.length ? (
              <WeightLine
                points={data.weightPoints}
                from={data.from}
                to={data.to}
                label={t('Weight (kg)')}
                formatPoint={(p) => `${dayText(p.date)}: ${t('{value} kg', { value: p.weightKg })}`}
              />
            ) : (
              <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('No weight entries in this period')}</div>
            )}
          </ChartBlock>
          <div dir="ltr" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--t4)', marginTop: 6 }}>
            <span>{dayText(data.from)}</span>
            <span>{dayText(data.to)}</span>
          </div>
        </div>
      )}
    </Modal>
  );
}

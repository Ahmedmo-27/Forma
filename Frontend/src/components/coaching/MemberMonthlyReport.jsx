import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Alert, Card, CardHeader, Select, Spinner, StatCard } from '../ui';
import PrintButton from '../PrintButton';
import { getMemberReport } from '../../api/coachingOversight';
import { usePrintBrand } from '../../hooks/usePrintBrand';
import { printLook, printPage } from '../../lib/printBrand';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { Header } from './PlanPrintView';

/** "60 kg × 5", "12 reps", "45 s", "400 m": the best set of a new record. */
function setText(t, set) {
  if (!set) return '';
  if (set.weightKg != null && set.reps != null) return t('{weight} kg × {reps}', { weight: set.weightKg, reps: set.reps });
  if (set.reps != null) return t('{count} reps', { count: set.reps });
  if (set.durationSec != null) return t('{count} s', { count: set.durationSec });
  if (set.distanceM != null) return t('{count} m', { count: set.distanceM });
  return '';
}

/** The rows both the card and the printout show. */
function reportRows(t, r) {
  const pct = (v) => (v == null ? '—' : `${v}%`);
  const avg = (v) => (v == null ? '—' : `${v}/5`);
  return [
    [t('PT sessions'), r.ptSessions],
    [t('Gym visits'), r.visits],
    [t('Workouts logged'), r.workouts],
    [t('New personal records'), r.records.length],
    [t('Workout plan followed'), pct(r.planPct)],
    [t('Meal plan followed'), pct(r.mealsPct)],
    [t('Weekly check-ins'), r.checkIns.count],
    [t('Average energy / sleep / stress'), r.checkIns.count ? `${avg(r.checkIns.energy)} · ${avg(r.checkIns.sleep)} · ${avg(r.checkIns.stress)}` : '—'],
  ];
}

function bodyRows(t, body) {
  if (!body) return [];
  const fields = [['weightKg', t('Weight'), 'kg'], ['bodyFatPct', t('Body fat'), '%'], ['skeletalMuscleMassKg', t('Muscle mass'), 'kg']];
  return fields
    .filter(([key]) => body.start[key] != null && body.end[key] != null)
    .map(([key, label, unit]) => {
      const change = Math.round((body.end[key] - body.start[key]) * 10) / 10;
      return [label, `${body.start[key]} → ${body.end[key]} ${unit}`, `${change > 0 ? '+' : ''}${change} ${unit}`];
    });
}

/**
 * Member profile → Plans: the month's PT report (backend: services/coaching/monthlyReport), printable for the member.
 * Only while PT is active; months without PT can't be picked.
 */
export default function MemberMonthlyReport({ member }) {
  const { t, lang, dir } = useI18n();
  const { fmtDate } = useFormat();
  const look = printLook(usePrintBrand(), true);
  const [month, setMonth] = useState(null);
  const [state, setState] = useState({ data: null, error: null });

  useEffect(() => {
    let alive = true;
    setState((s) => ({ data: s.data, error: null }));
    getMemberReport(member._id, month)
      .then((res) => { if (alive) setState({ data: res.data, error: null }); })
      .catch((err) => {
        if (!alive) return;
        // No active PT: nothing to report here, the section stays hidden.
        if (err?.response?.status === 403) setState({ data: { hidden: true }, error: null });
        else setState({ data: null, error: err?.response?.data?.message || t('Could not load the report') });
      });
    return () => { alive = false; };
  }, [member._id, month, t]);

  if (state.data?.hidden) return null;
  const data = state.data;
  const r = data?.report;
  const monthLabel = (key) => fmtDate(`${key}-15T12:00:00`, { month: 'long', year: 'numeric' });
  const name = (n) => (lang === 'ar' ? n?.ar || n?.en : n?.en || n?.ar) || '';
  const body = r ? bodyRows(t, r.body) : [];

  return (
    <Card>
      <CardHeader title={t('Monthly report')} sub={t('Sessions, workouts, records and body changes for the month, with your notes. Print it for the member.')}>
        {data && (
          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Select aria-label={t('Month')} value={data.month} onChange={(e) => setMonth(e.target.value)}>
              {data.months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </Select>
            <PrintButton doc="pt_report" onPrint={printPage} />
          </span>
        )}
      </CardHeader>
      {state.error && <Alert type="error">{state.error}</Alert>}
      {!state.error && !r && <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}><Spinner /></div>}
      {r && (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
            {reportRows(t, r).map(([label, value]) => <StatCard key={label} label={label} value={value} />)}
          </div>
          {body.length > 0 && (
            <div style={{ fontSize: 13, color: 'var(--t2)', display: 'grid', gap: 4 }}>
              {body.map(([label, values, change]) => <div key={label}>{label}: <b style={{ color: 'var(--t1)' }}>{values}</b> ({change})</div>)}
            </div>
          )}
          {r.records.length > 0 && (
            <div style={{ fontSize: 13, color: 'var(--t2)' }}>
              {t('New records')}: {r.records.map((rec) => `${name(rec.name)} ${setText(t, rec.set)}`).join(' · ')}
            </div>
          )}
        </div>
      )}
      {r && createPortal(
        <div className="print-root" dir={dir} aria-hidden="true" style={{ '--print-brand': look.text, '--print-tint': look.tint }}>
          <Header title={t('Progress report · {month}', { month: monthLabel(data.month) })} member={r.member} plan={{ startDate: r.from, endDate: r.to }} />
          <section className="print-block">
            <table>
              <tbody>{reportRows(t, r).map(([label, value]) => <tr key={label}><th>{label}</th><td>{value}</td></tr>)}</tbody>
            </table>
          </section>
          {body.length > 0 && (
            <section className="print-block">
              <h2>{t('Body changes')}</h2>
              <table><tbody>{body.map(([label, values, change]) => <tr key={label}><th>{label}</th><td>{values}</td><td>{change}</td></tr>)}</tbody></table>
            </section>
          )}
          {r.records.length > 0 && (
            <section className="print-block">
              <h2>{t('New records')}</h2>
              <table><tbody>{r.records.map((rec) => <tr key={`${name(rec.name)}-${rec.date}`}><th>{name(rec.name)}</th><td>{setText(t, rec.set)}</td><td>{rec.date}</td></tr>)}</tbody></table>
            </section>
          )}
          {r.notes.length > 0 && (
            <section className="print-block">
              <h2>{r.coach ? t('Notes from {coach}', { coach: r.coach }) : t('Coach notes')}</h2>
              {r.notes.map((n) => <p key={`${n.date}-${n.text}`}><strong>{n.date}</strong> — {n.text}</p>)}
            </section>
          )}
        </div>,
        document.body,
      )}
    </Card>
  );
}

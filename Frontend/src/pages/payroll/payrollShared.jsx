/* eslint-disable react-refresh/only-export-components -- shared helpers and small components live together */
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Btn, Input as BaseInput, MenuSelect } from '../../components/ui';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { tr } from '../../i18n/translate';
import { errorMessage, useMoney } from '../retail/retailShared';

export const METRICS = [
  { value: 'sales_achievement_pct', label: tr('Sales target reached (%)') },
  { value: 'net_sales', label: tr('Net sales (EGP)') },
  { value: 'new_contracts', label: tr('New contracts') },
  { value: 'renewals', label: tr('Renewals') },
  { value: 'pt_sessions_delivered', label: tr('PT sessions delivered') },
  { value: 'pt_clients_active', label: tr('PT clients trained') },
];

const LINE_TITLES = {
  base: tr('Base salary'),
  commission: tr('Commission'),
  pt_share: tr('PT sessions'),
  late: tr('Lateness'),
  absence: tr('Absence'),
};

const STATUS = {
  draft: { label: tr('Draft'), bg: 'var(--slate-bg)', color: 'var(--slate)' },
  approved: { label: tr('Approved'), bg: 'var(--blue-bg, #EFF6FF)', color: 'var(--blue)' },
  paid: { label: tr('Paid'), bg: 'var(--green-bg)', color: 'var(--green)' },
  pending: { label: tr('In the draft'), bg: 'var(--slate-bg)', color: 'var(--slate)' },
  applied: { label: tr('Applied'), bg: 'var(--green-bg)', color: 'var(--green)' },
  void: { label: tr('Cancelled'), bg: 'var(--slate-bg)', color: 'var(--t4)' },
  present: { label: tr('Present'), bg: 'var(--green-bg)', color: 'var(--green)' },
  late: { label: tr('Late'), bg: 'var(--amber-bg)', color: 'var(--amber)' },
  absent: { label: tr('Absent'), bg: 'var(--red-bg)', color: 'var(--red)' },
  excused: { label: tr('Excused'), bg: 'var(--slate-bg)', color: 'var(--slate)' },
  leave: { label: tr('Leave'), bg: 'var(--slate-bg)', color: 'var(--slate)' },
};

export const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused', 'leave'];
export const statusLabel = (status) => STATUS[status]?.label || status;

export function StatusPill({ status }) {
  const { t } = useI18n();
  const s = STATUS[status] || STATUS.draft;
  return (
    <span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 6, fontSize: 11, fontWeight: 600, background: s.bg, color: s.color, whiteSpace: 'nowrap' }}>
      {t(s.label)}
    </span>
  );
}

export const WARNINGS = {
  NO_TARGET: tr('No monthly sales target is set, so the commission is 0.'),
  NO_PT_CUT: tr('This coach delivered PT sessions, but no gym cut is set in their salary, so they are not paid for them.'),
  PT_UNPRICED: tr('Some PT sessions were free or had no paid package, so they count as 0.'),
};

/** Today's month in Cairo, as YYYY-MM. */
export const currentPeriod = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).slice(0, 7);

export function shiftPeriod(period, months) {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 7);
}

/** "2026-11" as "November 2026", and "2026-11-05" as "05 Nov". */
export function usePayDates() {
  const { fmtDate } = useFormat();
  const monthName = useCallback((period) => fmtDate(`${period}-15T12:00:00Z`, { timeZone: 'UTC', month: 'long', year: 'numeric' }), [fmtDate]);
  const dayName = useCallback((day) => fmtDate(`${day}T12:00:00Z`, { timeZone: 'UTC', day: '2-digit', month: 'short' }), [fmtDate]);
  return { monthName, dayName };
}

export function MonthPicker({ period, onChange, max = currentPeriod() }) {
  const { t, lang } = useI18n();
  const { monthName } = usePayDates();
  const [Back, Next] = lang === 'ar' ? [ChevronRight, ChevronLeft] : [ChevronLeft, ChevronRight];
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <Btn variant="outline" size="sm" title={t('Previous month')} onClick={() => onChange(shiftPeriod(period, -1))}><Back size={14} /></Btn>
      <strong style={{ minWidth: 130, textAlign: 'center', fontSize: 14, color: 'var(--t1)' }}>{monthName(period)}</strong>
      <Btn variant="outline" size="sm" title={t('Next month')} disabled={period >= max} onClick={() => onChange(shiftPeriod(period, 1))}><Next size={14} /></Btn>
    </div>
  );
}

/** Loads on mount and whenever `load` changes; `reload` is for after a save. */
export function useLoad(load) {
  const { t } = useI18n();
  const [state, setState] = useState({ data: null, loading: true });
  const run = useCallback(async (isCurrent = () => true) => {
    try {
      const { data } = await load();
      if (isCurrent()) setState({ data, loading: false });
    } catch (err) {
      if (!isCurrent()) return;
      toast.error(errorMessage(err, t('Could not load this page')));
      setState((prev) => ({ ...prev, loading: false }));
    }
  }, [load, t]);
  useEffect(() => {
    let current = true;
    setState({ data: null, loading: true });
    run(() => current);
    return () => { current = false; };
  }, [run]);
  return { ...state, reload: run };
}

/** Runs a save: blocks double clicks, shows the server's message when it fails. Resolves to true when saved. */
export function useSave() {
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const save = useCallback(async (request, message) => {
    setSaving(true);
    try {
      await request();
      if (message) toast.success(message);
      return true;
    } catch (err) {
      toast.error(errorMessage(err, t('Could not save')));
      return false;
    } finally {
      setSaving(false);
    }
  }, [t]);
  return { saving, save };
}

/** '' stays empty (null); anything else is a number. */
export const numberOrNull = (value) => (value === '' || value === null || value === undefined ? null : Number(value));

export function metricLabel(metric, t) {
  return t(METRICS.find((m) => m.value === metric)?.label || metric);
}

export function rewardText(reward, t, money) {
  if (reward.type === 'amount') return money(reward.value);
  if (reward.type === 'percent_of_base') return t('{pct}% of base salary', { pct: reward.value });
  return t('{pct}% of net sales', { pct: reward.value });
}

/** One sentence on how a payslip line was worked out. */
function useLineDetail() {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  const { dayName } = usePayDates();
  const money = useMoney();
  return (line) => {
    const c = line.calc || {};
    switch (line.key.split(':')[0]) {
      case 'base':
        if ((c.segments || []).length === 1 && c.segments[0].days === c.daysInMonth) return '';
        return (c.segments || []).map((s) => t('{amount} for {days} of {total} days', { amount: money(s.baseSalary), days: s.days, total: c.daysInMonth })).join(' · ');
      case 'commission':
        return c.target
          ? t('Target {target} · Achieved {achieved} ({pct}%) · Tier {rate}%', { target: money(c.target), achieved: money(c.achieved), pct: fmtNumber(c.achievementPct), rate: c.ratePct })
          : t('Achieved {achieved} · No target set', { achieved: money(c.achieved) });
      case 'pt_share':
        return t('{sessions} sessions worth {value}, less the gym cut of {cut}%', { sessions: c.sessions, value: money(c.value), cut: c.gymCutPercent });
      case 'rule':
        return t('{metric}: {value} (needs {operator} {threshold})', { metric: metricLabel(c.metric, t), value: fmtNumber(c.value), operator: c.operator, threshold: fmtNumber(c.threshold) });
      case 'late':
        return t('Late {count} times, {free} free: {days}', { count: c.incidents, free: c.freeIncidents, days: c.days.map((d) => `${dayName(d.date)} (${d.minutes}′)`).join(', ') });
      case 'absence':
        return t('{count} days absent: {days}', { count: c.days.length, days: c.days.map(dayName).join(', ') });
      default:
        return '';
    }
  };
}

function overrideText(line, t) {
  const o = line.override;
  const vars = { name: o.byName || '—', reason: o.reason };
  if (line.key !== 'commission') return t('Changed by {name}: “{reason}”', vars);
  return o.achievementPct !== null
    ? t('Override → {pct}% tier at {rate}% by {name}: “{reason}”', { ...vars, pct: o.achievementPct, rate: o.ratePct })
    : t('Override → {rate}% by {name}: “{reason}”', { ...vars, rate: o.ratePct });
}

/** The lines of a payslip (or estimate) with the reason behind every amount, then the total. */
export function PayslipLines({ slip, onEdit = null }) {
  const { t } = useI18n();
  const money = useMoney();
  const detail = useLineDetail();
  return (
    <div>
      {(slip.warnings || []).map((code) => (
        <p key={code} style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--amber)' }}>{t(WARNINGS[code] || code)}</p>
      ))}
      {slip.lines.map((line) => {
        const text = detail(line);
        const title = LINE_TITLES[line.key];
        return (
          <div key={line.key} style={{ display: 'flex', gap: 12, justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>
                {title ? t(title) : line.label}
                {title && line.label ? <span style={{ fontWeight: 400, color: 'var(--t4)' }}> · {line.label}</span> : null}
              </div>
              {text && <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 2 }}>{text}</div>}
              {line.override && (
                <div style={{ fontSize: 12, color: 'var(--amber)', marginTop: 2 }}>
                  {overrideText(line, t)} · {t('was {amount}', { amount: money(line.computedAmount) })}
                </div>
              )}
            </div>
            <div style={{ textAlign: 'end', flexShrink: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: line.kind === 'deduction' ? 'var(--red)' : 'var(--t1)' }}>
                {line.kind === 'deduction' ? '− ' : ''}{money(line.amount)}
              </div>
              {onEdit && !line.calc?.manual && (
                <Btn variant="ghost" size="xs" onClick={() => onEdit(line)}>{t('Change')}</Btn>
              )}
            </div>
          </div>
        );
      })}
      <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 12, fontSize: 15, fontWeight: 800, color: slip.net < 0 ? 'var(--red)' : 'var(--t1)' }}>
        <span>{t('Net pay')}</span>
        <span>{money(slip.net)}</span>
      </div>
    </div>
  );
}

export function FormActions({ saving, disabled = false, onCancel, children }) {
  const { t } = useI18n();
  return (
    // Stays in view at the bottom of a long dialog; the margins cancel the Modal body's padding.
    <div style={{
      position: 'sticky', bottom: -18, zIndex: 1, margin: '0 -20px -18px', padding: '12px 20px',
      background: 'var(--card)', borderTop: '1px solid var(--border)',
      display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap',
    }}>
      {children}
      <Btn variant="ghost" onClick={onCancel}>{t('Cancel')}</Btn>
      <Btn type="submit" disabled={saving || disabled}>{saving ? t('Saving…') : t('Save')}</Btn>
    </div>
  );
}

export const labelStyle = { display: 'block', marginBottom: 6, fontSize: 12, fontWeight: 600, color: 'var(--t3)', letterSpacing: '0.3px' };

/** Input without its own bottom margin, so formStyle alone spaces the fields. */
export function Input(props) {
  return <BaseInput fieldStyle={{ marginBottom: 0 }} {...props} />;
}

export function LabeledMenu({ label, ...props }) {
  return (
    <div>
      <span style={labelStyle}>{label}</span>
      <MenuSelect aria-label={label} style={{ paddingBlock: 10 }} {...props} />
    </div>
  );
}

export const formStyle = { display: 'flex', flexDirection: 'column', gap: 16 };
export const rowStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: 12 };

import { useCallback, useState } from 'react';
import { Banknote } from 'lucide-react';
import { Alert, Btn, Card, ConfirmDialog, EmptyState, MenuSelect, Modal, StatCard, Table, fmtDateTime } from '../../components/ui';
import ExportExcelButton from '../../components/ExportExcelButton';
import { approvePayrollRun, generatePayrollRun, getPayrollRun, overridePayslip, payPayrollRun } from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { useAuth } from '../../context/AuthContext';
import { PAYMENT_METHODS, paymentMethodLabel } from '../../lib/paymentMethods';
import { pickValue, tdStyle, useMoney } from '../retail/retailShared';
import { FormActions, PayslipLines, StatusPill, currentPeriod, formStyle, numberOrNull, statusLabel, useLoad, usePayDates, useSave, Input } from './payrollShared';
import { NoMatches, roleOptions, useFilters } from './useFilters';

const amountOf = (slip, kinds) => slip.lines.filter((line) => kinds.includes(line.kind)).reduce((sum, line) => sum + line.amount, 0);

/** Change one line: the commission by achievement tier or rate, anything else by amount. Always with a reason. */
function OverrideForm({ slip, line, onSaved, onCancel }) {
  const { t } = useI18n();
  const money = useMoney();
  const { saving, save } = useSave();
  const isCommission = line.key === 'commission';
  const [mode, setMode] = useState(line.override && line.override.achievementPct == null ? 'rate' : 'tier');
  const [value, setValue] = useState(() => {
    if (!isCommission) return String(line.amount);
    if (!line.override) return '';
    return String(line.override.achievementPct ?? line.override.ratePct);
  });
  const [reason, setReason] = useState(line.override?.reason || '');

  const send = async (body) => {
    if (await save(() => overridePayslip(slip._id, body), t('Payslip updated'))) onSaved();
  };
  const submit = (e) => {
    e.preventDefault();
    const number = numberOrNull(value);
    if (isCommission) send({ commission: { achievementPct: mode === 'tier' ? number : null, ratePct: mode === 'rate' ? number : null, reason } });
    else send({ line: { key: line.key, amount: number, reason } });
  };
  return (
    <form onSubmit={submit} style={formStyle}>
      {isCommission ? (
        <>
          <MenuSelect
            aria-label={t('What to change')}
            value={mode}
            onChange={(e) => { setMode(pickValue(e)); setValue(''); }}
            options={[{ value: 'tier', label: t('Pay it as a higher or lower achievement') }, { value: 'rate', label: t('Set the commission rate') }]}
          />
          <Input
            label={mode === 'tier' ? t('Pay as achievement (%)') : t('Commission rate (%)')}
            hint={mode === 'tier'
              ? t('Reached {pct}%. The tier of the new number is paid on the real sales of {amount}.', { pct: line.calc.achievementPct ?? 0, amount: money(line.calc.achieved) })
              : t('Paid on the real sales of {amount}.', { amount: money(line.calc.achieved) })}
            type="number" min="0" max={mode === 'rate' ? '100' : undefined} step="any" required
            value={value} onChange={(e) => setValue(e.target.value)}
          />
        </>
      ) : (
        <Input
          label={t('Amount (EGP)')} hint={t('Calculated: {amount}', { amount: money(line.computedAmount) })}
          type="number" min="0" step="0.01" required value={value} onChange={(e) => setValue(e.target.value)}
        />
      )}
      <Input label={t('Reason')} required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      <FormActions saving={saving} onCancel={onCancel}>
        {line.override && (
          <Btn variant="outline" disabled={saving} onClick={() => send(isCommission ? { commission: null } : { line: { key: line.key, amount: null } })}>
            {t('Use the calculated amount')}
          </Btn>
        )}
      </FormActions>
    </form>
  );
}

function PayslipModal({ slip, canEdit, onClose, onSaved }) {
  const { t } = useI18n();
  const { monthName } = usePayDates();
  const [line, setLine] = useState(null);
  return (
    <Modal open onClose={onClose} size="lg" title={t('{name}: payslip for {month}', { name: slip.userName, month: monthName(slip.period) })}>
      {line
        ? <OverrideForm slip={slip} line={line} onCancel={() => setLine(null)} onSaved={() => { setLine(null); onSaved(); }} />
        : <PayslipLines slip={slip} onEdit={canEdit ? setLine : null} />}
      {!line && slip.status === 'paid' && (
        <p style={{ fontSize: 12, color: 'var(--t3)', marginTop: 12 }}>
          {t('Paid by {method} on {date}', { method: paymentMethodLabel(slip.paymentMethod, t), date: fmtDateTime(slip.paidAt) })}
        </p>
      )}
    </Modal>
  );
}

function PayModal({ period, slips, onClose, onSaved }) {
  const { t } = useI18n();
  const money = useMoney();
  const { saving, save } = useSave();
  const [method, setMethod] = useState('cash');
  const total = slips.reduce((sum, slip) => sum + slip.net, 0);
  const submit = async (e) => {
    e.preventDefault();
    if (await save(() => payPayrollRun(period, { method, payslipIds: slips.map((slip) => slip._id) }), t('Marked as paid'))) onSaved();
  };
  return (
    <Modal open onClose={onClose} size="sm" title={t('Mark as paid')}>
      <form onSubmit={submit} style={formStyle}>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--t2)' }}>
          {slips.length === 1
            ? t('{name}: {amount}', { name: slips[0].userName, amount: money(total) })
            : t('{count} payslips: {amount}', { count: slips.length, amount: money(total) })}
        </p>
        <MenuSelect
          aria-label={t('Payment method')} value={method} onChange={(e) => setMethod(pickValue(e))}
          options={PAYMENT_METHODS.map((m) => ({ value: m.value, label: t(m.label) }))}
        />
        <p style={{ margin: 0, fontSize: 12, color: 'var(--t4)' }}>{t('This only records the payment. No money is sent.')}</p>
        <FormActions saving={saving} onCancel={onClose} />
      </form>
    </Modal>
  );
}

export default function RunTab({ period, canManage }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const money = useMoney();
  const { monthName } = usePayDates();
  const load = useCallback(() => getPayrollRun(period), [period]);
  const { data, loading, reload } = useLoad(load);
  const { saving, save } = useSave();
  const [openId, setOpenId] = useState(null);
  const [paying, setPaying] = useState(null);
  const [approving, setApproving] = useState(false);

  const run = data?.run;
  const slips = data?.payslips || [];
  const open = slips.find((slip) => slip._id === openId);
  const draft = run?.status === 'draft';
  const monthEnded = period < currentPeriod();
  const { shown, filtered, bar } = useFilters(slips, [
    { key: 'name', search: true, text: (slip) => slip.userName },
    { key: 'role', all: t('All roles'), options: roleOptions(slips.map((slip) => slip.roleSnapshot), t), match: (slip, role) => slip.roleSnapshot === role },
    { key: 'status', all: t('All statuses'), options: ['draft', 'approved', 'paid'].map((s) => ({ value: s, label: t(statusLabel(s)) })), match: (slip, status) => slip.status === status },
    {
      key: 'with',
      all: t('All payslips'),
      options: [
        { value: 'review', label: t('Needs a look') }, { value: 'changed', label: t('Changed by hand') },
        { value: 'bonus', label: t('With a bonus') }, { value: 'deduction', label: t('With a deduction') },
      ],
      match: (slip, kind) => {
        if (kind === 'review') return slip.warnings?.length > 0;
        if (kind === 'changed') return slip.lines.some((line) => line.override);
        return amountOf(slip, [kind]) > 0;
      },
    },
  ]);
  const unpaid = shown.filter((slip) => slip.status === 'approved');
  const total = (kinds) => shown.reduce((sum, slip) => sum + amountOf(slip, kinds), 0);

  const generate = async () => { if (await save(() => generatePayrollRun(period), t('Payroll calculated'))) reload(); };
  const approve = async () => {
    const ok = await save(() => approvePayrollRun(period), t('Payroll approved'));
    setApproving(false);
    if (ok) reload();
  };

  return (
    <>
      {data?.withoutSalary?.length > 0 && (
        <Alert type="warning">{t('No salary set, so not on the payroll: {names}', { names: data.withoutSalary.join(', ') })}</Alert>
      )}
      {bar}
      {run && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: 12, marginBottom: 16 }}>
          <StatCard label={t('Base salaries')} value={money(total(['base']))} />
          <StatCard label={t('Commissions & PT')} value={money(total(['commission', 'pt_share']))} />
          <StatCard label={t('Bonuses')} value={money(total(['bonus']))} />
          <StatCard label={t('Deductions')} value={money(total(['deduction']))} />
          <StatCard label={t('Net pay')} value={money(shown.reduce((sum, slip) => sum + slip.net, 0))} />
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        {run && <StatusPill status={run.status} />}
        {run?.generatedAt && <span style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Calculated {date}', { date: fmtDateTime(run.generatedAt) })}</span>}
        <span style={{ flex: 1 }} />
        {shown.length > 0 && <ExportExcelButton resource="payroll" params={{ period, ...(filtered ? { ids: shown.map((slip) => slip._id).join(',') } : {}) }} size="sm" />}
        {canManage && (!run || draft) && (
          <Btn size="sm" variant={run ? 'outline' : 'primary'} disabled={saving || loading} onClick={generate}>{run ? t('Recalculate') : t('Calculate payroll')}</Btn>
        )}
        {canManage && draft && slips.length > 0 && (
          <Btn size="sm" disabled={saving || !monthEnded} title={monthEnded ? undefined : t('You can approve after the month ends')} onClick={() => setApproving(true)}>{t('Approve')}</Btn>
        )}
        {canManage && unpaid.length > 0 && <Btn size="sm" variant="success" onClick={() => setPaying(unpaid)}>{filtered ? t('Mark shown as paid') : t('Mark all as paid')}</Btn>}
      </div>

      <Card noPad>
        {!loading && !slips.length ? (
          <EmptyState
            icon={Banknote}
            message={run ? t('No payslips this month') : t('Payroll for {month} is not calculated yet', { month: monthName(period) })}
            sub={canManage ? t('Set staff salaries in the Salaries tab, then calculate.') : undefined}
          />
        ) : !loading && !shown.length ? <NoMatches /> : (
          <Table loading={loading} headers={[t('Name'), t('Base salary'), t('Commission & PT'), t('Bonuses'), t('Deductions'), t('Net pay'), t('Status'), ' ']}>
            {shown.map((slip) => (
              <tr key={slip._id}>
                <td style={tdStyle}>
                  <div style={{ fontWeight: 600, color: 'var(--t1)' }}>{slip.userName}</div>
                  <div style={{ fontSize: 11, color: 'var(--t4)' }}>
                    {t(slip.roleSnapshot)}
                    {slip.lines.some((line) => line.override) ? ` · ${t('Changed by hand')}` : ''}
                  </div>
                  {slip.warnings?.length > 0 && <div style={{ fontSize: 11, color: 'var(--amber)' }}>{t('Needs a look')}</div>}
                </td>
                <td style={tdStyle}>{money(amountOf(slip, ['base']))}</td>
                <td style={tdStyle}>{money(amountOf(slip, ['commission', 'pt_share']))}</td>
                <td style={tdStyle}>{money(amountOf(slip, ['bonus']))}</td>
                <td style={tdStyle}>{money(slip.deductionsTotal)}</td>
                <td style={{ ...tdStyle, fontWeight: 700, color: slip.net < 0 ? 'var(--red)' : 'var(--t1)' }}>{money(slip.net)}</td>
                <td style={tdStyle}><StatusPill status={slip.status} /></td>
                <td style={{ ...tdStyle, textAlign: 'end', whiteSpace: 'nowrap' }}>
                  <Btn variant="ghost" size="sm" onClick={() => setOpenId(slip._id)}>{t('Details')}</Btn>
                  {canManage && slip.status === 'approved' && <Btn variant="ghost" size="sm" onClick={() => setPaying([slip])}>{t('Mark as paid')}</Btn>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {open && (
        <PayslipModal
          slip={open}
          canEdit={draft && (user?.role === 'Owner' || String(open.userId) !== String(user?.id || user?._id))}
          onClose={() => setOpenId(null)}
          onSaved={() => reload()}
        />
      )}
      {paying && <PayModal period={period} slips={paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); reload(); }} />}
      <ConfirmDialog
        open={approving} loading={saving} onClose={() => setApproving(false)} onConfirm={approve}
        title={t('Approve payroll for {month}', { month: monthName(period) })}
        message={`${filtered ? `${t('This approves all {count} payslips of the month, not only the ones shown.', { count: slips.length })} ` : ''}${t('The payslips are locked and shown to staff. They cannot be changed afterwards.')}`}
        confirmLabel={t('Approve')}
      />
    </>
  );
}

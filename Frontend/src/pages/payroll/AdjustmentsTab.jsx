import { useCallback, useState } from 'react';
import { Plus } from 'lucide-react';
import { Btn, Card, EmptyState, MenuSelect, Modal, Select, Table } from '../../components/ui';
import { createPayrollAdjustment, getPayrollAdjustments, getPayrollStaff, voidPayrollAdjustment } from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { pickValue, tdStyle, useMoney } from '../retail/retailShared';
import { FormActions, StatusPill, formStyle, statusLabel, useLoad, usePayDates, useSave, Input } from './payrollShared';
import { NoMatches, roleOptions, useFilters } from './useFilters';

function AdjustmentForm({ period, onSaved, onCancel }) {
  const { t } = useI18n();
  const { monthName } = usePayDates();
  const { data } = useLoad(getPayrollStaff);
  const { saving, save } = useSave();
  const [form, setForm] = useState({ userId: '', kind: 'bonus', amount: '', reason: '' });
  const submit = async (e) => {
    e.preventDefault();
    const body = { ...form, period, amount: Number(form.amount) };
    if (await save(() => createPayrollAdjustment(body), t('Added to {month}', { month: monthName(period) }))) onSaved();
  };
  const people = (data?.staff || []).filter((person) => !person.disabled && person.profile);
  return (
    <form onSubmit={submit} style={formStyle}>
      <Select fieldStyle={{ marginBottom: 0 }}
        label={t('Staff member')} value={form.userId} onChange={(e) => setForm({ ...form, userId: pickValue(e) })}
        options={people.map((person) => ({ value: person._id, label: `${person.name} (${t(person.role)})` }))}
      />
      <MenuSelect
        aria-label={t('Type')} value={form.kind} onChange={(e) => setForm({ ...form, kind: pickValue(e) })}
        options={[{ value: 'bonus', label: t('Bonus') }, { value: 'deduction', label: t('Deduction') }]}
      />
      <Input label={t('Amount (EGP)')} type="number" min="0.01" step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
      <Input label={t('Reason')} required minLength={3} maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      <FormActions saving={saving} disabled={!form.userId} onCancel={onCancel} />
    </form>
  );
}

/** One-off bonuses and deductions of a month. */
export default function AdjustmentsTab({ period }) {
  const { t } = useI18n();
  const money = useMoney();
  const load = useCallback(() => getPayrollAdjustments(period), [period]);
  const { data, loading, reload } = useLoad(load);
  const { saving, save } = useSave();
  const [adding, setAdding] = useState(false);
  const items = data?.items || [];
  const authors = [...new Map(items.filter((item) => item.createdBy).map((item) => [item.createdBy._id, item.createdBy.name]))].map(([value, label]) => ({ value, label }));
  const { shown, bar } = useFilters(items, [
    { key: 'name', search: true, text: (item) => item.userName },
    { key: 'role', all: t('All roles'), options: roleOptions(items.map((item) => item.userRole), t), match: (item, role) => item.userRole === role },
    { key: 'kind', all: t('Bonuses & deductions'), options: [{ value: 'bonus', label: t('Bonuses') }, { value: 'deduction', label: t('Deductions') }], match: (item, kind) => item.kind === kind },
    { key: 'status', all: t('All statuses'), options: ['pending', 'applied', 'void'].map((s) => ({ value: s, label: t(statusLabel(s)) })), match: (item, status) => item.status === status },
    { key: 'author', all: t('Added by anyone'), options: authors, match: (item, id) => item.createdBy?._id === id },
  ]);
  const title = t('Add bonus or deduction');
  const act = async (request, message) => { if (await save(request, message)) reload(); };
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
        <Btn size="sm" onClick={() => setAdding(true)}><Plus size={14} /> {title}</Btn>
      </div>
      {bar}
      <Card noPad>
        {!loading && !items.length ? <EmptyState message={t('No bonuses or deductions this month')} /> : !loading && !shown.length ? <NoMatches /> : (
          <Table loading={loading} headers={[t('Name'), t('Reason'), t('Amount'), t('Added by'), t('Status'), ' ']}>
            {shown.map((item) => (
              <tr key={item._id} style={{ opacity: item.status === 'void' ? 0.55 : 1 }}>
                <td style={{ ...tdStyle, fontWeight: 600, color: 'var(--t1)' }}>{item.userName}</td>
                <td style={tdStyle}>{item.reason}</td>
                <td style={{ ...tdStyle, color: item.kind === 'deduction' ? 'var(--red)' : undefined }}>{item.kind === 'deduction' ? '− ' : ''}{money(item.amount)}</td>
                <td style={tdStyle}>{item.createdBy?.name || '—'}</td>
                <td style={tdStyle}><StatusPill status={item.status} /></td>
                <td style={{ ...tdStyle, textAlign: 'end', whiteSpace: 'nowrap' }}>
                  {item.status === 'pending' && (
                    <Btn size="sm" variant="ghost" disabled={saving} onClick={() => act(() => voidPayrollAdjustment(item._id), t('Cancelled'))}>{t('Remove')}</Btn>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={adding} onClose={() => setAdding(false)} title={title}>
        <AdjustmentForm period={period} onCancel={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />
      </Modal>
    </>
  );
}

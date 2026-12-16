import { useCallback, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Btn, Card, Checkbox, ConfirmDialog, EmptyState, Modal, Switch, Table } from '../../components/ui';
import { deletePayrollSetting, getPayrollSettings, getPayrollStaff, savePayrollSetting } from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { tr } from '../../i18n/translate';
import { assignableRolesFor } from '../../lib/roles';
import { pickValue, tdStyle, useMoney } from '../retail/retailShared';
import { FormActions, LabeledMenu, METRICS, formStyle, labelStyle, metricLabel, rewardText, rowStyle, useLoad, usePayDates, useSave, Input } from './payrollShared';
import { NoMatches, roleOptions, useFilters } from './useFilters';

const ROLES = assignableRolesFor('Owner');
const checkGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 150px), 1fr))', gap: '10px 12px' };
const hintStyle = { margin: 0, fontSize: 12, color: 'var(--t4)' };

/** List, filter, add, edit and delete one kind of setting. `Form` gets {item, saving, onSubmit(body), onCancel}. */
function SettingList({ kind, addLabel, emptyText, headers, cells, Form, filters = [] }) {
  const { t } = useI18n();
  const load = useCallback(() => getPayrollSettings(kind), [kind]);
  const { data, loading, reload } = useLoad(load);
  const { saving, save } = useSave();
  const [editing, setEditing] = useState(null); // null | 'new' | item
  const [removing, setRemoving] = useState(null);
  const items = data?.items || [];
  const { shown, bar } = useFilters(items, [{ key: 'name', search: true, text: (row) => row.name }, ...filters]);
  const item = editing === 'new' ? null : editing;
  const submit = async (body) => {
    if (await save(() => savePayrollSetting(kind, item?._id, body), t('Saved'))) { setEditing(null); reload(); }
  };
  const remove = async () => {
    const ok = await save(() => deletePayrollSetting(kind, removing._id), t('Deleted'));
    setRemoving(null);
    if (ok) reload();
  };
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
        <Btn size="sm" onClick={() => setEditing('new')}><Plus size={14} /> {addLabel}</Btn>
      </div>
      {bar}
      <Card noPad>
        {!loading && !items.length ? <EmptyState message={emptyText} /> : !loading && !shown.length ? <NoMatches /> : (
          <Table loading={loading} headers={[t('Name'), ...headers, ' ']}>
            {shown.map((row) => (
              <tr key={row._id}>
                <td style={{ ...tdStyle, fontWeight: 600, color: 'var(--t1)' }}>{row.name}</td>
                {cells(row).map((cell, i) => <td key={headers[i]} style={tdStyle}>{cell}</td>)}
                <td style={{ ...tdStyle, textAlign: 'end', whiteSpace: 'nowrap' }}>
                  <Btn variant="ghost" size="sm" onClick={() => setEditing(row)}>{t('Edit')}</Btn>
                  <Btn variant="ghost" size="sm" onClick={() => setRemoving(row)}>{t('Delete')}</Btn>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={item ? item.name : addLabel} size="lg">
        {editing && <Form item={item} saving={saving} onSubmit={submit} onCancel={() => setEditing(null)} />}
      </Modal>
      <ConfirmDialog
        open={Boolean(removing)} loading={saving} danger onClose={() => setRemoving(null)} onConfirm={remove}
        title={t('Delete {name}?', { name: removing?.name || '' })}
        message={t('Approved payslips keep their numbers.')}
        confirmLabel={t('Delete')}
      />
    </>
  );
}

/** Rows of two numbers, e.g. "from 95% pays 2%". */
function TierRows({ rows, onChange, fields, lockFirst = false }) {
  const { t } = useI18n();
  const set = (i, key, value) => onChange(rows.map((row, n) => (n === i ? { ...row, [key]: value } : row)));
  return (
    <div style={formStyle}>
      {rows.map((row, i) => (
        <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
          {fields.map(([key, text], column) => (
            <div key={key} style={{ flex: 1 }}>
              <Input
                label={text} type="number" min="0" step="any" required value={row[key]}
                disabled={lockFirst && i === 0 && column === 0}
                onChange={(e) => set(i, key, e.target.value)}
              />
            </div>
          ))}
          <Btn variant="ghost" title={t('Remove')} disabled={rows.length === 1 || (lockFirst && i === 0)} onClick={() => onChange(rows.filter((_, n) => n !== i))}><Trash2 size={14} /></Btn>
        </div>
      ))}
      <div><Btn variant="outline" size="sm" onClick={() => onChange([...rows, Object.fromEntries(fields.map(([key]) => [key, '']))])}><Plus size={14} /> {t('Add tier')}</Btn></div>
    </div>
  );
}

/** Numbers typed into tier rows, lowest first as the server expects. */
const numericRows = (rows, sortKey) => rows
  .map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)])))
  .sort((a, b) => a[sortKey] - b[sortKey]);

const translated = (items, t) => items.map((option) => ({ value: option.value, label: t(option.label) }));

function CommissionPlanForm({ item, saving, onSubmit, onCancel }) {
  const { t } = useI18n();
  const [name, setName] = useState(item?.name || '');
  const [tiers, setTiers] = useState(item?.tiers || [{ minAchievementPct: 0, ratePct: '' }]);
  return (
    <form style={formStyle} onSubmit={(e) => { e.preventDefault(); onSubmit({ name, tiers: numericRows(tiers, 'minAchievementPct') }); }}>
      <Input label={t('Name')} required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      <p style={hintStyle}>{t('The tier reached by the month’s sales target sets one rate, paid on all net sales of the month.')}</p>
      <TierRows rows={tiers} onChange={setTiers} lockFirst fields={[['minAchievementPct', t('From % of target')], ['ratePct', t('Commission %')]]} />
      <FormActions saving={saving} onCancel={onCancel} />
    </form>
  );
}

export function CommissionPlansTab() {
  const { t } = useI18n();
  return (
    <SettingList
      kind="commission-plans" addLabel={t('Add commission plan')} emptyText={t('No commission plans yet')}
      headers={[t('Tiers')]} Form={CommissionPlanForm}
      cells={(plan) => [plan.tiers.map((tier) => t('from {pct}%: {rate}%', { pct: tier.minAchievementPct, rate: tier.ratePct })).join(' · ')]}
    />
  );
}

const REWARDS = [
  { value: 'amount', label: tr('Fixed amount (EGP)') },
  { value: 'percent_of_base', label: tr('Percent of base salary') },
  { value: 'percent_of_metric', label: tr('Percent of net sales') },
];

function BonusRuleForm({ item, saving, onSubmit, onCancel }) {
  const { t } = useI18n();
  const { data: staffData } = useLoad(getPayrollStaff);
  const [form, setForm] = useState({
    name: item?.name || '',
    roles: item?.appliesTo.roles || [],
    userIds: item?.appliesTo.userIds || [],
    metric: item?.metric || 'sales_achievement_pct',
    operator: item?.operator || '>=',
    threshold: String(item?.threshold ?? ''),
    rewardType: item?.reward.type || 'amount',
    rewardValue: String(item?.reward.value ?? ''),
    periodType: item?.period.type || 'monthly',
    startDate: item?.period.startDate || '',
    endDate: item?.period.endDate || '',
    active: item?.active ?? true,
  });
  const set = (field) => (e) => setForm({ ...form, [field]: pickValue(e) });
  const toggle = (field, value) => setForm({ ...form, [field]: form[field].includes(value) ? form[field].filter((v) => v !== value) : [...form[field], value] });
  const rewards = REWARDS.filter((reward) => reward.value !== 'percent_of_metric' || form.metric === 'net_sales');
  const rewardType = rewards.some((reward) => reward.value === form.rewardType) ? form.rewardType : 'amount';
  const custom = form.periodType === 'custom';
  const submit = (e) => {
    e.preventDefault();
    onSubmit({
      name: form.name,
      appliesTo: { roles: form.roles, userIds: form.userIds },
      metric: form.metric,
      operator: form.operator,
      threshold: Number(form.threshold),
      reward: { type: rewardType, value: Number(form.rewardValue) },
      period: { type: form.periodType, startDate: custom ? form.startDate : null, endDate: custom ? form.endDate : null },
      active: form.active,
    });
  };
  return (
    <form onSubmit={submit} style={formStyle}>
      <Input label={t('Name')} required maxLength={120} value={form.name} onChange={set('name')} />
      <div>
        <div style={labelStyle}>{t('Who can earn it')}</div>
        <div style={checkGrid}>
          {ROLES.map((role) => <Checkbox key={role} id={`bonus-role-${role}`} label={t(role)} checked={form.roles.includes(role)} onChange={() => toggle('roles', role)} />)}
        </div>
      </div>
      <div>
        <div style={labelStyle}>{t('Or specific people')}</div>
        <div style={{ ...checkGrid, maxHeight: 130, overflowY: 'auto', padding: 12, border: '1px solid var(--border)', borderRadius: 8 }}>
          {(staffData?.staff || []).filter((person) => !person.disabled).map((person) => (
            <Checkbox key={person._id} id={`bonus-user-${person._id}`} label={person.name} checked={form.userIds.includes(person._id)} onChange={() => toggle('userIds', person._id)} />
          ))}
        </div>
      </div>
      <div style={rowStyle}>
        <LabeledMenu label={t('When')} value={form.metric} onChange={set('metric')} options={translated(METRICS, t)} />
        <LabeledMenu
          label={t('Is')} value={form.operator} onChange={set('operator')}
          options={[{ value: '>=', label: t('at least') }, { value: '>', label: t('more than') }, { value: '=', label: t('exactly') }]}
        />
        <Input label={t('Number')} type="number" min="0" step="any" required value={form.threshold} onChange={set('threshold')} />
      </div>
      <div style={rowStyle}>
        <LabeledMenu label={t('Pay')} value={rewardType} onChange={set('rewardType')} options={translated(rewards, t)} />
        <Input label={rewardType === 'amount' ? t('Amount (EGP)') : t('Percent')} type="number" min="0" max={rewardType === 'amount' ? undefined : '100'} step="any" required value={form.rewardValue} onChange={set('rewardValue')} />
        <LabeledMenu
          label={t('Period')} value={form.periodType} onChange={set('periodType')}
          options={[{ value: 'monthly', label: t('Every month') }, { value: 'custom', label: t('Once, between two dates') }]}
        />
      </div>
      {custom && (
        <>
          <div style={rowStyle}>
            <Input label={t('From')} type="date" required value={form.startDate} onChange={set('startDate')} />
            <Input label={t('To')} type="date" required value={form.endDate} onChange={set('endDate')} />
          </div>
          <p style={hintStyle}>{t('Paid once, with the month of the end date.')}</p>
        </>
      )}
      <Switch label={t('Active')} checked={form.active} onChange={(active) => setForm({ ...form, active })} />
      <FormActions saving={saving} disabled={!(form.roles.length + form.userIds.length)} onCancel={onCancel} />
    </form>
  );
}

export function BonusRulesTab() {
  const { t } = useI18n();
  const money = useMoney();
  const { dayName } = usePayDates();
  return (
    <SettingList
      kind="bonus-rules" addLabel={t('Add bonus rule')} emptyText={t('No bonus rules yet')}
      headers={[t('For'), t('When'), t('Pays'), t('Period'), t('Status')]} Form={BonusRuleForm}
      filters={[
        { key: 'role', all: t('All roles'), options: roleOptions(ROLES, t), match: (rule, role) => rule.appliesTo.roles.includes(role) },
        { key: 'metric', all: t('All conditions'), options: translated(METRICS, t), match: (rule, metric) => rule.metric === metric },
        { key: 'reward', all: t('All rewards'), options: translated(REWARDS, t), match: (rule, type) => rule.reward.type === type },
        { key: 'period', all: t('All periods'), options: [{ value: 'monthly', label: t('Every month') }, { value: 'custom', label: t('Once, between two dates') }], match: (rule, type) => rule.period.type === type },
        { key: 'status', all: t('All statuses'), options: [{ value: 'active', label: t('Active') }, { value: 'inactive', label: t('Inactive') }], match: (rule, value) => rule.active === (value === 'active') },
      ]}
      cells={(rule) => [
        [...rule.appliesTo.roles.map((role) => t(role)), ...(rule.appliesTo.userIds.length ? [t('{count} people', { count: rule.appliesTo.userIds.length })] : [])].join(', '),
        `${metricLabel(rule.metric, t)} ${rule.operator} ${rule.threshold}`,
        rewardText(rule.reward, t, money),
        rule.period.type === 'custom' ? t('{start} to {end}', { start: dayName(rule.period.startDate), end: dayName(rule.period.endDate) }) : t('Every month'),
        rule.active ? t('Active') : t('Inactive'),
      ]}
    />
  );
}

const LATE = [
  { value: 'per_incident', label: tr('A fixed amount each time') },
  { value: 'per_minute', label: tr('An amount per late minute') },
  { value: 'tiered', label: tr('By how late they are') },
];
const ABSENCE = [
  { value: 'day_rate', label: tr('One day of base salary') },
  { value: 'fixed', label: tr('A fixed amount per day') },
];

function AttendancePolicyForm({ item, saving, onSubmit, onCancel }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: item?.name || '',
    latePenalty: item?.latePenalty || 'per_incident',
    lateAmount: String(item?.lateAmount ?? ''),
    lateTiers: item?.lateTiers?.length ? item.lateTiers : [{ fromMinutes: '', amount: '' }],
    freeLateIncidents: String(item?.freeLateIncidents ?? 0),
    absencePenalty: item?.absencePenalty || 'day_rate',
    absenceAmount: String(item?.absenceAmount ?? ''),
  });
  const set = (field) => (e) => setForm({ ...form, [field]: pickValue(e) });
  const tiered = form.latePenalty === 'tiered';
  const fixed = form.absencePenalty === 'fixed';
  const submit = (e) => {
    e.preventDefault();
    onSubmit({
      name: form.name,
      latePenalty: form.latePenalty,
      lateAmount: tiered ? 0 : Number(form.lateAmount),
      lateTiers: tiered ? numericRows(form.lateTiers, 'fromMinutes') : [],
      freeLateIncidents: Number(form.freeLateIncidents),
      absencePenalty: form.absencePenalty,
      absenceAmount: fixed ? Number(form.absenceAmount) : 0,
    });
  };
  return (
    <form onSubmit={submit} style={formStyle}>
      <Input label={t('Name')} required maxLength={120} value={form.name} onChange={set('name')} />
      <LabeledMenu label={t('Deduct for lateness')} value={form.latePenalty} onChange={set('latePenalty')} options={translated(LATE, t)} />
      {tiered
        ? <TierRows rows={form.lateTiers} onChange={(lateTiers) => setForm({ ...form, lateTiers })} fields={[['fromMinutes', t('From minutes late')], ['amount', t('Amount (EGP)')]]} />
        : <Input label={t('Amount (EGP)')} type="number" min="0" step="0.01" required value={form.lateAmount} onChange={set('lateAmount')} />}
      <Input label={t('Free late arrivals per month')} type="number" min="0" max="31" step="1" required value={form.freeLateIncidents} onChange={set('freeLateIncidents')} />
      <LabeledMenu label={t('Deduct for an absent day')} value={form.absencePenalty} onChange={set('absencePenalty')} options={translated(ABSENCE, t)} />
      {fixed && <Input label={t('Amount per absent day (EGP)')} type="number" min="0" step="0.01" required value={form.absenceAmount} onChange={set('absenceAmount')} />}
      <FormActions saving={saving} onCancel={onCancel} />
    </form>
  );
}

export function AttendancePoliciesTab() {
  const { t } = useI18n();
  const money = useMoney();
  const late = (policy) => {
    if (policy.latePenalty === 'tiered') return policy.lateTiers.map((tier) => t('from {minutes} min: {amount}', { minutes: tier.fromMinutes, amount: money(tier.amount) })).join(' · ');
    return policy.latePenalty === 'per_minute' ? t('{amount} per minute', { amount: money(policy.lateAmount) }) : t('{amount} each time', { amount: money(policy.lateAmount) });
  };
  return (
    <SettingList
      kind="attendance-policies" addLabel={t('Add rules')} emptyText={t('No late or absence rules yet')}
      headers={[t('Lateness'), t('Free late arrivals per month'), t('Absence')]} Form={AttendancePolicyForm}
      filters={[
        { key: 'late', all: t('All lateness rules'), options: translated(LATE, t), match: (policy, type) => policy.latePenalty === type },
        { key: 'absence', all: t('All absence rules'), options: translated(ABSENCE, t), match: (policy, type) => policy.absencePenalty === type },
      ]}
      cells={(policy) => [late(policy), policy.freeLateIncidents, policy.absencePenalty === 'fixed' ? t('{amount} per day', { amount: money(policy.absenceAmount) }) : t('One day of base salary')]}
    />
  );
}

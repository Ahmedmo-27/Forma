import { useCallback, useState } from 'react';
import { Btn, Card, Modal, Table } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import { getPayProfile, getPayrollSettings, getPayrollStaff, savePayProfile } from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { pickValue, tdStyle, useMoney } from '../retail/retailShared';
import { FormActions, LabeledMenu, currentPeriod, formStyle, numberOrNull, rowStyle, useLoad, usePayDates, useSave, Input } from './payrollShared';
import { NoMatches, roleOptions, useFilters } from './useFilters';

const SELLERS = ['Sales', 'Sales Manager', 'General Manager'];
const COACHES = ['Coach', 'Head Coach'];
const NONE = 'none';

function SalaryForm({ person, plans, policies, onSaved, onCancel }) {
  const { t } = useI18n();
  const money = useMoney();
  const { dayName, monthName } = usePayDates();
  const { hasFeature } = useTenant();
  const { saving, save } = useSave();
  const load = useCallback(() => getPayProfile(person._id), [person._id]);
  const { data } = useLoad(load);
  const current = person.profile;
  const [form, setForm] = useState({
    baseSalary: String(current?.baseSalary ?? ''),
    commissionPlanId: current?.commissionPlanId || NONE,
    ptGymCutPercent: String(current?.ptGymCutPercent ?? ''),
    attendancePolicyId: current?.attendancePolicyId || NONE,
    effectiveFrom: `${currentPeriod()}-01`,
  });
  const set = (field) => (e) => setForm({ ...form, [field]: pickValue(e) });
  const idOrNull = (value) => (value === NONE ? null : value);
  const submit = async (e) => {
    e.preventDefault();
    const body = {
      baseSalary: Number(form.baseSalary),
      commissionPlanId: idOrNull(form.commissionPlanId),
      ptGymCutPercent: numberOrNull(form.ptGymCutPercent),
      attendancePolicyId: idOrNull(form.attendancePolicyId),
      effectiveFrom: form.effectiveFrom,
    };
    if (await save(() => savePayProfile(person._id, body), t('Salary saved'))) onSaved();
  };
  const choices = (items) => [{ value: NONE, label: t('None') }, ...items.map((item) => ({ value: item._id, label: item.name }))];
  return (
    <form onSubmit={submit} style={formStyle}>
      <div style={rowStyle}>
        <Input label={t('Base salary per month (EGP)')} type="number" min="0" step="0.01" required value={form.baseSalary} onChange={set('baseSalary')} />
        <Input label={t('From date')} type="date" required value={form.effectiveFrom} onChange={set('effectiveFrom')} />
      </div>
      <p style={{ margin: 0, fontSize: 12, color: 'var(--t4)' }}>
        {t('A new date keeps the old salary for the days before it. When someone leaves, set the base salary to 0 from the day after their last day.')}
      </p>
      {(SELLERS.includes(person.role) || current?.commissionPlanId) && (
        <LabeledMenu label={t('Commission plan')} value={form.commissionPlanId} onChange={set('commissionPlanId')} options={choices(plans)} />
      )}
      {(COACHES.includes(person.role) || current?.ptGymCutPercent != null) && (
        <Input
          label={t('Gym cut of each PT session (%)')} hint={t('The coach is paid the rest of the session price. Leave empty to pay nothing for PT.')}
          type="number" min="0" max="100" step="0.5" value={form.ptGymCutPercent} onChange={set('ptGymCutPercent')}
        />
      )}
      {hasFeature('staff_attendance') && (
        <LabeledMenu label={t('Late & absence rules')} value={form.attendancePolicyId} onChange={set('attendancePolicyId')} options={choices(policies)} />
      )}
      {data?.versions.length > 0 && (
        <div style={{ fontSize: 12, color: 'var(--t3)' }}>
          <strong style={{ color: 'var(--t2)' }}>{t('Salary history')}</strong>
          {data.versions.map((version) => (
            <div key={version._id} style={{ marginTop: 4 }}>
              {t('From {date}: {amount}', { date: `${dayName(version.effectiveFrom)} (${monthName(version.effectiveFrom.slice(0, 7))})`, amount: money(version.baseSalary) })}
            </div>
          ))}
        </div>
      )}
      <FormActions saving={saving} onCancel={onCancel} />
    </form>
  );
}

export default function SalariesTab() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { hasFeature } = useTenant();
  const money = useMoney();
  const load = useCallback(async () => {
    const [staff, plans, policies] = await Promise.all([
      getPayrollStaff(), getPayrollSettings('commission-plans'), getPayrollSettings('attendance-policies'),
    ]);
    return { data: { staff: staff.data.staff, plans: plans.data.items, policies: policies.data.items } };
  }, []);
  const { data, loading, reload } = useLoad(load);
  const [editing, setEditing] = useState(null);
  const nameOf = (items, id) => items.find((item) => item._id === id)?.name || '—';
  const mayEdit = (person) => user?.role === 'Owner' || String(person._id) !== String(user?.id || user?._id);
  const staff = data?.staff || [];
  const named = (items) => [{ value: NONE, label: t('None') }, ...(items || []).map((item) => ({ value: item._id, label: item.name }))];
  const { shown, bar } = useFilters(staff, [
    { key: 'name', search: true, text: (person) => person.name },
    { key: 'role', all: t('All roles'), options: roleOptions(staff.map((person) => person.role), t), match: (person, role) => person.role === role },
    { key: 'salary', all: t('With or without salary'), options: [{ value: 'set', label: t('Salary set') }, { value: 'missing', label: t('Salary not set') }], match: (person, value) => Boolean(person.profile) === (value === 'set') },
    { key: 'plan', all: t('All commission plans'), options: named(data?.plans), match: (person, id) => (person.profile?.commissionPlanId || NONE) === id },
    ...(hasFeature('staff_attendance') ? [{ key: 'policy', all: t('All late & absence rules'), options: named(data?.policies), match: (person, id) => (person.profile?.attendancePolicyId || NONE) === id }] : []),
    { key: 'account', all: t('Active and disabled'), options: [{ value: 'active', label: t('Active') }, { value: 'disabled', label: t('Disabled') }], match: (person, value) => Boolean(person.disabled) === (value === 'disabled') },
  ]);
  return (
    <>
    {bar}
    <Card noPad>
      {!loading && staff.length > 0 && !shown.length ? <NoMatches /> : <Table
        loading={loading}
        headers={[t('Name'), t('Base salary'), t('Commission plan'), t('Gym cut of PT'), ...(hasFeature('staff_attendance') ? [t('Late & absence rules')] : []), ' ']}
      >
        {shown.map((person) => (
          <tr key={person._id} style={{ opacity: person.disabled ? 0.55 : 1 }}>
            <td style={tdStyle}>
              <div style={{ fontWeight: 600, color: 'var(--t1)' }}>{person.name}</div>
              <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t(person.role)}</div>
            </td>
            <td style={tdStyle}>{person.profile ? money(person.profile.baseSalary) : <span style={{ color: 'var(--amber)' }}>{t('Not set')}</span>}</td>
            <td style={tdStyle}>{nameOf(data.plans, person.profile?.commissionPlanId)}</td>
            <td style={tdStyle}>{person.profile?.ptGymCutPercent != null ? `${person.profile.ptGymCutPercent}%` : '—'}</td>
            {hasFeature('staff_attendance') && <td style={tdStyle}>{nameOf(data.policies, person.profile?.attendancePolicyId)}</td>}
            <td style={{ ...tdStyle, textAlign: 'end' }}>
              {mayEdit(person) && <Btn variant="ghost" size="sm" onClick={() => setEditing(person)}>{person.profile ? t('Edit') : t('Set salary')}</Btn>}
            </td>
          </tr>
        ))}
      </Table>}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing ? t('Salary: {name}', { name: editing.name }) : ''}>
        {editing && (
          <SalaryForm person={editing} plans={data.plans} policies={data.policies} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
        )}
      </Modal>
    </Card>
    </>
  );
}

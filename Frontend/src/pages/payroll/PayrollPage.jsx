import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Layout from '../../components/Layout';
import { PageHeader, Tabs } from '../../components/ui';
import usePageTitle from '../../hooks/usePageTitle';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import { hasAccess } from '../../lib/access';
import { useI18n } from '../../i18n/useI18n';
import { MonthPicker, currentPeriod } from './payrollShared';
import RunTab from './RunTab';
import AdjustmentsTab from './AdjustmentsTab';
import SalariesTab from './SalariesTab';
import { AttendancePoliciesTab, BonusRulesTab, CommissionPlansTab } from './SettingsTabs';

const MONTHLY = ['run', 'adjustments'];

/** Payroll for managers. Team leads (payroll_team only) manage the pay of their own team. */
export default function PayrollPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { hasFeature } = useTenant();
  const canManage = hasAccess(user, 'payroll');
  const [params, setParams] = useSearchParams();
  const [period, setPeriod] = useState(currentPeriod);
  usePageTitle(t('Payroll'));

  const tabs = [
    { id: 'run', label: t('Payslips') },
    { id: 'adjustments', label: t('Bonuses & deductions') },
    { id: 'salaries', label: t('Salaries') },
    ...(canManage ? [
      { id: 'commission-plans', label: t('Commission plans') },
      { id: 'bonus-rules', label: t('Bonus rules') },
      ...(hasFeature('staff_attendance') ? [{ id: 'attendance-policies', label: t('Late & absence rules') }] : []),
    ] : []),
  ];
  const tab = tabs.some((item) => item.id === params.get('tab')) ? params.get('tab') : 'run';

  return (
    <Layout>
      <PageHeader title={t('Payroll')} backTo="/management" backLabel={t('Management')}>
        {MONTHLY.includes(tab) && <MonthPicker period={period} onChange={setPeriod} />}
      </PageHeader>
      <div className="page-wrap" style={{ paddingTop: 20, paddingBottom: 40 }}>
        <Tabs tabs={tabs} active={tab} onChange={(id) => setParams({ tab: id }, { replace: true })} />
        {tab === 'run' && <RunTab period={period} canManage={canManage} />}
        {tab === 'adjustments' && <AdjustmentsTab period={period} />}
        {tab === 'salaries' && <SalariesTab />}
        {tab === 'commission-plans' && <CommissionPlansTab />}
        {tab === 'bonus-rules' && <BonusRulesTab />}
        {tab === 'attendance-policies' && <AttendancePoliciesTab />}
      </div>
    </Layout>
  );
}

import { useCallback, useState } from 'react';
import { Banknote, Clock } from 'lucide-react';
import Layout from '../../components/Layout';
import { Btn, Card, CardHeader, EmptyState, Modal, PageHeader, Spinner, fmtTime } from '../../components/ui';
import usePageTitle from '../../hooks/usePageTitle';
import { useTenant } from '../../context/TenantContext';
import { clockIn, clockOut, getMyAttendance, getMyPay } from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { paymentMethodLabel } from '../../lib/paymentMethods';
import { useMoney } from '../retail/retailShared';
import { EstimateCard } from './PayEstimate';
import { PayslipLines, StatusPill, useLoad, usePayDates, useSave } from './payrollShared';

function ClockCard() {
  const { t } = useI18n();
  const { data, loading, reload } = useLoad(getMyAttendance);
  const { saving, save } = useSave();
  if (loading || !data) return null;
  const { record, open, shift, today } = data;
  const todayShift = shift?.days.find((day) => day.weekday === new Date(`${today}T12:00:00Z`).getUTCDay());
  const act = async (request, message) => { if (await save(request, message)) reload(); };
  return (
    <Card style={{ marginBottom: 16 }}>
      <CardHeader
        title={t('Today')}
        sub={todayShift ? t('Your shift: {start} to {end}', { start: todayShift.start, end: todayShift.end }) : t('No shift today')}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        {record && <StatusPill status={record.status} />}
        {open && <span style={{ fontSize: 13, color: 'var(--t2)' }}>{t('In since {time}', { time: fmtTime(open.clockIn) })}</span>}
        {record?.clockOut && <span style={{ fontSize: 13, color: 'var(--t2)' }}>{t('{start} to {end}', { start: fmtTime(record.clockIn), end: fmtTime(record.clockOut) })}</span>}
        {open
          ? <Btn disabled={saving} onClick={() => act(clockOut, t('Clocked out'))}><Clock size={14} /> {t('Clock out')}</Btn>
          : !record && <Btn disabled={saving} onClick={() => act(clockIn, t('Clocked in'))}><Clock size={14} /> {t('Clock in')}</Btn>}
      </div>
    </Card>
  );
}

function MyPayslips() {
  const { t } = useI18n();
  const money = useMoney();
  const { monthName } = usePayDates();
  const { data, loading } = useLoad(getMyPay);
  const [openSlip, setOpenSlip] = useState(null);
  const close = useCallback(() => setOpenSlip(null), []);
  if (loading) return <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner size="lg" /></div>;
  if (!data) return null;
  if (!data.estimate && !data.payslips.length) {
    return <EmptyState icon={Banknote} message={t('No salary is set for you yet')} sub={t('Your payslips will show here.')} />;
  }
  return (
    <>
      {data.estimate && <EstimateCard estimate={data.estimate} />}
      {data.payslips.length > 0 && (
        <Card>
          <CardHeader title={t('Payslips')} />
          {data.payslips.map((slip) => (
            <button
              key={slip._id}
              type="button"
              onClick={() => setOpenSlip(slip)}
              style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '12px 0', background: 'none', border: 'none', borderBottom: '1px solid var(--border)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, color: 'var(--t1)', textAlign: 'start' }}
            >
              <span style={{ fontWeight: 600 }}>{monthName(slip.period)}</span>
              <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}><StatusPill status={slip.status} /><strong>{money(slip.net)}</strong></span>
            </button>
          ))}
        </Card>
      )}
      <Modal open={Boolean(openSlip)} onClose={close} title={openSlip ? monthName(openSlip.period) : ''}>
        {openSlip && <PayslipLines slip={openSlip} />}
        {openSlip?.status === 'paid' && (
          <p style={{ fontSize: 12, color: 'var(--t3)', marginTop: 12 }}>{t('Paid by {method}', { method: paymentMethodLabel(openSlip.paymentMethod, t) })}</p>
        )}
      </Modal>
    </>
  );
}

export default function MyPayPage() {
  const { t } = useI18n();
  const { hasFeature } = useTenant();
  usePageTitle(t('My Pay'));
  return (
    <Layout>
      <PageHeader title={t('My Pay')} />
      <div className="page-wrap" style={{ paddingTop: 20, paddingBottom: 40, maxWidth: 760 }}>
        {hasFeature('staff_attendance') && <ClockCard />}
        {hasFeature('payroll') && <MyPayslips />}
      </div>
    </Layout>
  );
}

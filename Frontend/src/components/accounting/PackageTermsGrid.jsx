import { Link } from 'react-router-dom';
import { CAIRO_ZONE } from '../ui';
import { useTenant } from '../../context/TenantContext';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { formatPaymentMethods, isOpenPaymentPlan } from '../../lib/paymentMethods';
import { packageDurationLabel } from '../../lib/packageDuration';
import { tr } from '../../i18n/translate';
import { formatPromotionLine, promotionsToForm } from '../PackagePromotionsEditor';

const PLAN_STATUS_LABEL = {
  active: tr('active'),
  overdue: tr('overdue'),
  settled: tr('settled'),
  waived: tr('waived'),
  cancelled: tr('cancelled'),
};

function DetailRow({ label, value }) {
  return (
    <div style={{ background: 'var(--card)', padding: '10px 14px' }}>
      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--t4)', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{value ?? '—'}</div>
    </div>
  );
}

function ExceptionFlag() {
  const { t } = useI18n();
  return (
    <span style={{
      display: 'inline-block', fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
      letterSpacing: '0.4px', background: 'var(--amber-bg)', color: 'var(--amber)',
      border: '1px solid var(--amber-bd)', padding: '2px 7px', borderRadius: 4,
    }}>
      {t('Exception')}
    </span>
  );
}

/**
 * Renders package terms from either a pending PackageExceptionRequest or a contract/subscription record.
 */
export default function PackageTermsGrid({ data, title, showEndDate = false }) {
  const { currency = 'EGP' } = useTenant() || {};
  const { t } = useI18n();
  const { fmtNumber, fmtDate: formatDay } = useFormat();
  if (!data) return null;

  const fmtDate = (value) => formatDay(value, {
    timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric',
  });

  // Numbers are localized; string values pass through unchanged.
  const num = (value) => (typeof value === 'number' ? fmtNumber(value) : value);

  // Prefer purchase-time snapshot so catalog edits never rewrite payment history
  const snap = data.packageSnapshot;
  const hasException = data.hasException ?? snap?.hasException ?? data.package?.hasException;
  const pkg = snap ?? data.package ?? data;
  const name = data.name ?? pkg?.name;
  const activityType = data.activityType ?? pkg?.activityType;
  const categoryId = data.categoryId ?? pkg?.categoryId;
  const categoryName = categoryId?.name || data.categoryName || null;
  const activityLabel = activityType === 'sessions' && categoryName
    ? `${t('sessions')} · ${categoryName}`
    : (activityType ? t(activityType) : activityType);
  const duration = data.duration ?? pkg?.duration;
  const accessType = data.accessType ?? pkg?.accessType;
  const sessionLimit = data.sessionLimit ?? pkg?.sessionLimit;
  const price = data.price ?? pkg?.price;
  const pricePaid = data.pricePaid;
  const discountPercent = data.discountPercent;
  const freezeLimitDays = data.freezeLimitDays ?? pkg?.freezeLimitDays;
  const invitationLimit = data.invitationLimit ?? pkg?.invitationLimit;
  const renewalDiscountPercent = data.renewalDiscountPercent ?? pkg?.renewalDiscountPercent;
  const startDate = data.startDate;
  const endDate = data.endDate;
  const basePackageName = data.basePackage?.name;
  const plan = data.paymentPlan;
  const paymentMethodText = formatPaymentMethods(plan || { method: data.paymentMethod }, t);
  const planStatus = plan?.status
    ? (PLAN_STATUS_LABEL[plan.status] ? t(PLAN_STATUS_LABEL[plan.status]) : plan.status)
    : null;
  const depositAlreadySettled = plan?.mode === 'deposit'
    && ['settled', 'waived'].includes(plan.status);
  const planModeLabel = depositAlreadySettled || plan?.mode === 'full'
    ? t('Full payment')
    : plan?.mode === 'deposit'
      ? t('Deposit (settle later)')
      : plan?.mode === 'installments'
        ? t('Installments')
        : null;

  return (
    <div>
      {title && (
        <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
          {title}
        </p>
      )}
      {hasException && (
        <div style={{ marginBottom: 8 }}>
          <ExceptionFlag />
        </div>
      )}
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
        gap: 1, background: 'var(--border)', border: '1px solid var(--border)',
        borderRadius: 6, overflow: 'hidden',
      }}>
        <DetailRow label={t('Package Name')} value={name} />
        {basePackageName && <DetailRow label={t('Based On')} value={basePackageName} />}
        <DetailRow label={t('Activity')} value={activityLabel} />
        <DetailRow label={t('Duration')} value={packageDurationLabel(t, duration)} />
        <DetailRow
          label={t('Access Type')}
          value={accessType === 'sessions' ? t('Session-based') : t('Unlimited check-ins')}
        />
        {accessType === 'sessions' && (
          <DetailRow label={t('Session Limit')} value={sessionLimit ?? 0} />
        )}
        <DetailRow label={t('Price ({currency})', { currency })} value={num(price)} />
        <DetailRow label={t('Price Paid ({currency})', { currency })} value={num(pricePaid)} />
        <DetailRow label={t('Payment method')} value={paymentMethodText} />
        {planModeLabel && <DetailRow label={t('Payment plan')} value={planModeLabel} />}
        {planStatus && !depositAlreadySettled && plan?.mode !== 'full' && (
          <DetailRow label={t('Plan status')} value={planStatus} />
        )}
        {isOpenPaymentPlan(plan) && (
          <DetailRow
            label={t('Balance due')}
            value={num(plan.balanceDue ?? 0)}
          />
        )}
        {plan?.mode === 'deposit' && !depositAlreadySettled && plan?.deposit?.settleBy && (
          <DetailRow
            label={t('Expected 2nd deposit')}
            value={fmtDate(plan.deposit.settleBy)}
          />
        )}
        {plan?.mode === 'deposit' && plan?.status === 'overdue' && (
          <DetailRow label={t('Deposit status')} value={t('Late on 2nd deposit')} />
        )}
        <DetailRow label={t('Discount %')} value={discountPercent ? `${discountPercent}%` : '0%'} />
        <DetailRow label={t('Freeze Limit')} value={t('{count} days', { count: freezeLimitDays ?? 0 })} />
        <DetailRow label={t('Invitation Slots')} value={invitationLimit ?? 0} />
        <DetailRow label={t('Renewal Discount')} value={renewalDiscountPercent ? `${renewalDiscountPercent}%` : t('None')} />
        <DetailRow label={t('Start Date')} value={startDate ? fmtDate(startDate) : t('Today')} />
        {showEndDate && endDate && <DetailRow label={t('End Date')} value={fmtDate(endDate)} />}
        {(data.isShared || pkg?.isShared) && (
          <DetailRow
            label={t('Shared')}
            value={t('Yes — {count} members', {
              count: data.sharedMemberCount
                ?? pkg?.sharedMemberCount
                ?? (Array.isArray(data.sharedMembers) ? data.sharedMembers.length + 1 : 2),
            })}
          />
        )}
        {Array.isArray(data.sharedMembers) && data.sharedMembers.length > 0 && (
          <DetailRow
            label={t('Shared with')}
            value={
              <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {data.sharedMembers.map((person, index) => {
                  const id = person?.systemId ?? person?._id;
                  const name = person?.name ?? '—';
                  const role = person?.shareRole === 'primary'
                    ? ` (${t('Primary')})`
                    : person?.shareRole === 'secondary'
                      ? ` (${t('Secondary')})`
                      : '';
                  return (
                    <span key={String(person?._id || person?.systemId || index)}>
                      {id
                        ? (
                          <Link to={`/members/${id}`} style={{ color: 'var(--blue)', textDecoration: 'none' }}>
                            <bdi>{name}</bdi>
                          </Link>
                        )
                        : <bdi>{name}</bdi>}
                      {role}
                    </span>
                  );
                })}
              </span>
            }
          />
        )}
        {data.isRenewal != null && (
          <DetailRow label={t('Type')} value={data.isRenewal ? t('Renewal') : t('New subscription')} />
        )}
      </div>
      {(data.description ?? pkg?.description) && (
        <p style={{ fontSize: 12, color: 'var(--t2)', marginTop: 12 }}>
          <strong style={{ color: 'var(--t3)' }}>{t('Description:')}</strong> {data.description ?? pkg?.description}
        </p>
      )}
      {(() => {
        const promotions = promotionsToForm(data.promotions ?? pkg?.promotions);
        if (!promotions.length) return null;
        return (
          <div style={{ marginTop: 12 }}>
            <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>
              {t('Promotions')}
            </p>
            <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 13, color: 'var(--t1)', lineHeight: 1.5 }}>
              {promotions.map((line, index) => (
                <li key={`${line.type}-${line.refId || ''}-${index}`}>
                  {formatPromotionLine(line, t)}
                </li>
              ))}
            </ul>
          </div>
        );
      })()}
    </div>
  );
}

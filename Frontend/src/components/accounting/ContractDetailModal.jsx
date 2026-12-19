import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Modal, Btn, Badge, CAIRO_ZONE, Input, Select, Spinner, Alert, ConfirmDialog, toLocalDateString } from '../ui';
import SalesManagerSection from './SalesManagerSection';
import PackageTermsGrid from './PackageTermsGrid';
import PaymentPlanSettlementModal from '../PaymentPlanSettlementModal';
import { getSalesUsers, getSessionCategories, updateMemberSubscription, reviewMemberSubscription } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import { CONTRACT_REVIEW_ROLES as REVIEW_ROLES } from '../../lib/roles';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { formatPaymentMethods, isOpenPaymentPlan, paymentMethodLabel } from '../../lib/paymentMethods';
import { memberLookupId } from '../../lib/memberLookupId';
import { applyDiscountChange, discountAmountValue, applyRenewalDiscountChange, renewalDiscountAmountValue } from '../../lib/saleDiscount';
import {
  MAX_DURATION_MONTHS,
  durationToMonths,
  formatPackageDuration,
  isValidPackageDuration,
} from '../../lib/packageDuration';

const ACTIVITY_TYPES = ['gym', 'sessions'];
const EDIT_ROLES = new Set(['Owner', 'General Manager', 'Sales Manager']);
const SETTLE_ROLES = new Set(['Owner', 'General Manager', 'Sales Manager', 'Accountant']);

function contractReviewStatus(contract) {
  const status = contract?.reviewStatus;
  if (status === 'under_review' || status === 'accepted' || status === 'denied') return status;
  return 'accepted';
}

function DetailRow({ label, value }) {
  return (
    <div style={{ background: 'var(--card)', padding: '10px 14px' }}>
      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--t4)', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{value ?? '—'}</div>
    </div>
  );
}

function sourceLabel(t, source) {
  if (source === 'direct_assignment') return t('Direct Assignment');
  if (source === 'approved_request') return t('Approved Request');
  return t('Attributed sale');
}

function formFromContract(contract) {
  const pkg = contract?.packageSnapshot ?? contract?.package ?? {};
  const salesId = contract?.salesManager?._id ?? contract?.salesManager ?? '';
  const activityType = pkg.activityType === 'sessions' ? 'sessions' : 'gym';
  return {
    name: pkg.name ?? '',
    activityType,
    categoryId: activityType === 'sessions'
      ? String(pkg.categoryId?._id || pkg.categoryId || '')
      : '',
    duration: pkg.duration ?? '1 month',
    price: String(pkg.price ?? ''),
    freezeLimitDays: String(pkg.freezeLimitDays ?? 0),
    invitationLimit: String(pkg.invitationLimit ?? 0),
    renewalDiscountPercent: String(pkg.renewalDiscountPercent ?? 0),
    pricePaid: String(contract?.pricePaid ?? ''),
    discountPercent: String(contract?.discountPercent ?? 0),
    startDate: contract?.startDate ? toLocalDateString(contract.startDate) : '',
    endDate: contract?.endDate ? toLocalDateString(contract.endDate) : '',
    salesPersonId: salesId ? String(salesId) : '',
    reason: '',
  };
}

export default function ContractDetailModal({ contract, open, onClose, onSaved }) {
  const { t } = useI18n();
  const { fmtDateTime, fmtDate, fmtNumber } = useFormat();
  const { currency = 'EGP' } = useTenant() || {};
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => formFromContract(contract));
  const [saving, setSaving] = useState(false);
  const [salesUsers, setSalesUsers] = useState([]);
  const [categories, setCategories] = useState([]);
  const [settleOpen, setSettleOpen] = useState(false);
  const [reviewAction, setReviewAction] = useState(null);
  const [reviewReason, setReviewReason] = useState('');
  const [reviewing, setReviewing] = useState(false);

  useEffect(() => {
    if (!open) {
      setEditing(false);
      setSettleOpen(false);
      setReviewAction(null);
      setReviewReason('');
      setReviewing(false);
      return;
    }
    setForm(formFromContract(contract));
    setEditing(false);
  }, [open, contract]);

  useEffect(() => {
    if (!open || !editing) return undefined;
    let cancelled = false;
    getSalesUsers()
      .then((res) => {
        if (!cancelled) setSalesUsers(res.data?.salesUsers ?? []);
      })
      .catch(() => {
        if (!cancelled) setSalesUsers([]);
      });
    getSessionCategories({ limit: 200 })
      .then((res) => {
        if (!cancelled) setCategories(res.data?.categories ?? []);
      })
      .catch(() => {
        if (!cancelled) setCategories([]);
      });
    return () => { cancelled = true; };
  }, [open, editing]);

  if (!open || !contract) return null;

  const memberId = memberLookupId(contract.member);
  const subscriptionRef = contract._id ?? contract.subscriptionId;
  const sharedMembers = Array.isArray(contract.sharedMembers) ? contract.sharedMembers : [];
  const isDirect = contract.source === 'direct_assignment';
  const isClosed = Boolean(contract.refunded || contract.cancelled || Number(contract.refundAmount) > 0);
  const reviewStatus = contractReviewStatus(contract);
  const canEdit = EDIT_ROLES.has(user?.role) && !isClosed;
  const canReview = REVIEW_ROLES.has(user?.role) && reviewStatus === 'under_review' && !isClosed;
  const termsLocked = Boolean(contract.signed);
  const plan = contract.paymentPlan;
  const needsSettlement = isOpenPaymentPlan(plan) && !isClosed;
  const canSettle = SETTLE_ROLES.has(user?.role) && needsSettlement;
  const money = (n) => `${currency} ${fmtNumber(n ?? 0)}`;
  const payments = Array.isArray(plan?.payments) ? [...plan.payments].reverse() : [];
  const memberProfileLink = (person) => {
    const id = person?.systemId ?? person?._id;
    if (!id) return <bdi>{person?.name ?? '—'}</bdi>;
    return (
      <Link to={`/members/${id}`} style={{ color: 'var(--blue)', textDecoration: 'none' }}>
        <bdi>{person?.name ?? '—'}</bdi>
      </Link>
    );
  };

  const set = (key) => (e) => {
    const value = e.target.value;
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'activityType') {
        next.activityType = value === 'sessions' ? 'sessions' : 'gym';
        if (next.activityType !== 'sessions') next.categoryId = '';
      }
      return applyRenewalDiscountChange(applyDiscountChange(next, key), key);
    });
  };

  const handleSave = async () => {
    if (!termsLocked) {
      if (!form.name?.trim()) { toast.error(t('Package name is required.')); return; }
      if (!isValidPackageDuration(form.duration)) { toast.error(t('Enter a valid duration in months')); return; }
      if (form.pricePaid === '' || isNaN(Number(form.pricePaid)) || Number(form.pricePaid) < 0) {
        toast.error(t('Price paid must be a non-negative number.'));
        return;
      }
      if (!form.startDate || !form.endDate) {
        toast.error(t('Start and end dates are required.'));
        return;
      }
      if (form.endDate <= form.startDate) {
        toast.error(t('End date must be after start date.'));
        return;
      }
    }

    const memberKey = memberLookupId(contract.member);
    const subscriptionKey = contract._id ?? contract.subscriptionId;
    if (!memberKey || !subscriptionKey) {
      toast.error(t('Failed to update package.'));
      return;
    }

    const payload = {
      salesPersonId: form.salesPersonId || null,
      reason: form.reason?.trim() || undefined,
    };
    if (!termsLocked) {
      const activityType = form.activityType === 'sessions' ? 'sessions' : 'gym';
      if (activityType === 'sessions' && !form.categoryId) {
        toast.error(t('Category is required when activity type is sessions'));
        return;
      }
      Object.assign(payload, {
        name: form.name.trim(),
        activityType,
        categoryId: activityType === 'sessions' ? form.categoryId : null,
        duration: formatPackageDuration(durationToMonths(form.duration)),
        price: Number(form.price) || 0,
        freezeLimitDays: Number(form.freezeLimitDays) || 0,
        invitationLimit: Number(form.invitationLimit) || 0,
        renewalDiscountPercent: Number(form.renewalDiscountPercent) || 0,
        pricePaid: Number(form.pricePaid),
        discountPercent: Number(form.discountPercent) || 0,
        startDate: form.startDate,
        endDate: form.endDate,
      });
    }

    setSaving(true);
    try {
      await updateMemberSubscription(memberKey, subscriptionKey, payload);
      toast.success(t('Package updated.'));
      setEditing(false);
      onSaved?.();
      onClose?.();
    } catch (e) {
      toast.error(e.response?.data?.message ?? t('Failed to update package.'));
    } finally {
      setSaving(false);
    }
  };

  const handleReview = async () => {
    if (!reviewAction || !memberId || !subscriptionRef) return;
    setReviewing(true);
    try {
      await reviewMemberSubscription(memberId, subscriptionRef, {
        decision: reviewAction,
        reason: reviewReason.trim() || undefined,
      });
      toast.success(reviewAction === 'accept' ? t('Contract accepted.') : t('Contract denied.'));
      setReviewAction(null);
      setReviewReason('');
      onSaved?.();
      onClose?.();
    } catch (e) {
      toast.error(e.response?.data?.message ?? t('Failed to review contract.'));
    } finally {
      setReviewing(false);
    }
  };

  const footer = editing ? (
    <>
      <Btn variant="ghost" size="sm" onClick={() => { setEditing(false); setForm(formFromContract(contract)); }} disabled={saving}>
        {t('Cancel')}
      </Btn>
      <Btn size="sm" onClick={handleSave} disabled={saving}>
        {saving ? <Spinner size="sm" /> : t('Save changes')}
      </Btn>
    </>
  ) : (
    <>
      {canSettle && (
        <Btn size="sm" onClick={() => setSettleOpen(true)}>
          {plan?.mode === 'installments' ? t('Manage installments') : t('Settle payment plan')}
        </Btn>
      )}
      {canReview && (
        <>
          <Btn variant="success" size="sm" onClick={() => { setReviewReason(''); setReviewAction('accept'); }} disabled={reviewing}>
            {t('Accept')}
          </Btn>
          <Btn variant="danger" size="sm" onClick={() => { setReviewReason(''); setReviewAction('deny'); }} disabled={reviewing}>
            {t('Deny')}
          </Btn>
        </>
      )}
      {canEdit && (
        <Btn variant="outline" size="sm" onClick={() => setEditing(true)}>{t('Edit')}</Btn>
      )}
      <Btn variant="ghost" size="sm" onClick={onClose}>{t('Close')}</Btn>
    </>
  );

  return (
    <>
      <Modal
        open={open}
        onClose={() => !saving && onClose?.()}
        title={t('Contract #{id}', { id: contract.subscriptionId ?? '—' })}
        size="lg"
        footer={footer}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 16 }}>
          <Badge status={isDirect ? 'active' : 'accepted'} />
          {reviewStatus === 'under_review' && <Badge status="under_review" />}
          {reviewStatus === 'denied' && <Badge status="denied" />}
          <span style={{
            fontSize: 11, fontWeight: 600, color: 'var(--t3)',
            background: 'var(--bg)', border: '1px solid var(--border)',
            padding: '2px 8px', borderRadius: 4,
          }}>
            {sourceLabel(t, contract.source)}
          </span>
          {contract.isRenewal && (
            <span style={{
              fontSize: 11, fontWeight: 600, color: 'var(--amber)',
              background: 'var(--amber-bg)', border: '1px solid var(--amber-bd)',
              padding: '2px 8px', borderRadius: 4,
            }}>
              {t('Renewal')}
            </span>
          )}
          {contract.signed && (
            <span style={{
              fontSize: 11, fontWeight: 600, color: 'var(--green)',
              background: 'var(--green-bg)', border: '1px solid var(--green-bd)',
              padding: '2px 8px', borderRadius: 4,
            }}>
              {t('Signed')}
            </span>
          )}
          {needsSettlement && (
            <span style={{
              fontSize: 11, fontWeight: 600, color: 'var(--amber)',
              background: 'var(--amber-bg)', border: '1px solid var(--amber-bd)',
              padding: '2px 8px', borderRadius: 4,
            }}>
              {plan?.status === 'overdue' ? t('Late on 2nd deposit') : t('Balance due')}
            </span>
          )}
        </div>

        {needsSettlement && (
          <div style={{ marginBottom: 16 }}>
            <Alert type={plan?.status === 'overdue' || plan?.restriction?.blockedForPayment ? 'danger' : 'warning'}>
              {plan?.status === 'overdue' || plan?.restriction?.blockedForPayment
                ? t('Late on 2nd deposit. Package cannot be used until the remaining balance is settled.')
                : plan?.mode === 'deposit'
                  ? t('Package is not usable until the 2nd deposit is paid. Start date will be the day the package is fully settled.')
                  : t('This member has an open package payment balance. Settle before the due date to avoid a hard stop.')}
              {canSettle && (
                <div style={{ marginTop: 10 }}>
                  <Btn size="xs" onClick={() => setSettleOpen(true)}>
                    {plan?.mode === 'installments' ? t('Manage installments') : t('Settle 2nd deposit')}
                  </Btn>
                </div>
              )}
            </Alert>
          </div>
        )}

        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
          gap: 1, background: 'var(--border)', border: '1px solid var(--border)',
          borderRadius: 6, overflow: 'hidden', marginBottom: 16,
        }}>
          <DetailRow label={t('Member')} value={
            memberId
              ? <Link to={`/members/${memberId}`} style={{ color: 'var(--blue)', textDecoration: 'none' }}><bdi>{contract.member?.name ?? '—'}</bdi></Link>
              : (contract.member?.name ?? '—')
          } />
          {sharedMembers.length > 0 && (
            <DetailRow
              label={t('Shared with')}
              value={
                <span style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px' }}>
                  {sharedMembers.map((person, index) => (
                    <span key={String(person._id || person.systemId || index)}>
                      {memberProfileLink(person)}
                      {person.shareRole === 'primary' ? ` (${t('Primary')})` : null}
                    </span>
                  ))}
                </span>
              }
            />
          )}
          <DetailRow label={t('Contract #')} value={contract.subscriptionId ?? '—'} />
          <DetailRow label={t('Price Paid')} value={contract.pricePaid != null ? contract.pricePaid : '—'} />
          <DetailRow label={t('Payment method')} value={formatPaymentMethods(plan || { method: contract.paymentMethod }, t)} />
          {needsSettlement && (
            <DetailRow label={t('Balance due')} value={money(plan.balanceDue)} />
          )}
          <DetailRow label={t('Refund')} value={Number(contract.refundAmount) > 0 ? contract.refundAmount : '—'} />
          <DetailRow label={t('Net')} value={contract.netPaid ?? contract.pricePaid ?? '—'} />
          <DetailRow label={t('Date Added')} value={contract.createdAt ? fmtDateTime(contract.createdAt, {
            timeZone: CAIRO_ZONE,
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
          }, 'en-US') : '—'} />
          <DetailRow label={t('Processed By')} value={contract.approvedBy?.name} />
        </div>

        {editing ? (
          <div style={{
            background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8,
            padding: '14px 16px', marginBottom: 16,
          }}>
            <Select
              label={t('Sales person')}
              value={form.salesPersonId}
              onChange={set('salesPersonId')}
              hint={t('Who should be credited for this contract')}
            >
              <option value="">{t('No sales person')}</option>
              {salesUsers.map((person) => (
                <option key={person._id} value={person._id}>
                  {person.name}{person.role ? ` (${t(person.role)})` : ''}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <SalesManagerSection label={t('Sales person')} salesManager={contract.salesManager} directAssignment={isDirect && !contract.salesManager} />
        )}

        {editing ? (
          <div>
            <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
              {t('Package Terms')}
            </p>
            {termsLocked ? (
              <Alert type="warning">
                {t('This contract is signed. You can still change the sales person, but package terms are locked.')}
              </Alert>
            ) : (
              <Alert type="info">
                {t('Changes apply to this membership only. Signed contracts cannot be edited.')}
              </Alert>
            )}
            <div className="grid-2" style={{ marginTop: 4 }}>
              <Input label={t('Package Name')} value={form.name} onChange={set('name')} disabled={termsLocked} readOnly={termsLocked} />
              <Select label={t('Activity')} value={form.activityType} onChange={set('activityType')} disabled={termsLocked} readOnly={termsLocked}>
                {ACTIVITY_TYPES.map((a) => <option key={a} value={a}>{t(a)}</option>)}
              </Select>
              {form.activityType === 'sessions' && (
                <Select
                  label={t('Category')}
                  value={form.categoryId || ''}
                  onChange={set('categoryId')}
                  disabled={termsLocked}
                  readOnly={termsLocked}
                >
                  <option value="">{t('Select category')}</option>
                  {categories.filter((c) => c.isActive !== false).map((cat) => (
                    <option key={cat._id} value={cat._id}>{cat.name}</option>
                  ))}
                </Select>
              )}
              <Input
                label={t('Duration (months)')}
                type="number"
                min="1"
                max={String(MAX_DURATION_MONTHS)}
                step="1"
                value={durationToMonths(form.duration) ?? (form.duration === '' ? '' : form.duration)}
                onChange={(e) => {
                  const raw = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    duration: raw === '' ? '' : (formatPackageDuration(Number(raw)) || raw),
                  }));
                }}
                disabled={termsLocked}
                readOnly={termsLocked}
              />
              <Input label={t('Price ({currency})', { currency })} type="number" value={form.price} onChange={set('price')} disabled={termsLocked} readOnly={termsLocked} />
              <Input label={t('Price Paid ({currency})', { currency })} type="number" value={form.pricePaid} onChange={set('pricePaid')} disabled={termsLocked} readOnly={termsLocked} />
              <Input label={t('Discount %')} type="number" min="0" max="100" value={form.discountPercent} onChange={set('discountPercent')} disabled={termsLocked} readOnly={termsLocked} />
              <Input label={t('Discount amount')} type="number" min="0" value={discountAmountValue(form)} onChange={set('discountAmount')} disabled={termsLocked} readOnly={termsLocked} />
              <Input label={t('Freeze Limit (days)')} type="number" value={form.freezeLimitDays} onChange={set('freezeLimitDays')} disabled={termsLocked} readOnly={termsLocked} />
              <Input label={t('Invitation Slots')} type="number" value={form.invitationLimit} onChange={set('invitationLimit')} disabled={termsLocked} readOnly={termsLocked} />
              <Input label={t('Renewal Discount %')} type="number" min="0" max="100" value={form.renewalDiscountPercent} onChange={set('renewalDiscountPercent')} disabled={termsLocked} readOnly={termsLocked} />
              <Input label={t('Renewal discount amount')} type="number" min="0" value={renewalDiscountAmountValue(form)} onChange={set('renewalDiscountAmount')} disabled={termsLocked} readOnly={termsLocked} />
              <Input label={t('Start Date')} type="date" value={form.startDate} onChange={set('startDate')} disabled={termsLocked} readOnly={termsLocked} />
              <Input label={t('End Date')} type="date" value={form.endDate} onChange={set('endDate')} disabled={termsLocked} readOnly={termsLocked} />
              <div style={{ gridColumn: '1 / -1' }}>
                <Input label={t('Reason')} value={form.reason} onChange={set('reason')} placeholder={t('Optional note for this edit')} />
              </div>
            </div>
          </div>
        ) : (
          <PackageTermsGrid data={contract} title={t('Package Terms')} showEndDate />
        )}

        {!editing && payments.length > 0 && (
          <div style={{ marginTop: 16, overflowX: 'auto' }}>
            <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
              {t('Payment history')}
            </p>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--t3)' }}>
                  <th style={{ padding: '4px 6px' }}>{t('Date')}</th>
                  <th style={{ padding: '4px 6px' }}>{t('Amount')}</th>
                  <th style={{ padding: '4px 6px' }}>{t('Payment method')}</th>
                  <th style={{ padding: '4px 6px' }}>{t('Note')}</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((entry, idx) => (
                  <tr key={`${entry.at}-${idx}`} style={{ borderTop: '1px solid var(--border)' }}>
                    <td style={{ padding: '6px' }}>{entry.at ? fmtDate(entry.at) : '—'}</td>
                    <td style={{ padding: '6px' }}>{money(entry.amount || 0)}</td>
                    <td style={{ padding: '6px' }}>{paymentMethodLabel(entry.method, t)}</td>
                    <td style={{ padding: '6px', color: 'var(--t3)' }}>{entry.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!canEdit && isClosed && (
          <p style={{ fontSize: 12, color: 'var(--t3)', marginTop: 12 }}>
            {t('Refunded or cancelled packages cannot be edited.')}
          </p>
        )}
      </Modal>

      {canSettle && (
        <PaymentPlanSettlementModal
          open={settleOpen}
          onClose={() => setSettleOpen(false)}
          memberId={memberId}
          subscription={{
            _id: contract._id,
            subscriptionId: contract.subscriptionId,
            paymentPlan: plan,
          }}
          onSuccess={() => {
            setSettleOpen(false);
            onSaved?.();
          }}
        />
      )}

      <ConfirmDialog
        open={reviewAction === 'accept'}
        onClose={() => !reviewing && setReviewAction(null)}
        onConfirm={handleReview}
        title={t('Accept contract')}
        message={t('Accept this contract? The member can keep using the package.')}
        confirmLabel={t('Accept')}
        loading={reviewing}
      />

      <Modal
        open={reviewAction === 'deny'}
        onClose={() => !reviewing && setReviewAction(null)}
        title={t('Deny contract')}
        size="sm"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setReviewAction(null)} disabled={reviewing}>
              {t('Cancel')}
            </Btn>
            <Btn variant="danger" size="sm" onClick={handleReview} disabled={reviewing}>
              {reviewing ? <Spinner size="sm" /> : t('Deny')}
            </Btn>
          </>
        )}
      >
        <p style={{ fontSize: 13, color: 'var(--t2)', lineHeight: 1.6, marginBottom: 12 }}>
          {t('Deny this contract? The package will be treated as refunded and the member will lose access.')}
        </p>
        <Input
          label={t('Optional reason')}
          value={reviewReason}
          onChange={(e) => setReviewReason(e.target.value)}
          maxLength={500}
        />
      </Modal>
    </>
  );
}

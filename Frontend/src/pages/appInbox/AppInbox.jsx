import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Smartphone } from 'lucide-react';
import Layout from '../../components/Layout';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import {
  PageHeader, Card, Btn, Spinner, Table, EmptyState, Tabs, FilterTabs, Modal, Input, Textarea, ConfirmDialog,
  fmtDate, fmtDateTime, toLocalDateString,
} from '../../components/ui';
import {
  getAppInboxSummary, getAppOrders, cancelAppOrder, getAppBookings, cancelAppBooking,
  getAppRequests, reviewAppRequest, getAppOrderProof, verifyAppOrder, refundAppOrder,
} from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import { hasAccess } from '../../lib/access';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';

const cell = { padding: '10px 14px', fontSize: 13, color: 'var(--t2)', verticalAlign: 'top' };
const strong = { ...cell, fontWeight: 600, color: 'var(--t1)' };

function PersonCell({ person, t }) {
  const to = person?.systemId != null ? `/members/${person.systemId}` : null;
  return (
    <td style={strong}>
      {to ? <Link to={to} style={{ color: 'var(--t1)' }}>{person.name || '—'}</Link> : (person?.name || '—')}
      <div style={{ fontSize: 11, color: 'var(--t4)', fontWeight: 500, marginTop: 2 }}>
        {person?.memberId != null
          ? t('Member #{id}', { id: person.memberId })
          : t('Guest · ID {id}', { id: person?.systemId ?? '—' })}
      </div>
    </td>
  );
}

function StatusPill({ children, tone = 'neutral' }) {
  const colors = {
    neutral: ['var(--bg)', 'var(--t2)'],
    good: ['#ECFDF5', '#047857'],
    warn: ['#FFFBEB', '#B45309'],
    bad: ['#FEF2F2', '#B91C1C'],
  }[tone];
  return (
    <span style={{
      fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 999, whiteSpace: 'nowrap',
      background: colors[0], color: colors[1], border: '1px solid var(--border)',
    }}>{children}</span>
  );
}

function useOrderStatusLabel() {
  const { t } = useI18n();
  return (status) => ({
    pending_payment: [t('Waiting for payment'), 'warn'],
    awaiting_verification: [t('To verify'), 'warn'],
    paid: [t('Paid'), 'good'],
    fulfilled: [t('Done'), 'good'],
    expired: [t('Expired'), 'bad'],
    cancelled: [t('Cancelled'), 'neutral'],
    rejected: [t('Rejected'), 'bad'],
    failed: [t('Failed'), 'bad'],
    refunded: [t('Refunded'), 'neutral'],
  }[status] || [status, 'neutral']);
}

/**
 * The member's InstaPay screenshot, loaded with the staff session (the file is
 * private), plus approve / reject. Approving only confirms the money arrived;
 * reception then adds the package, recorded as a bank transfer.
 */
function VerifyPaymentModal({ order, onClose, onDone }) {
  const { t, lang } = useI18n();
  const { fmtNumber } = useFormat();
  const { currency = 'EGP' } = useTenant() || {};
  const [url, setUrl] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!order) return undefined;
    let objectUrl = null;
    let cancelled = false;
    setUrl(null);
    setLoadError('');
    setRejecting(false);
    setReason('');
    getAppOrderProof(order.id)
      .then((res) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(res.data);
        setUrl(objectUrl);
      })
      .catch(() => { if (!cancelled) setLoadError(t('Could not load the screenshot')); });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [order, t]);

  const decide = async (decision) => {
    if (decision === 'reject' && reason.trim().length < 3) {
      toast.error(t('Tell the member why the screenshot was not accepted.'));
      return;
    }
    setBusy(true);
    try {
      await verifyAppOrder(order.id, { decision, reason: reason.trim() });
      toast.success(decision === 'approve' ? t('Payment confirmed') : t('Screenshot rejected. The member can send a new one.'));
      onDone(decision);
    } catch (err) {
      if (!err?.normalized) toast.error(err?.response?.data?.message || t('Failed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(order)}
      onClose={() => !busy && onClose()}
      title={t('Check InstaPay payment')}
      size="md"
      footer={rejecting ? (
        <>
          <Btn variant="ghost" size="sm" disabled={busy} onClick={() => setRejecting(false)}>{t('Back')}</Btn>
          <Btn variant="danger" size="sm" disabled={busy} onClick={() => decide('reject')}>{t('Reject screenshot')}</Btn>
        </>
      ) : (
        <>
          <Btn variant="ghost" size="sm" disabled={busy} onClick={() => setRejecting(true)}>{t('Reject')}</Btn>
          <Btn size="sm" disabled={busy || !url} onClick={() => decide('approve')}>{t('Money received')}</Btn>
        </>
      )}
    >
      {order && (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, fontSize: 13 }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Amount')}</div>
              <div style={{ fontWeight: 700, color: 'var(--t1)' }}>{`${fmtNumber(order.amount)} ${t(currency)}`}</div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Reference')}</div>
              <div style={{ fontWeight: 700, color: 'var(--t1)', direction: 'ltr', unicodeBidi: 'isolate' }}>{order.orderNo}</div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Sent')}</div>
              <div style={{ color: 'var(--t2)' }}>{order.proofUploadedAt ? fmtDateTime(order.proofUploadedAt, lang) : '—'}</div>
            </div>
          </div>
          <div style={{ fontSize: 13, color: 'var(--t2)' }}>
            <strong>{order.member.name}</strong> · {order.item.name}
          </div>
          <div style={{
            minHeight: 200, maxHeight: 420, overflow: 'auto', borderRadius: 8, border: '1px solid var(--border)',
            background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            {url ? (
              <a href={url} target="_blank" rel="noreferrer">
                <img src={url} alt={t('Transfer screenshot')} style={{ maxWidth: '100%', display: 'block' }} />
              </a>
            ) : loadError ? (
              <span style={{ fontSize: 13, color: 'var(--t3)' }}>{loadError}</span>
            ) : <Spinner />}
          </div>
          <p style={{ fontSize: 12, color: 'var(--t4)', margin: 0 }}>
            {t('Check your InstaPay or bank account for {amount} with reference {ref} before confirming.', {
              amount: `${fmtNumber(order.amount)} ${t(currency)}`,
              ref: order.orderNo,
            })}
          </p>
          {rejecting && (
            <Textarea
              label={t('Why is it not accepted?')}
              hint={t('The member sees this and can send a new screenshot.')}
              value={reason}
              maxLength={300}
              autoFocus
              placeholder={t('e.g. The amount does not match')}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </div>
      )}
    </Modal>
  );
}

/**
 * Give a card payment back in full, through the gym's own payment provider (Paymob or Geidea).
 * The package it bought is closed, or the class booking cancelled.
 */
function RefundModal({ order, onClose, onDone }) {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  const { currency = 'EGP' } = useTenant() || {};
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setReason(''); }, [order]);

  const submit = async () => {
    if (reason.trim().length < 3) {
      toast.error(t('Say why you are refunding.'));
      return;
    }
    setBusy(true);
    try {
      await refundAppOrder(order.id, reason.trim());
      toast.success(t('Refunded. The money goes back to the card in a few days.'));
      onDone();
    } catch (err) {
      if (!err?.normalized) toast.error(err?.response?.data?.message || t('Failed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(order)}
      onClose={() => !busy && onClose()}
      title={t('Refund card payment')}
      size="sm"
      footer={(
        <>
          <Btn variant="ghost" size="sm" disabled={busy} onClick={onClose}>{t('Back')}</Btn>
          <Btn variant="danger" size="sm" disabled={busy} onClick={submit}>
            {busy ? t('Refunding…') : t('Refund {amount}', { amount: order ? `${fmtNumber(order.amount)} ${t(currency)}` : '' })}
          </Btn>
        </>
      )}
    >
      {order && (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ fontSize: 13, color: 'var(--t2)' }}>
            <strong>{order.member.name}</strong> · {order.item.name}
            <span style={{ direction: 'ltr', unicodeBidi: 'isolate' }}>{` · ${order.orderNo}`}</span>
          </div>
          <p style={{ fontSize: 13, color: 'var(--t3)', margin: 0 }}>
            {order.kind === 'package'
              ? t('The whole amount goes back to the card and the package is cancelled. This cannot be undone.')
              : t('The whole amount goes back to the card and the class booking is cancelled. This cannot be undone.')}
          </p>
          <Textarea
            label={t('Reason')}
            value={reason}
            maxLength={300}
            autoFocus
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      )}
    </Modal>
  );
}

/**
 * Staff App inbox: what members and guests asked for in the member app.
 * Selling still happens the usual way: a package order opens the member
 * profile's "Add package" form; a class drop-in opens the drop-in sale.
 * InstaPay orders are checked here first (screenshot), then sold the same way.
 */
export default function AppInbox() {
  const { t, lang } = useI18n();
  const { fmtNumber } = useFormat();
  const { user } = useAuth();
  const { currency = 'EGP' } = useTenant() || {};
  usePageTitle(t('App inbox'));
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = ['orders', 'bookings', 'requests'].includes(searchParams.get('tab')) ? searchParams.get('tab') : 'orders';
  const setTab = (next) => setSearchParams({ tab: next }, { replace: true });
  const [view, setView] = useState('open');
  const [summary, setSummary] = useState(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [review, setReview] = useState(null);
  const [verifyTarget, setVerifyTarget] = useState(null);
  const [refundTarget, setRefundTarget] = useState(null);
  const orderStatus = useOrderStatusLabel();
  const canRefund = ['Owner', 'General Manager'].includes(user?.role);
  const canSell = hasAccess(user, 'member_profile');
  const canDropIn = hasAccess(user, ['check_in', 'packages']);
  const money = (n) => `${fmtNumber(n)} ${t(currency)}`;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const status = tab === 'orders' && ['to_verify', 'needs_attention'].includes(view)
        ? view
        : view === 'open' ? 'open' : 'closed';
      const [sumRes, listRes] = await Promise.all([
        getAppInboxSummary(),
        tab === 'orders'
          ? getAppOrders({ status })
          : tab === 'bookings'
            ? getAppBookings({ days: 7 })
            : getAppRequests({ status }),
      ]);
      setSummary(sumRes.data || null);
      setRows(listRes.data?.orders || listRes.data?.bookings || listRes.data?.requests || []);
    } catch (err) {
      if (!err?.normalized) toast.error(err?.response?.data?.message || t('Could not load the app inbox'));
    } finally {
      setLoading(false);
    }
  }, [tab, view, t]);

  useLocationEffect(() => { load(); }, [load]);
  useEffect(() => { setView('open'); }, [tab]);

  const doCancel = async () => {
    if (!cancelTarget) return;
    setBusyId(cancelTarget.id);
    try {
      if (cancelTarget.kind === 'booking') await cancelAppBooking(cancelTarget.id);
      else await cancelAppOrder(cancelTarget.id);
      toast.success(cancelTarget.kind === 'booking' ? t('Booking cancelled') : t('Order cancelled'));
      setCancelTarget(null);
      load();
    } catch (err) {
      if (!err?.normalized) toast.error(err?.response?.data?.message || t('Failed.'));
    } finally {
      setBusyId(null);
    }
  };

  const submitReview = async (decision) => {
    if (!review) return;
    setBusyId(review.request.id);
    try {
      await reviewAppRequest(review.request.id, {
        decision,
        staffNote: review.staffNote,
        ...(review.request.type === 'freeze' && decision === 'approve'
          ? { startDate: review.startDate, days: Number(review.days) }
          : {}),
      });
      toast.success(decision === 'approve' ? t('Request approved') : t('Request declined'));
      setReview(null);
      load();
    } catch (err) {
      if (!err?.normalized) toast.error(err?.response?.data?.message || t('Failed.'));
    } finally {
      setBusyId(null);
    }
  };

  const openCount = (summary?.packageOrders || 0) + (summary?.dropInOrders || 0);
  const tabs = [
    { id: 'orders', label: openCount ? `${t('Orders')} (${openCount})` : t('Orders') },
    { id: 'bookings', label: summary?.bookingsToday ? `${t('Class bookings')} (${summary.bookingsToday})` : t('Class bookings') },
    { id: 'requests', label: summary?.requests ? `${t('Requests')} (${summary.requests})` : t('Requests') },
  ];

  const sellLink = (order) => `/members/${order.member.systemId}?tab=packages&appOrder=${order.id}&package=${order.item.refId}`
    + ({ instapay: '&pay=instapay', online: '&pay=card' }[order.paymentMode] || '');
  const dropInLink = (order) => {
    const params = new URLSearchParams({ tab: 'session', memberId: order.member.id, memberName: order.member.name || '' });
    if (order.item.slotId) params.set('slotId', order.item.slotId);
    return `/sales/drop-ins?${params.toString()}`;
  };

  const renderOrders = () => (
    <Table headers={[t('Order'), t('Member'), t('Asked for'), t('Amount'), t('Status'), '']}>
      {rows.map((o) => {
        const [label, tone] = orderStatus(o.status);
        const instapay = o.paymentMode === 'instapay';
        const card = o.paymentMode === 'online';
        const open = o.status === 'pending_payment';
        // At the gym, reception sells while the order waits; InstaPay only after the money is
        // confirmed; a card payment only when its package could not start by itself.
        const sellable = o.kind === 'package' && (instapay ? o.status === 'paid' : card ? o.status === 'paid' : open);
        const payLabel = card
          ? (o.online?.cardLast4 ? t('Card ending {last4}', { last4: o.online.cardLast4 }) : t('Card'))
          : instapay ? t('InstaPay') : t('Pay at the gym');
        return (
          <tr key={o.id} style={{ borderBottom: '1px solid var(--border)' }}>
            <td style={cell}>
              <div style={{ fontWeight: 700, color: 'var(--t1)', direction: 'ltr', unicodeBidi: 'isolate' }}>{o.orderNo}</div>
              <div style={{ fontSize: 11, color: 'var(--t4)' }}>{fmtDateTime(o.createdAt, lang)}</div>
            </td>
            <PersonCell person={o.member} t={t} />
            <td style={cell}>
              <div style={{ fontWeight: 600, color: 'var(--t1)' }}>
                {o.kind === 'package' ? o.item.name : t('Class drop-in: {name}', { name: o.item.name })}
              </div>
              <div style={{ fontSize: 11, color: 'var(--t4)' }}>
                {o.kind === 'slot_drop_in' && o.item.slotStartAt
                  ? `${fmtDateTime(o.item.slotStartAt, lang)}${o.item.locationName ? ` · ${o.item.locationName}` : ''}`
                  : payLabel}
              </div>
            </td>
            <td style={{ ...cell, whiteSpace: 'nowrap' }}>{money(o.amount)}</td>
            <td style={cell}>
              <StatusPill tone={tone}>{label}</StatusPill>
              {open && o.expiresAt && (
                <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 4 }}>
                  {instapay
                    ? t('Screenshot due by {when}', { when: fmtDateTime(o.expiresAt, lang) })
                    : card
                      ? t('Paying by card. Held until {when}', { when: fmtDateTime(o.expiresAt, lang) })
                      : t('Held until {when}', { when: fmtDateTime(o.expiresAt, lang) })}
                </div>
              )}
              {instapay && open && o.rejectionReason && (
                <div style={{ fontSize: 11, color: '#B91C1C', marginTop: 4, maxWidth: 220 }}>
                  {t('Screenshot rejected: {reason}', { reason: o.rejectionReason })}
                </div>
              )}
              {instapay && o.status === 'paid' && (
                <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 4 }}>{t('Money confirmed. Add the package.')}</div>
              )}
              {card && o.status === 'paid' && o.activationProblem && (
                <div style={{ fontSize: 11, color: '#B91C1C', marginTop: 4, maxWidth: 240 }}>
                  {t('Paid by card, but the package did not start: {reason} Add it or refund.', { reason: o.activationProblem })}
                </div>
              )}
              {card && o.status === 'fulfilled' && (
                <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 4 }}>
                  {o.kind === 'package' ? t('Paid by card. Package started.') : t('Paid by card. Class booked.')}
                </div>
              )}
              {card && o.status === 'refunded' && (
                <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 4, maxWidth: 240 }}>
                  {o.online?.refundReason
                    ? t('Refunded to card: {reason}', { reason: o.online.refundReason })
                    : t('Refunded to card')}
                </div>
              )}
            </td>
            <td style={{ ...cell, whiteSpace: 'nowrap', textAlign: 'end' }}>
              <div style={{ display: 'inline-flex', gap: 6 }}>
                {o.status === 'awaiting_verification' && (
                  <Btn size="sm" onClick={() => setVerifyTarget(o)}>{t('Check payment')}</Btn>
                )}
                {sellable && canSell && o.member.systemId != null && (
                  <Link to={sellLink(o)}><Btn size="sm">{instapay || card ? t('Add package') : t('Sell package')}</Btn></Link>
                )}
                {card && o.online?.refundable && canRefund && (
                  <Btn size="sm" variant="ghost" onClick={() => setRefundTarget(o)}>{t('Refund')}</Btn>
                )}
                {open && !card && o.kind === 'slot_drop_in' && canDropIn && (
                  <Link to={dropInLink(o)}><Btn size="sm">{t('Take drop-in payment')}</Btn></Link>
                )}
                {open && (
                  <Btn size="sm" variant="ghost" disabled={busyId === o.id}
                    onClick={() => setCancelTarget({ id: o.id, kind: 'order', name: o.member.name })}>
                    {t('Cancel')}
                  </Btn>
                )}
              </div>
            </td>
          </tr>
        );
      })}
    </Table>
  );

  const renderBookings = () => (
    <Table headers={[t('Class'), t('Member'), t('Covered by'), t('Status'), '']}>
      {rows.map((b) => (
        <tr key={b.id} style={{ borderBottom: '1px solid var(--border)' }}>
          <td style={cell}>
            <div style={{ fontWeight: 600, color: 'var(--t1)' }}>{b.name}</div>
            <div style={{ fontSize: 11, color: 'var(--t4)' }}>
              {fmtDateTime(b.startAt, lang)}{b.locationName ? ` · ${b.locationName}` : ''}
            </div>
          </td>
          <PersonCell person={b.member} t={t} />
          <td style={cell}>
            {b.coveredBy === 'package'
              ? t('Their package')
              : b.paidByCard ? t('Drop-in, paid by card in the app') : b.paid ? t('Drop-in, paid') : t('Drop-in, pays at the gym')}
          </td>
          <td style={cell}>
            <StatusPill tone={b.status === 'confirmed' ? 'good' : 'warn'}>
              {b.status === 'confirmed' ? t('Confirmed') : t('Reserved')}
            </StatusPill>
          </td>
          <td style={{ ...cell, textAlign: 'end' }}>
            {/* A class paid by card is cancelled by refunding its order. */}
            {!b.paidByCard && (
              <Btn size="sm" variant="ghost" disabled={busyId === b.id}
                onClick={() => setCancelTarget({ id: b.id, kind: 'booking', name: b.member.name, paid: b.paid })}>
                {t('Cancel')}
              </Btn>
            )}
          </td>
        </tr>
      ))}
    </Table>
  );

  const requestLabel = (r) => (r.type === 'freeze'
    ? t('Freeze {days} days from {date}', { days: r.freeze?.days ?? '—', date: r.freeze?.startDate ? fmtDate(r.freeze.startDate, lang) : '—' })
    : t('PT session'));

  const renderRequests = () => (
    <Table headers={[t('Request'), t('Member'), t('Details'), t('Status'), '']}>
      {rows.map((r) => (
        <tr key={r.id} style={{ borderBottom: '1px solid var(--border)' }}>
          <td style={cell}>
            <div style={{ fontWeight: 600, color: 'var(--t1)' }}>{requestLabel(r)}</div>
            <div style={{ fontSize: 11, color: 'var(--t4)' }}>{fmtDateTime(r.createdAt, lang)}</div>
          </td>
          <PersonCell person={r.member} t={t} />
          <td style={{ ...cell, maxWidth: 320 }}>
            {r.pt?.preferredTime && <div>{t('When: {time}', { time: r.pt.preferredTime })}</div>}
            {r.note && <div style={{ color: 'var(--t3)' }}>“{r.note}”</div>}
            {r.staffNote && <div style={{ fontSize: 12, color: 'var(--t4)', marginTop: 4 }}>{t('Staff note: {note}', { note: r.staffNote })}</div>}
            {!r.pt?.preferredTime && !r.note && !r.staffNote && '—'}
          </td>
          <td style={cell}>
            {r.status === 'pending'
              ? <StatusPill tone="warn">{t('Waiting')}</StatusPill>
              : (
                <>
                  <StatusPill tone={r.status === 'approved' ? 'good' : 'neutral'}>
                    {r.status === 'approved' ? t('Approved') : r.status === 'denied' ? t('Declined') : t('Cancelled')}
                  </StatusPill>
                  {r.reviewedBy && <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 4 }}>{r.reviewedBy}</div>}
                </>
              )}
          </td>
          <td style={{ ...cell, textAlign: 'end' }}>
            {r.status === 'pending' && (
              <Btn size="sm" onClick={() => setReview({
                request: r,
                staffNote: '',
                startDate: r.freeze?.startDate ? toLocalDateString(r.freeze.startDate) : '',
                days: r.freeze?.days ?? '',
              })}>
                {t('Review')}
              </Btn>
            )}
          </td>
        </tr>
      ))}
    </Table>
  );

  const emptyMessage = {
    orders: view === 'open'
      ? t('No orders waiting')
      : view === 'to_verify'
        ? t('No payments to check')
        : view === 'needs_attention' ? t('No card payments need you') : t('No finished orders yet'),
    bookings: t('No class bookings in the next 7 days'),
    requests: view === 'open' ? t('No requests waiting') : t('No answered requests yet'),
  }[tab];

  return (
    <Layout>
      <PageHeader title={t('App inbox')} backTo="/checkin" backLabel={t('Check In')} />
      <div className="page-wrap" style={{ paddingTop: 20, paddingBottom: 40 }}>
        <p style={{ fontSize: 13, color: 'var(--t3)', margin: '0 0 16px', display: 'flex', gap: 8, alignItems: 'center' }}>
          <Smartphone size={16} aria-hidden />
          {t('What members asked for in the gym app. Take payment the usual way: the order closes by itself once the sale is recorded.')}
        </p>
        <Tabs tabs={tabs} active={tab} onChange={setTab} />
        {tab !== 'bookings' && (
          <div style={{ marginBottom: 12 }}>
            <FilterTabs
              options={[
                { value: 'open', label: t('Open') },
                ...(tab === 'orders'
                  ? [
                    { value: 'to_verify', label: summary?.toVerify ? `${t('To verify')} (${summary.toVerify})` : t('To verify') },
                    ...(summary?.needsAttention
                      ? [{ value: 'needs_attention', label: `${t('Paid, needs you')} (${summary.needsAttention})` }]
                      : []),
                  ]
                  : []),
                { value: 'closed', label: t('History') },
              ]}
              active={view}
              onChange={setView}
            />
          </div>
        )}
        <Card noPad>
          {loading ? (
            <div style={{ padding: 32, display: 'flex', justifyContent: 'center' }}><Spinner /></div>
          ) : rows.length === 0 ? (
            <EmptyState message={emptyMessage} />
          ) : tab === 'orders' ? renderOrders() : tab === 'bookings' ? renderBookings() : renderRequests()}
        </Card>
      </div>

      <VerifyPaymentModal
        order={verifyTarget}
        onClose={() => setVerifyTarget(null)}
        onDone={() => { setVerifyTarget(null); load(); }}
      />

      <RefundModal
        order={refundTarget}
        onClose={() => setRefundTarget(null)}
        onDone={() => { setRefundTarget(null); load(); }}
      />

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={doCancel}
        loading={Boolean(busyId)}
        danger
        title={cancelTarget?.kind === 'booking' ? t('Cancel this booking?') : t('Cancel this order?')}
        message={[
          t('{name} will see it as cancelled in the app.', { name: cancelTarget?.name || t('The member') }),
          cancelTarget?.paid && t('They already paid at the gym. Cancelling does not return the money or remove the sale.'),
        ].filter(Boolean).join(' ')}
        confirmLabel={t('Cancel it')}
      />

      <Modal
        open={Boolean(review)}
        onClose={() => !busyId && setReview(null)}
        title={review?.request.type === 'freeze' ? t('Freeze request') : t('PT request')}
        size="md"
        footer={(
          <>
            <Btn variant="ghost" size="sm" disabled={Boolean(busyId)} onClick={() => submitReview('deny')}>{t('Decline')}</Btn>
            <Btn size="sm" disabled={Boolean(busyId)} onClick={() => submitReview('approve')}>
              {review?.request.type === 'freeze' ? t('Approve and freeze') : t('Approve')}
            </Btn>
          </>
        )}
      >
        {review && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ fontSize: 13, color: 'var(--t2)' }}>
              <strong>{review.request.member.name}</strong>
              {review.request.note ? ` · “${review.request.note}”` : ''}
            </div>
            {review.request.type === 'freeze' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Input type="date" label={t('Start date')} value={review.startDate}
                  onChange={(e) => setReview((r) => ({ ...r, startDate: e.target.value }))} />
                <Input type="number" min={1} label={t('Days')} value={review.days}
                  onChange={(e) => setReview((r) => ({ ...r, days: e.target.value }))} />
              </div>
            )}
            {review.request.type === 'pt_session' && review.request.pt?.preferredTime && (
              <div style={{ fontSize: 13 }}>{t('When: {time}', { time: review.request.pt.preferredTime })}</div>
            )}
            <Textarea
              label={t('Note to the member (optional)')}
              value={review.staffNote}
              maxLength={500}
              placeholder={review.request.type === 'pt_session' ? t('e.g. Coach Sara, Tuesday 6 pm') : ''}
              onChange={(e) => setReview((r) => ({ ...r, staffNote: e.target.value }))}
            />
            {review.request.type === 'freeze' && (
              <p style={{ fontSize: 12, color: 'var(--t4)', margin: 0 }}>
                {t("Approving freezes the member's package now, using the package's freeze days.")}
              </p>
            )}
          </div>
        )}
      </Modal>
    </Layout>
  );
}

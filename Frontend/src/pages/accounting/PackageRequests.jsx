import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import useLocationPage from '../../hooks/useLocationPage';
import Layout from '../../components/Layout';
import { PageHeader, Card, Table, Badge, Btn, ConfirmDialog, EmptyState, Modal, Pagination, CAIRO_ZONE } from '../../components/ui';
import { getPackageExceptions, updatePackageExceptionStatus } from '../../api/endpoints';
import SalesManagerSection from '../../components/accounting/SalesManagerSection';
import PackageAcceptModal from '../../components/accounting/PackageAcceptModal';
import { useWalkthrough } from '../../tutorials/walkthrough-context';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { hasAccess } from '../../lib/access';
import { formatPaymentMethods } from '../../lib/paymentMethods';
import { packageDurationLabel } from '../../lib/packageDuration';

const PAGE_SIZE = 10;

const CAIRO_DATE = { timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric' };
const CAIRO_DATETIME = {
  timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
};

/** Cairo-zone date helpers that follow the active language (English output matches the shared ui helpers). */
function useCairoDates() {
  const { fmtDate: formatDate, fmtDateTime: formatDateTime } = useFormat();
  return {
    fmtDate: (v) => (v ? formatDate(v, CAIRO_DATE, 'en-GB') : '—'),
    fmtDateTime: (v) => (v ? formatDateTime(v, CAIRO_DATETIME, 'en-US') : '—'),
  };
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

function DetailRow({ label, value }) {
  return (
    <div style={{ background: 'var(--card)', padding: '10px 14px' }}>
      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--t4)', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{value ?? '—'}</div>
    </div>
  );
}

function RequestDetailModal({ request, open, onClose, isReviewer, onApprove, onReject }) {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  const { fmtDate, fmtDateTime } = useCairoDates();
  if (!open || !request) return null;

  const fmtMoney = (v) => (typeof v === 'number' ? fmtNumber(v) : v);
  const isPending = request.status === 'pending';
  const memberId = request.member?.systemId ?? request.member?._id;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={request.hasException ? t('Package Exception Request') : t('Package Request')}
      size="lg"
      footer={
        isPending && isReviewer ? (
          <div data-walkthrough="pkg-request-actions" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Btn variant="ghost" size="sm" onClick={onClose}>{t('Close')}</Btn>
            <Btn variant="danger" size="sm" onClick={() => onReject(request)}>{t('Reject')}</Btn>
            <Btn variant="success" size="sm" onClick={() => onApprove(request)}>{t('Approve')}</Btn>
          </div>
        ) : (
          <Btn variant="ghost" size="sm" onClick={onClose}>{t('Close')}</Btn>
        )
      }
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 16 }}>
        <Badge status={request.status} />
        {request.hasException && <ExceptionFlag />}
        {!request.hasException && (
          <span style={{ fontSize: 11, color: 'var(--t4)', fontWeight: 600 }}>{t('Standard catalog request')}</span>
        )}
      </div>

      {request.notificationMessage && (
        <p style={{ fontSize: 13, color: 'var(--t2)', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: '10px 12px', marginBottom: 16, lineHeight: 1.5 }}>
          {request.notificationMessage}
        </p>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 1, background: 'var(--border)', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden', marginBottom: 16 }}>
        <DetailRow label={t('Member')} value={
          memberId
            ? <Link to={`/members/${memberId}`} style={{ color: 'var(--blue)', textDecoration: 'none' }}>{request.member?.name ?? '—'}</Link>
            : (request.member?.name ?? '—')
        } />
        <DetailRow label={t('Submitted')} value={fmtDateTime(request.createdAt)} />
        <DetailRow label={t('Based On')} value={request.basePackage?.name} />
        {request.reviewedBy && <DetailRow label={t('Reviewed By')} value={request.reviewedBy.name} />}
      </div>

      {isPending && request.proposedBy && (
        <SalesManagerSection salesManager={request.proposedBy} />
      )}

      <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
        {request.hasException ? t('Proposed Terms (Exception)') : t('Package Terms')}
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 1, background: 'var(--border)', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden', marginBottom: request.reason || request.reviewNote ? 16 : 0 }}>
        <DetailRow label={t('Package Name')} value={request.name} />
        <DetailRow label={t('Activity')} value={request.activityType} />
        <DetailRow label={t('Duration')} value={packageDurationLabel(t, request.duration)} />
        <DetailRow label={t('Price (EGP)')} value={fmtMoney(request.price)} />
        <DetailRow label={t('Price Paid (EGP)')} value={fmtMoney(request.pricePaid)} />
        <DetailRow label={t('Payment method')} value={formatPaymentMethods(request.paymentPlan, t)} />
        {request.paymentPlan?.mode && request.paymentPlan.mode !== 'full' && (
          <DetailRow
            label={t('Payment plan')}
            value={request.paymentPlan.mode === 'deposit' ? t('Deposit (settle later)') : t('Installments')}
          />
        )}
        <DetailRow label={t('Discount %')} value={request.discountPercent ? `${request.discountPercent}%` : '0%'} />
        <DetailRow label={t('Freeze Limit')} value={t('{count} days', { count: request.freezeLimitDays ?? 0 })} />
        <DetailRow label={t('Invitation Slots')} value={request.invitationLimit ?? 0} />
        <DetailRow label={t('Renewal Discount')} value={request.renewalDiscountPercent ? `${request.renewalDiscountPercent}%` : t('None')} />
        <DetailRow label={t('Start Date')} value={request.startDate ? fmtDate(request.startDate) : t('Today')} />
      </div>

      {request.description && (
        <p style={{ fontSize: 12, color: 'var(--t2)', marginBottom: 12 }}>
          <strong style={{ color: 'var(--t3)' }}>{t('Description:')}</strong> {request.description}
        </p>
      )}

      {request.reason && (
        <div style={{ fontSize: 12, color: 'var(--t2)', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: '10px 12px', marginBottom: request.reviewNote ? 12 : 0 }}>
          <span style={{ fontWeight: 700, color: 'var(--t4)', textTransform: 'uppercase', fontSize: 10, letterSpacing: '0.4px' }}>{t('Reason:')} </span>
          {request.reason}
        </div>
      )}

      {request.reviewNote && (
        <div style={{ fontSize: 12, color: 'var(--t2)', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: '10px 12px' }}>
          <span style={{ fontWeight: 700, color: 'var(--t4)', textTransform: 'uppercase', fontSize: 10, letterSpacing: '0.4px' }}>{t('Review Note:')} </span>
          {request.reviewNote}
        </div>
      )}
    </Modal>
  );
}

export default function PackageRequests() {
  const { t } = useI18n();
  const { fmtDateTime } = useCairoDates();
  usePageTitle(t('Package Requests'));
  const { user } = useAuth();
  const [pending, setPending] = useState([]);
  const [resolved, setResolved] = useState([]);
  const [pendingPagination, setPendingPagination] = useState({ page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
  const [resolvedPagination, setResolvedPagination] = useState({ page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
  const [pendingPage, setPendingPage] = useLocationPage();
  const [resolvedPage, setResolvedPage] = useLocationPage();
  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingResolved, setLoadingResolved] = useState(true);
  const [selected, setSelected] = useState(null);
  const [acceptRequest, setAcceptRequest] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);

  const isReviewer = hasAccess(user, 'package_approvals')
    || ['Accountant', 'Owner', 'General Manager'].includes(user?.role);
  const { isActive, currentStep } = useWalkthrough();
  const tourOpenedRequest = useRef(false);

  useEffect(() => {
    const open = isActive && currentStep?.reveal === 'package-request';
    const frame = requestAnimationFrame(() => {
      if (open && pending[0]) {
        tourOpenedRequest.current = true;
        setSelected(pending[0]);
        return;
      }
      if (!open && tourOpenedRequest.current) {
        tourOpenedRequest.current = false;
        setSelected(null);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [isActive, currentStep?.reveal, pending]);

  const fetchPending = useCallback(async () => {
    setLoadingPending(true);
    try {
      const res = await getPackageExceptions({ status: 'pending', page: pendingPage, limit: PAGE_SIZE });
      setPending(res.data.requests ?? []);
      setPendingPagination(res.data.pagination ?? { page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
    } catch {
      toast.error(t('Failed to load package requests.'));
    } finally {
      setLoadingPending(false);
    }
  }, [pendingPage, t]);

  const fetchResolved = useCallback(async () => {
    setLoadingResolved(true);
    try {
      const res = await getPackageExceptions({ status: 'resolved', page: resolvedPage, limit: PAGE_SIZE });
      setResolved(res.data.requests ?? []);
      setResolvedPagination(res.data.pagination ?? { page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
    } catch {
      toast.error(t('Failed to load request history.'));
    } finally {
      setLoadingResolved(false);
    }
  }, [resolvedPage, t]);

  const fetchRequests = useCallback(() => {
    fetchPending();
    fetchResolved();
  }, [fetchPending, fetchResolved]);

  useLocationEffect(() => { fetchPending(); }, [fetchPending]);
  useLocationEffect(() => { fetchResolved(); }, [fetchResolved]);

  const handleAction = async () => {
    if (!confirm) return;
    setActionLoading(true);
    try {
      await updatePackageExceptionStatus(confirm.id, confirm.status);
      toast.success(confirm.status === 'rejected' ? t('Request rejected.') : t('Request {status}.', { status: confirm.status }));
      setConfirm(null);
      setSelected(null);
      setAcceptRequest(null);
      fetchRequests();
    } catch (e) {
      if (e.normalized?.status !== 403 && e.normalized?.status !== 429) {
        toast.error(e.normalized?.message || e.response?.data?.message || t('Action failed.'));
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleAccept = async () => {
    if (!acceptRequest) return;
    setActionLoading(true);
    try {
      await updatePackageExceptionStatus(acceptRequest._id, 'accepted');
      toast.success(t('Request accepted.'));
      setAcceptRequest(null);
      setSelected(null);
      fetchRequests();
    } catch (e) {
      if (e.normalized?.status !== 403 && e.normalized?.status !== 429) {
        toast.error(e.normalized?.message || e.response?.data?.message || t('Action failed.'));
      }
    } finally {
      setActionLoading(false);
    }
  };

  const openRequest = (request) => setSelected(request);

  const rowStyle = {
    borderBottom: '1px solid var(--border)',
    cursor: 'pointer',
  };

  const headers = [t('Member'), t('Package'), t('Type'), t('Proposed By'), t('Price Paid'), t('Payment method'), t('Submitted'), t('Status')];

  const renderRow = (r) => (
    <tr
      key={r._id}
      className="tbl-row"
      style={rowStyle}
      onClick={() => openRequest(r)}
      onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg)'; }}
      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
    >
      <td style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{r.member?.name ?? '—'}</td>
      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>
        {r.name}
        <div style={{ fontSize: 10, color: 'var(--t4)' }}>{t('Based on: {name}', { name: r.basePackage?.name ?? '—' })}</div>
      </td>
      <td style={{ padding: '10px 14px' }}>
        {r.hasException ? <ExceptionFlag /> : <span style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Standard')}</span>}
      </td>
      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{r.proposedBy?.name ?? '—'}</td>
      <td style={{ padding: '10px 14px', fontSize: 12, fontWeight: 700, color: 'var(--green)' }}><bdi>EGP {r.pricePaid}</bdi></td>
      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{formatPaymentMethods(r.paymentPlan, t)}</td>
      <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--t4)' }}>{fmtDateTime(r.createdAt)}</td>
      <td style={{ padding: '10px 14px' }}><Badge status={r.status} /></td>
    </tr>
  );

  return (
    <Layout>
      <PageHeader
        walkthrough="pkg-requests-header"
        title={t('Package Requests')}
        backTo={hasAccess(user, 'management') ? '/management' : undefined}
        backLabel={hasAccess(user, 'management') ? t('Management') : undefined}
      />

      <div className="page-wrap" data-walkthrough="pkg-requests-board" style={{ paddingTop: 20, paddingBottom: 32 }}>
        <div data-walkthrough="pkg-requests-pending">
        <Card noPad style={{ marginBottom: 16 }}>
          <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{t('Pending ({count})', { count: pendingPagination.total })}</span>
            {pendingPagination.total > 0 && isReviewer && (
              <span style={{ fontSize: 11, background: 'var(--amber-bg)', color: 'var(--amber)', border: '1px solid var(--amber-bd)', padding: '2px 8px', borderRadius: 4, fontWeight: 600 }}>{t('Needs Review')}</span>
            )}
          </div>
          {!pending.length && !loadingPending
            ? <EmptyState message={t('No pending package requests')} />
            : <>
            <Table loading={loadingPending} skeletonRows={3} headers={headers}>
              {pending.map(renderRow)}
            </Table>
            <Pagination
              page={pendingPagination.page}
              totalPages={pendingPagination.totalPages}
              total={pendingPagination.total}
              pageSize={pendingPagination.limit ?? PAGE_SIZE}
              onPageChange={setPendingPage}
            />
            </>
          }
        </Card>
        </div>

        <Card noPad>
          <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{t('History ({count})', { count: resolvedPagination.total })}</span>
          </div>
          {!resolved.length && !loadingResolved
            ? <EmptyState message={t('No resolved requests')} />
            : <>
            <Table loading={loadingResolved} headers={[...headers.slice(0, 4), t('Reviewed By'), ...headers.slice(4)]}>
              {resolved.map(r => (
                <tr
                  key={r._id}
                  className="tbl-row"
                  style={rowStyle}
                  onClick={() => openRequest(r)}
                  onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg)'; }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                >
                  <td style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{r.member?.name ?? '—'}</td>
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{r.name}</td>
                  <td style={{ padding: '10px 14px' }}>
                    {r.hasException ? <ExceptionFlag /> : <span style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Standard')}</span>}
                  </td>
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{r.proposedBy?.name ?? '—'}</td>
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{r.reviewedBy?.name ?? '—'}</td>
                  <td style={{ padding: '10px 14px', fontSize: 12, fontWeight: 700, color: 'var(--green)' }}><bdi>EGP {r.pricePaid}</bdi></td>
                  <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{formatPaymentMethods(r.paymentPlan, t)}</td>
                  <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--t4)' }}>{fmtDateTime(r.createdAt)}</td>
                  <td style={{ padding: '10px 14px' }}><Badge status={r.status} /></td>
                </tr>
              ))}
            </Table>
            <Pagination
              page={resolvedPagination.page}
              totalPages={resolvedPagination.totalPages}
              total={resolvedPagination.total}
              pageSize={resolvedPagination.limit ?? PAGE_SIZE}
              onPageChange={setResolvedPage}
            />
            </>
          }
        </Card>
      </div>

      <RequestDetailModal
        request={selected}
        open={!!selected}
        onClose={() => setSelected(null)}
        isReviewer={isReviewer}
        onApprove={(r) => { setSelected(null); setAcceptRequest(r); }}
        onReject={(r) => setConfirm({ id: r._id, status: 'rejected' })}
      />

      <PackageAcceptModal
        request={acceptRequest}
        open={!!acceptRequest}
        onClose={() => setAcceptRequest(null)}
        onConfirm={handleAccept}
        loading={actionLoading}
      />

      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={handleAction}
        title={t('Reject Package Request')}
        message={t('Are you sure you want to reject this package request?')}
        confirmLabel={t('Reject')}
        danger
        loading={actionLoading}
      />
    </Layout>
  );
}

import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import usePageTitle from '../../hooks/usePageTitle';
import Layout from '../../components/Layout';
import { PageHeader, Card, Table, Badge, Btn, EmptyState, ConfirmDialog, Pagination, CAIRO_ZONE } from '../../components/ui';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import {
  getTaskAssignmentRequests,
  acceptTaskAssignmentRequest,
  rejectTaskAssignmentRequest,
} from '../../api/endpoints';

const PAGE_SIZE = 10;

export default function TaskAssignmentRequestsPage() {
  const { t } = useI18n();
  const { fmtDateTime: fmtLocaleDateTime } = useFormat();
  const fmtDateTime = (d) => (d ? fmtLocaleDateTime(d, {
    timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
  }, 'en-US') : '—');
  usePageTitle(t('Task Requests'));
  const { user } = useAuth();
  const canReview = ['Owner', 'General Manager'].includes(user?.role);

  const [pending, setPending] = useState([]);
  const [resolved, setResolved] = useState([]);
  const [pendingPagination, setPendingPagination] = useState({ page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
  const [resolvedPagination, setResolvedPagination] = useState({ page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
  const [pendingPage, setPendingPage] = useState(1);
  const [resolvedPage, setResolvedPage] = useState(1);
  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingResolved, setLoadingResolved] = useState(true);
  const [confirm, setConfirm] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);

  const fetchPending = useCallback(async () => {
    setLoadingPending(true);
    try {
      const res = await getTaskAssignmentRequests({ status: 'pending', page: pendingPage, limit: PAGE_SIZE });
      setPending(res.data.requests ?? []);
      setPendingPagination(res.data.pagination ?? { page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
    } catch {
      toast.error(t('Failed to load pending requests.'));
    } finally {
      setLoadingPending(false);
    }
  }, [t, pendingPage]);

  const fetchResolved = useCallback(async () => {
    setLoadingResolved(true);
    try {
      const res = await getTaskAssignmentRequests({ status: 'resolved', page: resolvedPage, limit: PAGE_SIZE });
      setResolved(res.data.requests ?? []);
      setResolvedPagination(res.data.pagination ?? { page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
    } catch {
      toast.error(t('Failed to load request history.'));
    } finally {
      setLoadingResolved(false);
    }
  }, [t, resolvedPage]);

  useEffect(() => { fetchPending(); }, [fetchPending]);
  useEffect(() => { fetchResolved(); }, [fetchResolved]);

  const handleAction = async () => {
    if (!confirm) return;
    setActionLoading(true);
    try {
      if (confirm.status === 'accepted') {
        await acceptTaskAssignmentRequest(confirm.id);
        toast.success(t('Request accepted.'));
      } else {
        await rejectTaskAssignmentRequest(confirm.id);
        toast.success(t('Request rejected.'));
      }
      setConfirm(null);
      fetchPending();
      fetchResolved();
    } catch (e) {
      toast.error(e.response?.data?.message ?? t('Action failed.'));
    } finally {
      setActionLoading(false);
    }
  };

  const headers = canReview
    ? [t('Members'), t('Assign To'), t('Type'), t('Requested By'), t('Submitted'), t('Status'), t('Actions')]
    : [t('Members'), t('Assign To'), t('Type'), t('Requested By'), t('Submitted'), t('Status')];

  const memberSummary = (r) => {
    const count = r.members?.length || 0;
    if (count === 1) return r.members[0]?.name || '—';
    return t('{count} members', { count });
  };

  const kindLabel = (kind) => (kind === 'coach' ? t('Coach') : t('Sales'));

  const renderRows = (rows, { showActions = false } = {}) => rows.map((r) => (
    <tr
      key={r._id}
      style={{ borderBottom: '1px solid var(--border)' }}
      onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
    >
      <td style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{memberSummary(r)}</td>
      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{r.assignedTo?.name ?? '—'}</td>
      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{kindLabel(r.kind)}</td>
      <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>{r.requestedBy?.name ?? '—'}</td>
      <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--t4)' }}>{fmtDateTime(r.createdAt)}</td>
      <td style={{ padding: '10px 14px' }}><Badge status={r.status} /></td>
      {showActions && (
        <td style={{ padding: '10px 14px' }}>
          {r.status === 'pending' ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Btn variant="success" size="xs" onClick={() => setConfirm({ id: r._id, status: 'accepted' })}>{t('Accept')}</Btn>
              <Btn variant="danger" size="xs" onClick={() => setConfirm({ id: r._id, status: 'rejected' })}>{t('Reject')}</Btn>
            </div>
          ) : '—'}
        </td>
      )}
    </tr>
  ));

  return (
    <Layout>
      <PageHeader
        title={t('Task Requests')}
        backTo="/tasks"
        backLabel={t('Tasks')}
      />

      <div className="page-wrap" style={{ paddingTop: 20, paddingBottom: 32 }}>
        <Card noPad style={{ marginBottom: 16 }}>
          <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{t('Pending ({count})', { count: pendingPagination.total })}</span>
            {pendingPagination.total > 0 && (
              <span style={{ fontSize: 11, background: 'var(--amber-bg)', color: 'var(--amber)', border: '1px solid var(--amber-bd)', padding: '2px 8px', borderRadius: 4, fontWeight: 600 }}>
                {t('Needs Review')}
              </span>
            )}
          </div>
          {!pending.length && !loadingPending
            ? <EmptyState message={t('No pending requests')} />
            : (
              <>
                <Table loading={loadingPending} skeletonRows={3} headers={headers}>
                  {renderRows(pending, { showActions: canReview })}
                </Table>
                <Pagination
                  page={pendingPagination.page}
                  totalPages={pendingPagination.totalPages}
                  total={pendingPagination.total}
                  pageSize={pendingPagination.limit ?? PAGE_SIZE}
                  onPageChange={setPendingPage}
                />
              </>
            )}
        </Card>

        <Card noPad>
          <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{t('History ({count})', { count: resolvedPagination.total })}</span>
          </div>
          {!resolved.length && !loadingResolved
            ? <EmptyState message={t('No resolved requests')} />
            : (
              <>
                <Table
                  loading={loadingResolved}
                  headers={[t('Members'), t('Assign To'), t('Type'), t('Requested By'), t('Submitted'), t('Status')]}
                >
                  {renderRows(resolved)}
                </Table>
                <Pagination
                  page={resolvedPagination.page}
                  totalPages={resolvedPagination.totalPages}
                  total={resolvedPagination.total}
                  pageSize={resolvedPagination.limit ?? PAGE_SIZE}
                  onPageChange={setResolvedPage}
                />
              </>
            )}
        </Card>
      </div>

      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={handleAction}
        title={confirm?.status === 'accepted' ? t('Accept Request') : t('Reject Request')}
        message={confirm?.status === 'accepted'
          ? t('Accepting will transfer the members and create the task.')
          : t('Rejecting will discard this task assignment request.')}
        confirmLabel={confirm?.status === 'accepted' ? t('Accept') : t('Reject')}
        danger={confirm?.status === 'rejected'}
        loading={actionLoading}
      />
    </Layout>
  );
}

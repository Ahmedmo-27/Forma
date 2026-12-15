import { useState, useCallback } from 'react';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import useLocationPage from '../../hooks/useLocationPage';
import Layout from '../../components/Layout';
import {
  PageHeader, Card, CardHeader, Btn,
  Spinner, Modal, ConfirmDialog, Table, EmptyState, CAIRO_ZONE, Pagination,
} from '../../components/ui';
import PackageForm, {
  EMPTY_PACKAGE_FORM,
  validatePackageForm,
  packageFormToPayload,
  packageToForm,
  packageEligibilityLabel,
} from '../../components/PackageForm';
import { getPackages, createPackage, updatePackage, deletePackage } from '../../api/endpoints';
import { Package } from 'lucide-react';
import { useTourReveal } from '../../tutorials/walkthrough-context';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { useTenant } from '../../context/TenantContext';
import { useAuth } from '../../context/AuthContext';
import { hasAccess } from '../../lib/access';
import { packageDurationLabel } from '../../lib/packageDuration';

const PAGE_SIZE = 15;

const ACTIVITY_COLOR = {
  gym:     { bg: '#eff6ff', color: '#2563eb', border: '#bfdbfe' },
  sessions: { bg: '#fff7ed', color: '#ea580c', border: '#fed7aa' },
};
function ActivityBadge({ type, categoryName }) {
  const { t } = useI18n();
  const c = ACTIVITY_COLOR[type] ?? { bg: 'var(--slate-bg)', color: 'var(--slate)', border: 'var(--slate-bd)' };
  const label = type === 'sessions' && categoryName
    ? `${t('sessions')} · ${categoryName}`
    : t(type);
  return (
    <span style={{
      display: 'inline-block', padding: '2px 8px', borderRadius: 4,
      fontSize: 11, fontWeight: 600, letterSpacing: '0.3px', textTransform: 'capitalize',
      background: c.bg, color: c.color, border: `1px solid ${c.border}`,
    }}>{label}</span>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
function inclusionsLabel(pkg, t) {
  if (pkg.opensAllSessions) return t('All-access (open gym + every session)');
  const opens = pkg.opensSessionIds || [];
  const cats = pkg.opensCategoryIds || [];
  const hasPool = opens.length > 0 || cats.length > 0;
  const openGym = pkg.includesOpenGym !== false;
  const catNames = cats.map((c) => c?.name || c).filter(Boolean);
  // Split package: "Upper body 2 · Mid 3 · Lower 5" (names from the populated session/category refs).
  const names = new Map([...opens, ...cats].map((ref) => [String(ref?._id || ref), ref?.name]));
  const split = (pkg.sessionAllocations || [])
    .map((line) => `${names.get(String(line.refId)) || '?'} ${line.credits}`);
  const sessionBit = hasPool && split.length
    ? t('{credits} credits · {split}', { credits: pkg.sessionCredits || 0, split: split.join(' · ') })
    : hasPool
    ? (catNames.length
      ? t('{credits} credits · {cats}', { credits: pkg.sessionCredits || 0, cats: catNames.join(', ') })
      : t('{count} session credits', { count: pkg.sessionCredits || 0 }))
    : null;
  if (!hasPool && openGym) return t('Open gym');
  if (hasPool && !openGym) return sessionBit;
  if (hasPool && openGym) return `${t('Open gym')} + ${sessionBit}`;
  return '—';
}

export default function ManagePackages() {
  const { t } = useI18n();
  const { fmtDate, fmtNumber } = useFormat();
  const { hasSessions } = useTenant();
  const { user } = useAuth();
  usePageTitle(t('Packages'));
  const canCreate = hasAccess(user, 'packages_create');
  const canUpdate = hasAccess(user, 'packages_update');
  const canDelete = hasAccess(user, 'packages_delete');
  const fmtCreated = (d) => (d ? fmtDate(d, {
    timeZone: CAIRO_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }, 'en-GB') : '—');

  const [packages, setPackages] = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [page, setPage] = useLocationPage();
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });

  const [showCreate,    setShowCreate]    = useState(false);
  useTourReveal('new-package', () => { if (canCreate) setShowCreate(true); }, () => setShowCreate(false));
  const [createForm,    setCreateForm]    = useState(EMPTY_PACKAGE_FORM);
  const [createErrors,  setCreateErrors]  = useState({});
  const [creating,      setCreating]      = useState(false);

  const [editTarget,  setEditTarget]  = useState(null);
  const [editForm,    setEditForm]    = useState(EMPTY_PACKAGE_FORM);
  const [editErrors,  setEditErrors]  = useState({});
  const [editing,     setEditing]     = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting,     setDeleting]     = useState(false);

  const load = useCallback(async (override = {}) => {
    const pageNum = override.page ?? page;
    setLoading(true);
    try {
      const res = await getPackages({ page: pageNum, limit: PAGE_SIZE });
      setPackages(res.data.packages ?? []);
      setPagination(res.data.pagination ?? { page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
    } catch { toast.error(t('Failed to load packages')); }
    finally { setLoading(false); }
  }, [page, t]);

  useLocationEffect(() => { load(); }, [load]);

  // ── Create ──────────────────────────────────────────────────────────────
  const handleCreate = async () => {
    const errs = validatePackageForm(createForm);
    if (Object.keys(errs).length) { setCreateErrors(errs); return; }
    setCreating(true);
    try {
      await createPackage(packageFormToPayload(createForm));
      toast.success(t('Package created'));
      setShowCreate(false);
      setCreateForm(EMPTY_PACKAGE_FORM);
      setCreateErrors({});
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to create package'));
    } finally { setCreating(false); }
  };

  // ── Edit ────────────────────────────────────────────────────────────────
  const openEdit = pkg => {
    setEditTarget(pkg);
    setEditForm(packageToForm(pkg));
    setEditErrors({});
  };

  const handleEdit = async () => {
    const errs = validatePackageForm(editForm);
    if (Object.keys(errs).length) { setEditErrors(errs); return; }
    setEditing(true);
    try {
      const res = await updatePackage(editTarget._id, packageFormToPayload(editForm));
      const updated = res.data?.package;
      toast.success(t('Package updated'));
      setEditTarget(null);
      await load();
      if (updated?._id) {
        setPackages((prev) => prev.map((pkg) => (pkg._id === updated._id ? { ...pkg, ...updated } : pkg)));
      }
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to update package'));
    } finally { setEditing(false); }
  };

  // ── Delete ───────────────────────────────────────────────────────────────
  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deletePackage(deleteTarget._id);
      toast.success(t('Package deactivated'));
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to delete package'));
    } finally { setDeleting(false); }
  };

  return (
    <Layout>
      <PageHeader
        walkthrough="packages-header"
        title={t('Packages')}
        backTo="/management"
        backLabel={t('Management')}
      >
        {canCreate && (
        <span data-walkthrough="packages-new">
        <Btn variant="blue" size="sm" onClick={() => { setCreateForm(EMPTY_PACKAGE_FORM); setCreateErrors({}); setShowCreate(true); }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
          {t('New Package')}
        </Btn>
        </span>
        )}
      </PageHeader>

      <div className="page-wrap" data-walkthrough="packages-board" style={{ paddingTop: 20, paddingBottom: 32 }}>
        <Card noPad>
          <CardHeader title={t('Active Packages ({count})', { count: pagination.total })} />
          <Table
            headers={[
              t('Name'),
              t('Activity'),
              t('Duration'),
              t('Access Type'),
              ...(hasSessions ? [t('Includes')] : []),
              t('Price'),
              t('Branches'),
              t('Freeze'),
              t('Invites'),
              t('Discount'),
              t('Created'),
              '',
            ]}
            loading={loading} skeletonRows={4}
          >
            {!loading && packages.length === 0 && (
              <tr><td colSpan={hasSessions ? 12 : 11}><EmptyState icon={Package} message={t('No packages yet')} sub={t('Create your first package above')} /></td></tr>
            )}
            {packages.map(pkg => (
              <tr key={pkg._id} style={{ borderBottom: '1px solid var(--border)' }}
                onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
              >
                <td style={{ padding: '11px 14px', fontWeight: 600, color: 'var(--t1)', fontSize: 13 }}>
                  {pkg.name}
                  {pkg.description && (
                    <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 2, fontWeight: 400 }}>
                      {pkg.description.length > 60 ? pkg.description.slice(0, 60) + '…' : pkg.description}
                    </div>
                  )}
                </td>
                <td style={{ padding: '11px 14px' }}>
                  <ActivityBadge
                    type={pkg.activityType === 'sessions' ? 'sessions' : 'gym'}
                    categoryName={pkg.categoryId?.name}
                  />
                </td>
                <td style={{ padding: '11px 14px', color: 'var(--t2)', fontSize: 13 }}>{packageDurationLabel(t, pkg.duration)}</td>
                <td style={{ padding: '11px 14px', color: 'var(--t2)', fontSize: 13 }}>
                  {pkg.accessType === 'sessions'
                    ? t('{count} sessions', { count: pkg.sessionLimit || 0 })
                    : t('Unlimited')}
                </td>
                {hasSessions && (
                  <td style={{ padding: '11px 14px', color: 'var(--t2)', fontSize: 12 }}>
                    {inclusionsLabel(pkg, t)}
                  </td>
                )}
                <td style={{ padding: '11px 14px', fontWeight: 700, color: 'var(--t1)', fontSize: 13 }}>
                  {fmtNumber(pkg.price)} EGP
                </td>
                <td style={{ padding: '11px 14px', color: 'var(--t2)', fontSize: 12, maxWidth: 160 }}>
                  {t(packageEligibilityLabel(pkg))}
                </td>
                <td style={{ padding: '11px 14px', color: 'var(--t2)', fontSize: 13 }}>
                  {pkg.freezeLimitDays > 0 ? t('{count}d', { count: pkg.freezeLimitDays }) : <span style={{ color: 'var(--t4)' }}>—</span>}
                </td>
                <td style={{ padding: '11px 14px', color: 'var(--t2)', fontSize: 13 }}>
                  {pkg.invitationLimit > 0 ? pkg.invitationLimit : <span style={{ color: 'var(--t4)' }}>—</span>}
                </td>
                <td style={{ padding: '11px 14px', fontSize: 13 }}>
                  {pkg.renewalDiscountPercent > 0
                    ? <span style={{ color: 'var(--green)', fontWeight: 600 }}>{pkg.renewalDiscountPercent}%</span>
                    : <span style={{ color: 'var(--t4)' }}>—</span>}
                </td>
                <td style={{ padding: '11px 14px', color: 'var(--t4)', fontSize: 12 }}>{fmtCreated(pkg.createdAt)}</td>
                <td style={{ padding: '11px 14px' }}>
                  {(canUpdate || canDelete) && (
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    {canUpdate && <Btn variant="outline" size="xs" onClick={() => openEdit(pkg)}>{t('Edit')}</Btn>}
                    {canDelete && <Btn variant="danger"  size="xs" onClick={() => setDeleteTarget(pkg)}>{t('Delete')}</Btn>}
                  </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
          <Pagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            pageSize={pagination.limit ?? PAGE_SIZE}
            onPageChange={setPage}
          />
        </Card>
      </div>

      {/* Create */}
      <Modal open={showCreate} onClose={() => setShowCreate(false)} title={t('New Package')} size="md"
        footer={<>
          <Btn variant="ghost" size="sm" onClick={() => setShowCreate(false)} disabled={creating}>{t('Cancel')}</Btn>
          <Btn variant="blue"  size="sm" onClick={handleCreate} disabled={creating}>
            {creating ? <Spinner size="sm" /> : t('Create Package')}
          </Btn>
        </>}
      >
        <PackageForm form={createForm} onChange={setCreateForm} errors={createErrors} />
      </Modal>

      {/* Edit */}
      <Modal open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title={t('Edit — {name}', { name: editTarget?.name ?? '' })} size="md"
        footer={<>
          <Btn variant="ghost" size="sm" onClick={() => setEditTarget(null)} disabled={editing}>{t('Cancel')}</Btn>
          <Btn variant="blue"  size="sm" onClick={handleEdit} disabled={editing}>
            {editing ? <Spinner size="sm" /> : t('Save Changes')}
          </Btn>
        </>}
      >
        <PackageForm
          form={editForm}
          onChange={setEditForm}
          errors={editErrors}
          packageId={editTarget?._id ? String(editTarget._id) : null}
        />
      </Modal>

      {/* Delete confirm */}
      <ConfirmDialog
        open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={handleDelete}
        title={t('Deactivate Package')}
        message={t('Deactivate "{name}"? It will no longer appear when assigning packages to members.', { name: deleteTarget?.name })}
        confirmLabel={t('Deactivate')} danger loading={deleting}
      />
    </Layout>
  );
}

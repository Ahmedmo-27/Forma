import { useState, useCallback, useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import Layout from '../../components/Layout';
import {
  PageHeader, Card, CardHeader, Btn, Spinner, Modal, ConfirmDialog,
  Table, EmptyState, Input, Textarea, Pagination,
} from '../../components/ui';
import {
  getSessionCategories, createSessionCategory, updateSessionCategory, deleteSessionCategory, getSessions,
} from '../../api/endpoints';
import { useTenant } from '../../context/TenantContext';
import { Tags } from 'lucide-react';
import { useI18n } from '../../i18n/useI18n';

const PAGE_SIZE = 20;
const EMPTY_FORM = { name: '', description: '', sessionIds: [] };

function validate(form, t) {
  const e = {};
  if (!form.name?.trim()) e.name = t('Name is required');
  else if (form.name.trim().length > 120) e.name = t('Name must not exceed 120 characters');
  if (form.description && form.description.trim().length > 1000) {
    e.description = t('Description must not exceed 1000 characters');
  }
  return e;
}

function CategoryFormFields({ form, onChange, errors, sessions, t }) {
  const toggleSession = (id, checked) => {
    const setIds = new Set(form.sessionIds || []);
    if (checked) setIds.add(id);
    else setIds.delete(id);
    onChange({ ...form, sessionIds: [...setIds] });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Input
        label={t('Name *')}
        value={form.name}
        error={errors.name}
        onChange={(e) => onChange({ ...form, name: e.target.value })}
        placeholder={t('e.g. Studio')}
      />
      <Textarea
        label={t('Description')}
        value={form.description}
        error={errors.description}
        onChange={(e) => onChange({ ...form, description: e.target.value })}
        rows={3}
      />
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginTop: 4 }}>
        {t('Sessions in this category')}
      </div>
      <p style={{ fontSize: 12, color: 'var(--t4)', margin: 0 }}>
        {t('Select existing sessions to include. A session can only belong to one category.')}
      </p>
      {sessions.length === 0 ? (
        <p style={{ fontSize: 12, color: 'var(--t3)', margin: 0 }}>
          {t('No sessions yet. Add sessions under Management → Sessions.')}
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 260, overflowY: 'auto' }}>
          {sessions.map((cls) => {
            const id = String(cls._id);
            const checked = (form.sessionIds || []).includes(id);
            const otherCategory = cls.categoryId && !checked
              ? (cls.categoryId?.name || null)
              : null;
            return (
              <label
                key={id}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '8px 10px', borderRadius: 8,
                  border: '1px solid var(--border)', cursor: 'pointer',
                  background: checked ? 'color-mix(in srgb, var(--navy) 6%, var(--card))' : 'var(--card)',
                }}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => toggleSession(id, e.target.checked)}
                />
                <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{cls.name}</span>
                {otherCategory && (
                  <span style={{ fontSize: 11, color: 'var(--t4)' }}>
                    {t('In {name}', { name: otherCategory })}
                  </span>
                )}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function ManageSessionCategories() {
  const { t } = useI18n();
  const { isGymSessionsMode } = useTenant();
  usePageTitle(t('Session categories'));

  const [categories, setCategories] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });

  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_FORM);
  const [createErrors, setCreateErrors] = useState({});
  const [creating, setCreating] = useState(false);

  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState(EMPTY_FORM);
  const [editErrors, setEditErrors] = useState({});
  const [editing, setEditing] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async (override = {}) => {
    const pageNum = override.page ?? page;
    setLoading(true);
    try {
      const res = await getSessionCategories({ page: pageNum, limit: PAGE_SIZE });
      setCategories(res.data.categories ?? []);
      setPagination(res.data.pagination ?? { page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
    } catch {
      toast.error(t('Failed to load categories'));
    } finally {
      setLoading(false);
    }
  }, [page, t]);

  useLocationEffect(() => { load(); }, [load]);

  useEffect(() => {
    getSessions({ limit: 200 })
      .then((res) => setSessions(res.data?.sessions || []))
      .catch(() => setSessions([]));
  }, []);

  if (!isGymSessionsMode) return <Navigate to="/management" replace />;

  const handleCreate = async () => {
    const errs = validate(createForm, t);
    if (Object.keys(errs).length) { setCreateErrors(errs); return; }
    setCreating(true);
    try {
      await createSessionCategory({
        name: createForm.name.trim(),
        description: createForm.description.trim() || null,
        sessionIds: createForm.sessionIds || [],
      });
      toast.success(t('Category created'));
      setShowCreate(false);
      setCreateForm(EMPTY_FORM);
      setCreateErrors({});
      const clsRes = await getSessions({ limit: 200 }).catch(() => null);
      if (clsRes) setSessions(clsRes.data?.sessions || []);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to create category'));
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (cat) => {
    setEditTarget(cat);
    setEditForm({
      name: cat.name || '',
      description: cat.description || '',
      sessionIds: (cat.sessionIds || (cat.sessions || []).map((c) => c._id)).map(String),
    });
    setEditErrors({});
  };

  const handleEdit = async () => {
    const errs = validate(editForm, t);
    if (Object.keys(errs).length) { setEditErrors(errs); return; }
    setEditing(true);
    try {
      await updateSessionCategory(editTarget._id, {
        name: editForm.name.trim(),
        description: editForm.description.trim() || null,
        sessionIds: editForm.sessionIds || [],
      });
      toast.success(t('Category updated'));
      setEditTarget(null);
      const clsRes = await getSessions({ limit: 200 }).catch(() => null);
      if (clsRes) setSessions(clsRes.data?.sessions || []);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to update category'));
    } finally {
      setEditing(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteSessionCategory(deleteTarget._id);
      toast.success(t('Category deactivated'));
      setDeleteTarget(null);
      const clsRes = await getSessions({ limit: 200 }).catch(() => null);
      if (clsRes) setSessions(clsRes.data?.sessions || []);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to delete category'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Layout>
      <PageHeader
        walkthrough="session-categories-header"
        title={t('Session categories')}
        backTo="/management"
        backLabel={t('Management')}
      >
        <span data-walkthrough="session-categories-new">
          <Btn
            variant="blue"
            size="sm"
            onClick={() => { setCreateForm(EMPTY_FORM); setCreateErrors({}); setShowCreate(true); }}
          >
            {t('New category')}
          </Btn>
        </span>
      </PageHeader>

      <div className="page-wrap" data-walkthrough="session-categories-board" style={{ paddingTop: 20, paddingBottom: 32 }}>
        <Card noPad>
          <CardHeader
            title={t('Categories ({count})', { count: pagination.total })}
            sub={t('Group sessions so packages can open a whole category at once')}
          />
          <Table headers={[t('Name'), t('Description'), t('Sessions'), '']} loading={loading} skeletonRows={4}>
            {!loading && categories.length === 0 && (
              <tr>
                <td colSpan={4}>
                  <EmptyState
                    icon={Tags}
                    message={t('No categories yet')}
                    sub={t('Create Studio, Functional, Cycling, then assign sessions to them')}
                  />
                </td>
              </tr>
            )}
            {categories.map((cat) => (
              <tr key={cat._id} style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '11px 14px', fontWeight: 600, fontSize: 13 }}>{cat.name}</td>
                <td style={{ padding: '11px 14px', color: 'var(--t3)', fontSize: 12, maxWidth: 280 }}>
                  {cat.description
                    ? (cat.description.length > 80 ? `${cat.description.slice(0, 80)}…` : cat.description)
                    : <span style={{ color: 'var(--t4)' }}>—</span>}
                </td>
                <td style={{ padding: '11px 14px', fontSize: 12, color: 'var(--t2)', maxWidth: 240 }}>
                  {(cat.sessions || []).length
                    ? (cat.sessions || []).map((c) => c.name).join(', ')
                    : <span style={{ color: 'var(--t4)' }}>{t('None')}</span>}
                </td>
                <td style={{ padding: '11px 14px' }}>
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <Btn variant="outline" size="xs" onClick={() => openEdit(cat)}>{t('Edit')}</Btn>
                    <Btn variant="danger" size="xs" onClick={() => setDeleteTarget(cat)}>{t('Delete')}</Btn>
                  </div>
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

      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title={t('New category')}
        size="md"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setShowCreate(false)} disabled={creating}>{t('Cancel')}</Btn>
            <Btn variant="blue" size="sm" onClick={handleCreate} disabled={creating}>
              {creating ? <Spinner size="sm" /> : t('Create')}
            </Btn>
          </>
        )}
      >
        <CategoryFormFields
          form={createForm}
          onChange={setCreateForm}
          errors={createErrors}
          sessions={sessions}
          t={t}
        />
      </Modal>

      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={t('Edit — {name}', { name: editTarget?.name ?? '' })}
        size="md"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setEditTarget(null)} disabled={editing}>{t('Cancel')}</Btn>
            <Btn variant="blue" size="sm" onClick={handleEdit} disabled={editing}>
              {editing ? <Spinner size="sm" /> : t('Save Changes')}
            </Btn>
          </>
        )}
      >
        <CategoryFormFields
          form={editForm}
          onChange={setEditForm}
          errors={editErrors}
          sessions={sessions}
          t={t}
        />
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title={t('Deactivate category?')}
        message={t('“{name}” will be hidden. Sessions in it become uncategorized. Existing sold packages keep their snapshot.', {
          name: deleteTarget?.name || '',
        })}
      />
    </Layout>
  );
}

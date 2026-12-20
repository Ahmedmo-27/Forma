import { useState, useCallback } from 'react';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import useLocationPage from '../../hooks/useLocationPage';
import { useLocationScope } from '../../context/LocationContext';
import Layout from '../../components/Layout';
import {
  PageHeader, Card, CardHeader, Btn,
  Spinner, Modal, ConfirmDialog, Table, EmptyState, Input, Textarea, Select, Pagination,
} from '../../components/ui';
import {
  getSessions, createSession, updateSession, deleteSession, listLocations, getSessionCategories,
} from '../../api/endpoints';
import ClassQrPanel from '../../components/ClassQrPanel';
import { useTenant } from '../../context/TenantContext';
import { Navigate } from 'react-router-dom';
import { CalendarDays, QrCode } from 'lucide-react';
import { useI18n } from '../../i18n/useI18n';
import { useEffect } from 'react';

const PAGE_SIZE = 20;
const EMPTY_FORM = {
  name: '',
  description: '',
  categoryId: '',
  locationScope: 'all',
  eligibleLocationIds: [],
  defaultDurationMinutes: '60',
  defaultCapacity: '20',
  allowDropIn: true,
  dropInPrice: '',
  visibleInApp: true,
};

function validateSessionForm(form, t) {
  const e = {};
  if (!form.name?.trim()) e.name = t('Name is required');
  else if (form.name.trim().length > 120) e.name = t('Name must not exceed 120 characters');
  if (form.description && form.description.trim().length > 1000) {
    e.description = t('Description must not exceed 1000 characters');
  }
  if (form.locationScope === 'branches' && !(form.eligibleLocationIds || []).length) {
    e.eligibleLocationIds = t('Select at least one branch');
  }
  return e;
}

function sessionToForm(cls) {
  return {
    name: cls.name || '',
    description: cls.description || '',
    categoryId: String(cls.categoryId?._id || cls.categoryId || ''),
    locationScope: cls.locationScope === 'branches' ? 'branches' : 'all',
    eligibleLocationIds: (cls.eligibleLocationIds || []).map((loc) => String(loc?._id || loc)),
    defaultDurationMinutes: String(cls.defaultDurationMinutes ?? 60),
    defaultCapacity: String(cls.defaultCapacity ?? 20),
    allowDropIn: cls.allowDropIn !== false,
    dropInPrice: cls.dropInPrice == null ? '' : String(cls.dropInPrice),
    visibleInApp: cls.visibleInApp !== false,
  };
}

function sessionFormToPayload(form) {
  const locationScope = form.locationScope === 'branches' ? 'branches' : 'all';
  return {
    name: form.name.trim(),
    description: form.description.trim() || null,
    categoryId: form.categoryId || null,
    locationScope,
    eligibleLocationIds: locationScope === 'branches' ? (form.eligibleLocationIds || []) : [],
    defaultDurationMinutes: Number(form.defaultDurationMinutes) || 60,
    defaultCapacity: Number(form.defaultCapacity) || 20,
    allowDropIn: form.allowDropIn !== false,
    dropInPrice: form.dropInPrice === '' || form.dropInPrice == null ? null : Number(form.dropInPrice),
    visibleInApp: form.visibleInApp !== false,
  };
}

function SessionForm({ form, onChange, errors, locations, categories, currency }) {
  const { t } = useI18n();
  const set = (k, v) => onChange({ ...form, [k]: v });
  const err = (key) => errors?.[key];
  const { singleLocation } = useLocationScope();
  // Deleting a branch can leave a session limited to it; keep the picker so that can be fixed.
  const showBranchScope = !singleLocation || (
    form.locationScope === 'branches'
    && !locations.some((loc) => (form.eligibleLocationIds || []).includes(String(loc._id)))
  );

  const toggleLocation = (id, checked) => {
    const setIds = new Set(form.eligibleLocationIds || []);
    if (checked) setIds.add(id);
    else setIds.delete(id);
    onChange({
      ...form,
      locationScope: 'branches',
      eligibleLocationIds: [...setIds],
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Input
        label={t('Session name *')}
        value={form.name}
        error={err('name')}
        onChange={(e) => set('name', e.target.value)}
        placeholder={t('e.g. Functional Training')}
      />
      <Textarea
        label={t('Description')}
        value={form.description}
        error={err('description')}
        onChange={(e) => set('description', e.target.value)}
        rows={3}
        placeholder={t('Optional notes…')}
      />
      <Select clearable
        label={t('Category')}
        value={form.categoryId || ''}
        onChange={(e) => set('categoryId', e.target.value)}
        hint={t('Packages that open this category cover this session')}
      >
        <option value="">{t('Uncategorized')}</option>
        {(categories || []).map((cat) => (
          <option key={cat._id} value={cat._id}>{cat.name}</option>
        ))}
      </Select>
      <div className="grid-2">
        <Input
          label={t('Default duration (min)')}
          type="number"
          min="15"
          value={form.defaultDurationMinutes}
          onChange={(e) => set('defaultDurationMinutes', e.target.value)}
        />
        <Input
          label={t('Default capacity')}
          type="number"
          min="1"
          value={form.defaultCapacity}
          onChange={(e) => set('defaultCapacity', e.target.value)}
        />
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600 }}>
        <input
          type="checkbox"
          checked={form.allowDropIn !== false}
          onChange={(e) => set('allowDropIn', e.target.checked)}
        />
        {t('Allow drop-in for this session')}
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600 }}>
        <input
          type="checkbox"
          checked={form.visibleInApp !== false}
          onChange={(e) => set('visibleInApp', e.target.checked)}
        />
        {t('Show in member app schedule')}
      </label>
      <Input
        label={t('Drop-in price override ({currency})', { currency })}
        type="number"
        min="0"
        value={form.dropInPrice}
        disabled={form.allowDropIn === false}
        placeholder={t('Leave blank for gym default')}
        onChange={(e) => set('dropInPrice', e.target.value)}
      />
      {showBranchScope && (
        <>
          <Select
            label={t('Available at')}
            value={form.locationScope || 'all'}
            error={err('eligibleLocationIds')}
            onChange={(e) => {
              const locationScope = e.target.value === 'branches' ? 'branches' : 'all';
              onChange({
                ...form,
                locationScope,
                eligibleLocationIds: locationScope === 'all' ? [] : (form.eligibleLocationIds || []),
              });
            }}
          >
            <option value="all">{t('All branches')}</option>
            <option value="branches">{t('Selected branches only')}</option>
          </Select>
          {form.locationScope === 'branches' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {locations.map((loc) => {
                const id = String(loc._id);
                const checked = (form.eligibleLocationIds || []).includes(id);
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
                      onChange={(e) => toggleLocation(id, e.target.checked)}
                    />
                    <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{loc.name}</span>
                  </label>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function ManageSessions() {
  const { t } = useI18n();
  const { hasSessions, currency } = useTenant();
  usePageTitle(t('Sessions'));

  const [sessions, setSessions] = useState([]);
  const [locations, setLocations] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useLocationPage();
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
  const [qrTarget, setQrTarget] = useState(null);

  const load = useCallback(async (override = {}) => {
    const pageNum = override.page ?? page;
    setLoading(true);
    try {
      const res = await getSessions({ page: pageNum, limit: PAGE_SIZE });
      setSessions(res.data.sessions ?? []);
      setPagination(res.data.pagination ?? { page: 1, totalPages: 1, total: 0, limit: PAGE_SIZE });
    } catch {
      toast.error(t('Failed to load sessions'));
    } finally {
      setLoading(false);
    }
  }, [page, t]);

  useLocationEffect(() => { load(); }, [load]);

  useEffect(() => {
    listLocations()
      .then((res) => setLocations(res.data?.locations || []))
      .catch(() => setLocations([]));
    getSessionCategories({ limit: 200 })
      .then((res) => setCategories(res.data?.categories || []))
      .catch(() => setCategories([]));
  }, []);

  if (!hasSessions) {
    return <Navigate to="/management" replace />;
  }

  const handleCreate = async () => {
    const errs = validateSessionForm(createForm, t);
    if (Object.keys(errs).length) { setCreateErrors(errs); return; }
    setCreating(true);
    try {
      await createSession(sessionFormToPayload(createForm));
      toast.success(t('Session created'));
      setShowCreate(false);
      setCreateForm(EMPTY_FORM);
      setCreateErrors({});
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to create session'));
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (cls) => {
    setEditTarget(cls);
    setEditForm(sessionToForm(cls));
    setEditErrors({});
  };

  const handleEdit = async () => {
    const errs = validateSessionForm(editForm, t);
    if (Object.keys(errs).length) { setEditErrors(errs); return; }
    setEditing(true);
    try {
      await updateSession(editTarget._id, sessionFormToPayload(editForm));
      toast.success(t('Session updated'));
      setEditTarget(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to update session'));
    } finally {
      setEditing(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteSession(deleteTarget._id);
      toast.success(t('Session deactivated'));
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to delete session'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Layout>
      <PageHeader
        walkthrough="sessions-header"
        title={t('Sessions')}
        backTo="/management"
        backLabel={t('Management')}
      >
        <span data-walkthrough="sessions-new">
          <Btn
            variant="blue"
            size="sm"
            onClick={() => { setCreateForm(EMPTY_FORM); setCreateErrors({}); setShowCreate(true); }}
          >
            {t('New Session')}
          </Btn>
        </span>
      </PageHeader>

      <div className="page-wrap" data-walkthrough="sessions-board" style={{ paddingTop: 16, paddingBottom: 32 }}>
        <Card noPad>
          <CardHeader title={t('Session catalog ({count})', { count: pagination.total })} />
          <Table
            headers={[t('Name'), t('Category'), t('Description'), t('Drop-in'), t('Branches'), '']}
            loading={loading}
            skeletonRows={4}
          >
            {!loading && sessions.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <EmptyState
                    icon={CalendarDays}
                    message={t('No sessions yet')}
                    sub={t('Create sessions, then include them on packages')}
                  />
                </td>
              </tr>
            )}
            {sessions.map((cls) => (
              <tr key={cls._id} style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '12px 18px', fontWeight: 600, fontSize: 13 }}>{cls.name}</td>
                <td style={{ padding: '12px 18px', color: 'var(--t2)', fontSize: 12 }}>
                  {cls.categoryId?.name || <span style={{ color: 'var(--t4)' }}>{t('Uncategorized')}</span>}
                </td>
                <td style={{ padding: '12px 18px', color: 'var(--t3)', fontSize: 12, maxWidth: 280 }}>
                  {cls.description
                    ? (cls.description.length > 80 ? `${cls.description.slice(0, 80)}…` : cls.description)
                    : <span style={{ color: 'var(--t4)' }}>—</span>}
                </td>
                <td style={{ padding: '12px 18px', color: 'var(--t2)', fontSize: 12 }}>
                  {cls.allowDropIn === false
                    ? t('Off')
                    : (cls.dropInPrice == null
                      ? t('Default')
                      : `${cls.dropInPrice} ${currency}`)}
                </td>
                <td style={{ padding: '12px 18px', color: 'var(--t2)', fontSize: 12 }}>
                  {cls.locationScope === 'branches'
                    ? (cls.eligibleLocationIds || []).map((loc) => loc?.name || loc).filter(Boolean).join(', ') || t('Selected branches')
                    : t('All branches')}
                </td>
                <td style={{ padding: '12px 18px' }}>
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <Btn variant="outline" size="xs" onClick={() => setQrTarget(cls)}><QrCode size={12} /> {t('QR code')}</Btn>
                    <Btn variant="outline" size="xs" onClick={() => openEdit(cls)}>{t('Edit')}</Btn>
                    <Btn variant="danger" size="xs" onClick={() => setDeleteTarget(cls)}>{t('Delete')}</Btn>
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
        title={t('New Session')}
        size="md"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setShowCreate(false)} disabled={creating}>{t('Cancel')}</Btn>
            <Btn variant="blue" size="sm" onClick={handleCreate} disabled={creating}>
              {creating ? <Spinner size="sm" /> : t('Create Session')}
            </Btn>
          </>
        )}
      >
        <SessionForm form={createForm} onChange={setCreateForm} errors={createErrors} locations={locations} categories={categories} currency={currency} />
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
        <SessionForm form={editForm} onChange={setEditForm} errors={editErrors} locations={locations} categories={categories} currency={currency} />
      </Modal>

      <Modal open={Boolean(qrTarget)} onClose={() => setQrTarget(null)} title={t('Class check-in QR')} size="md">
        {qrTarget && <ClassQrPanel sessionId={qrTarget._id} className={qrTarget.name} />}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title={t('Deactivate session?')}
        message={t('“{name}” will be hidden from new packages. Existing package inclusions are unchanged.', {
          name: deleteTarget?.name || '',
        })}
      />
    </Layout>
  );
}

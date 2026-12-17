import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import Layout from '../../components/Layout';
import { PageHeader, Card, Btn, Spinner, Select } from '../../components/ui';
import usePageTitle from '../../hooks/usePageTitle';
import DatePicker from '../../components/DatePicker';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { tr } from '../../i18n/translate';
import { amountToPercent, percentToAmount } from '../../lib/saleDiscount';
import {
  confirmMigrationDraft,
  getMigrationAssignees,
  getMigrationDraft,
  getMigrationJob,
  patchMigrationDraft,
} from '../../api/endpoints';
import { AlertTriangle, Check, Circle, CircleDot, Plus } from 'lucide-react';

const COLUMN_ROLES = [
  'ignore', 'date', 'name', 'phone', 'offer', 'amount', 'branch', 'salesman', 'coach', 'gender', 'source',
  'email', 'role', 'status', 'duration', 'freeze', 'sessions', 'packageName', 'startDate', 'endDate',
  'locationCode', 'productName', 'sku', 'stock', 'category', 'receipt', 'paymentMethod', 'items',
  'className', 'capacity', 'promotions', 'freePt', 'invitations', 'discount', 'nationalId', 'birthdate', 'notes',
  'activityType', 'accessType', 'shared', 'sharedCount', 'mapsUrl', 'dropInPrice',
];

const COLUMN_ROLE_OPTIONS = [...COLUMN_ROLES]
  .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
  .map((role) => ({ value: role, label: role }));

const STAFF_ROLE_OPTIONS = [
  'Owner', 'General Manager', 'Sales Manager', 'Sales', 'Head Coach', 'Coach', 'Receptionist', 'Accountant', 'Retail',
];

const ACTIVITY_OPTIONS = ['gym', 'sessions'];
const ACCESS_OPTIONS = ['unlimited', 'sessions'];
const PAYMENT_OPTIONS = ['cash', 'card', 'wallet'];
const GENDER_OPTIONS = ['', 'male', 'female'];
const SOURCE_OPTIONS = ['', 'Social media', 'Walk in', 'Word of mouth', 'referral', 'sales call', 'data entry', 'others'];

/** List price of a contract row: from a typed discount amount, or else from its percent. */
function paidListPrice(row, off) {
  const paid = Number(row.amount);
  if (off !== undefined) return paid + off;
  const percent = Number(row.discountPercent) || 0;
  return percent < 100 ? paid / (1 - percent / 100) : 0;
}

const ENTITY_COLUMNS = {
  locations: [
    { key: 'name', label: tr('Location Name'), type: 'text', minWidth: 160, required: true },
    { key: 'locationCode', label: tr('Location ID'), type: 'text', minWidth: 110 },
    { key: 'mapsUrl', label: tr('Google Maps'), type: 'text', minWidth: 180, dir: 'ltr' },
    { key: 'dropInPrice', label: tr('Drop-in Price'), type: 'number', width: 95 },
  ],
  staff: [
    { key: 'name', label: tr('Name'), type: 'text', minWidth: 140, required: true },
    { key: 'email', label: tr('Email'), type: 'text', minWidth: 170, dir: 'ltr', required: true },
    { key: 'role', label: tr('Role'), type: 'select', options: STAFF_ROLE_OPTIONS, minWidth: 120 },
    { key: 'phone', label: tr('Phone'), type: 'text', minWidth: 120, dir: 'ltr' },
    { key: 'branch', label: tr('Branch'), type: 'text', minWidth: 130 },
  ],
  packages: [
    { key: 'name', label: tr('Package Name'), type: 'text', minWidth: 150, required: true },
    { key: 'duration', label: tr('Duration'), type: 'text', minWidth: 100, required: true },
    { key: 'amount', label: tr('Price'), type: 'number', width: 90, required: true },
    { key: 'activityType', label: tr('Activity'), type: 'select', options: ACTIVITY_OPTIONS, minWidth: 90 },
    { key: 'accessType', label: tr('Access'), type: 'select', options: ACCESS_OPTIONS, minWidth: 95 },
    { key: 'sessionLimit', label: tr('Sessions'), type: 'number', width: 80 },
    { key: 'branch', label: tr('Branch'), type: 'text', minWidth: 160 },
    { key: 'freezeDays', label: tr('Freeze Days'), type: 'number', width: 80 },
    { key: 'invitationLimit', label: tr('Invitations'), type: 'number', width: 80 },
    { key: 'renewalDiscountPercent', label: tr('Discount %'), type: 'number', width: 85 },
    { key: 'renewalDiscountAmount', label: tr('Discount amount'), type: 'discountAmount', percentKey: 'renewalDiscountPercent', listPrice: (row) => Number(row.amount) || 0, width: 95 },
    { key: 'freePtSessions', label: tr('Free PT'), type: 'number', width: 80 },
    { key: 'isShared', label: tr('Shared'), type: 'checkbox', width: 65 },
    { key: 'sharedMemberCount', label: tr('Shared Count'), type: 'number', width: 80 },
    { key: 'promotions', label: tr('Promotions'), type: 'text', minWidth: 200 },
    { key: 'description', label: tr('Notes'), type: 'text', minWidth: 150 },
  ],
  sessions: [
    { key: 'name', label: tr('Session Name'), type: 'text', minWidth: 150, required: true },
    { key: 'category', label: tr('Category'), type: 'text', minWidth: 120 },
    { key: 'duration', label: tr('Duration'), type: 'number', width: 85 },
    { key: 'capacity', label: tr('Capacity'), type: 'number', width: 85 },
    { key: 'dropInPrice', label: tr('Drop-in Price'), type: 'number', width: 95 },
    { key: 'description', label: tr('Notes'), type: 'text', minWidth: 150 },
  ],
  products: [
    { key: 'name', label: tr('Product Name'), type: 'text', minWidth: 150, required: true },
    { key: 'amount', label: tr('Price'), type: 'number', width: 85, required: true },
    { key: 'branch', label: tr('Branch'), type: 'text', minWidth: 120, required: true },
    { key: 'category', label: tr('Category'), type: 'text', minWidth: 120 },
    { key: 'sku', label: tr('SKU'), type: 'text', minWidth: 100 },
    { key: 'stock', label: tr('Stock'), type: 'number', width: 80 },
  ],
  members: [
    { key: 'name', label: tr('Name'), type: 'text', minWidth: 140, required: true },
    { key: 'phone', label: tr('Phone'), type: 'text', minWidth: 120, dir: 'ltr', required: true },
    { key: 'gender', label: tr('Gender'), type: 'select', options: GENDER_OPTIONS, minWidth: 90 },
    { key: 'birthdate', label: tr('Birthdate'), type: 'date', minWidth: 125 },
    { key: 'nationalId', label: tr('National ID'), type: 'text', minWidth: 130, dir: 'ltr' },
    { key: 'source', label: tr('Source'), type: 'select', options: SOURCE_OPTIONS, minWidth: 120 },
    { key: 'branch', label: tr('Branch'), type: 'text', minWidth: 120 },
    { key: 'salesman', label: tr('Sales Rep'), type: 'salesman', minWidth: 130 },
    { key: 'coach', label: tr('Coach'), type: 'coach', minWidth: 130 },
    { key: 'notes', label: tr('Notes'), type: 'text', minWidth: 140 },
  ],
  contracts: [
    { key: 'name', label: tr('Name'), type: 'text', minWidth: 140, required: true },
    { key: 'phone', label: tr('Phone'), type: 'text', minWidth: 120, dir: 'ltr', required: true },
    { key: 'offerRaw', label: tr('Package'), type: 'text', minWidth: 140, required: true },
    { key: 'amount', label: tr('Amount'), type: 'number', width: 85 },
    { key: 'discountPercent', label: tr('Discount %'), type: 'number', width: 80 },
    // Amount here is what the member paid, so the list price is paid + discount. A deposit does not tell it.
    { key: 'discountAmount', label: tr('Discount amount'), type: 'discountAmount', percentKey: 'discountPercent', listPrice: (row, off) => (Number(row.amount) > 0 && row.offerKind !== 'deposit' ? paidListPrice(row, off) : 0), width: 95 },
    { key: 'date', label: tr('Start Date'), type: 'date', minWidth: 125 },
    { key: 'endDate', label: tr('End Date'), type: 'date', minWidth: 125 },
    { key: 'paymentMethod', label: tr('Payment'), type: 'select', options: PAYMENT_OPTIONS, minWidth: 90 },
    { key: 'branch', label: tr('Branch'), type: 'text', minWidth: 120 },
    { key: 'salesman', label: tr('Sales Rep'), type: 'salesman', minWidth: 130 },
    { key: 'coach', label: tr('Coach'), type: 'coach', minWidth: 130 },
    { key: 'promotions', label: tr('Promotions'), type: 'text', minWidth: 150 },
    { key: 'notes', label: tr('Notes'), type: 'text', minWidth: 130 },
  ],
  dropins: [
    { key: 'amount', label: tr('Amount'), type: 'number', width: 85, required: true },
    { key: 'branch', label: tr('Branch'), type: 'text', minWidth: 120, required: true },
    { key: 'name', label: tr('Name'), type: 'text', minWidth: 140 },
    { key: 'phone', label: tr('Phone'), type: 'text', minWidth: 120, dir: 'ltr' },
    { key: 'date', label: tr('Date'), type: 'date', minWidth: 125 },
    { key: 'paymentMethod', label: tr('Payment'), type: 'select', options: PAYMENT_OPTIONS, minWidth: 90 },
    { key: 'salesman', label: tr('Sales Rep'), type: 'salesman', minWidth: 130 },
    { key: 'notes', label: tr('Notes'), type: 'text', minWidth: 130 },
  ],
  retail_sales: [
    { key: 'items', label: tr('Items'), type: 'text', minWidth: 150, required: true },
    { key: 'amount', label: tr('Amount'), type: 'number', width: 85, required: true },
    { key: 'branch', label: tr('Branch'), type: 'text', minWidth: 120, required: true },
    { key: 'receipt', label: tr('Receipt'), type: 'text', minWidth: 100 },
    { key: 'date', label: tr('Date'), type: 'date', minWidth: 125 },
    { key: 'paymentMethod', label: tr('Payment'), type: 'select', options: PAYMENT_OPTIONS, minWidth: 90 },
    { key: 'name', label: tr('Name'), type: 'text', minWidth: 130 },
  ],
  sales_ledger: [
    { key: 'name', label: tr('Name'), type: 'text', minWidth: 130 },
    { key: 'phone', label: tr('Phone'), type: 'text', minWidth: 120, dir: 'ltr' },
    { key: 'offerRaw', label: tr('Detail'), type: 'text', minWidth: 160 },
    { key: 'offerKind', label: tr('Kind'), type: 'kind', minWidth: 110 },
    { key: 'amount', label: tr('Amount'), type: 'number', width: 85 },
    { key: 'branch', label: tr('Branch'), type: 'text', minWidth: 120 },
    { key: 'salesman', label: tr('Sales Rep'), type: 'salesman', minWidth: 130 },
    { key: 'coach', label: tr('Coach'), type: 'coach', minWidth: 130 },
  ],
};

const ROW_FILTERS = [
  { key: 'all', labelKey: 'All' },
  { key: 'needs_review', labelKey: 'Needs review' },
  { key: 'ready', labelKey: 'Ready' },
  { key: 'dropin', labelKey: 'Drop-in' },
  { key: 'membership', labelKey: 'Membership' },
  { key: 'excluded', labelKey: 'Skipped' },
];

function confidenceColor(level) {
  if (level === 'high') return 'var(--green)';
  if (level === 'medium') return 'var(--amber)';
  return 'var(--red)';
}

const rowKey = (sectionId, line) => `row:${sectionId}:${line}`;
const sectionKey = (sectionId) => `section:${sectionId}`;

const NEW_ROW_KIND = {
  contracts: 'membership', packages: 'membership', members: 'guest', staff: 'staff', locations: 'location',
  sessions: 'session', products: 'product', dropins: 'dropin',
};

/** Apply row patches to a section the way the server will, for an instant UI. */
function applyRowPatches(section, patches) {
  let rows = [...(section.rows || [])];
  for (const patch of patches) {
    if (patch.isNew) {
      rows.push({
        line: patch.line,
        include: true,
        status: 'needs_review',
        confidence: 'medium',
        issues: [],
        offerKind: NEW_ROW_KIND[section.entityType] || 'unknown',
      });
      continue;
    }
    const { line, ...fields } = patch;
    rows = rows.map((r) => {
      if (r.line !== line) return r;
      const next = { ...r, ...fields };
      if (fields.include === false) next.status = 'excluded';
      else if (fields.include === true && r.status === 'excluded') next.status = 'needs_review';
      return next;
    });
  }
  return { ...section, rows };
}

const SALES_SECTION_TYPES = ['sales_ledger', 'members', 'contracts', 'dropins'];
const salesLabelKey = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Included rows of the sections that get a sales rep. */
function includedSalesRows(draft) {
  return (draft?.sections || [])
    .filter((s) => s.include && s.status !== 'excluded' && SALES_SECTION_TYPES.includes(s.entityType))
    .flatMap((s) => (s.rows || []).filter((r) => r.include !== false && r.status !== 'excluded'));
}

/** Optimistic version of a draft patch body. Rebuilds (entity/columns) only update the controls. */
function applyPatchLocally(draft, patch) {
  if (!draft) return draft;
  let next = draft;
  if (patch.assigneeUserId !== undefined) next = { ...next, assigneeUserId: patch.assigneeUserId };
  if (Array.isArray(patch.salesmanMap)) {
    const picks = new Map(patch.salesmanMap.map((p) => [salesLabelKey(p.label), p.userId || null]));
    next = {
      ...next,
      sections: (next.sections || []).map((s) => ({
        ...s,
        rows: (s.rows || []).map((r) => (picks.has(salesLabelKey(r.salesman))
          ? { ...r, salesmanId: picks.get(salesLabelKey(r.salesman)) }
          : r)),
      })),
    };
  }
  if (patch.sectionId) {
    next = {
      ...next,
      sections: (next.sections || []).map((s) => {
        if (s.id !== patch.sectionId) return s;
        let sec = s;
        if (patch.include != null) sec = { ...sec, include: Boolean(patch.include) };
        if (patch.entityType) sec = { ...sec, entityType: patch.entityType };
        if (Array.isArray(patch.columns)) sec = { ...sec, columns: patch.columns };
        if (Array.isArray(patch.branchMap)) sec = { ...sec, branchMap: patch.branchMap };
        if (Array.isArray(patch.packageMap)) sec = { ...sec, packageMap: patch.packageMap };
        if (Array.isArray(patch.rows)) sec = applyRowPatches(sec, patch.rows);
        return sec;
      }),
    };
  }
  return next;
}

/** Re-apply fields the user is still typing so a server reply doesn't wipe them. */
function overlayDirty(draft, dirty) {
  if (!draft || !dirty.size) return draft;
  return {
    ...draft,
    sections: (draft.sections || []).map((s) => {
      const rows = (s.rows || []).map((r) => {
        const fields = dirty.get(rowKey(s.id, r.line));
        return fields ? { ...r, ...fields } : r;
      });
      return { ...s, rows };
    }),
  };
}

function jobStepState(job, key) {
  if (!job) return key === 'validating' ? 'active' : 'waiting';
  const done = job.status === 'completed' || job.status === 'failed';
  if (key === 'validating') return 'done';
  if (key === 'catalog') {
    if (done) return 'done';
    return /package|location|section/i.test(job.stage || '') ? 'active' : (job.processedRows > 0 ? 'done' : 'waiting');
  }
  if (key === 'importing') {
    if (done) return 'done';
    return job.processedRows > 0 || /import/i.test(job.stage || '') ? 'active' : 'waiting';
  }
  return done ? (job.status === 'failed' ? 'failed' : 'done') : 'waiting';
}

export default function MigrateReview() {
  const { draftId } = useParams();
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  usePageTitle(t('Review import'));
  const navigate = useNavigate();

  const [draft, setDraft] = useState(null);
  const [assignees, setAssignees] = useState([]);
  const [coaches, setCoaches] = useState([]);
  const [assigneeLocked, setAssigneeLocked] = useState(false);
  const [loading, setLoading] = useState(true);
  // key -> number of unanswered requests touching it (row:<section>:<line>, section:<id>, assignee)
  const [pending, setPending] = useState({});
  const [confirming, setConfirming] = useState(false);
  const [filter, setFilter] = useState('needs_review');
  const [activeSectionId, setActiveSectionId] = useState(null);
  const [job, setJob] = useState(null);
  const [acceptLowConfidence, setAcceptLowConfidence] = useState(false);
  const pollRef = useRef(null);
  const queueRef = useRef(Promise.resolve());
  const inFlightRef = useRef(0);
  const latestServerDraftRef = useRef(null);
  const needsResyncRef = useRef(false);
  // rowKey -> fields edited locally and not yet sent (sent on blur)
  const dirtyRef = useRef(new Map());

  const loadDraft = useCallback(async () => {
    const res = await getMigrationDraft(draftId);
    setDraft(res.data);
    if (!activeSectionId && res.data.sections?.[0]) {
      setActiveSectionId(res.data.sections[0].id);
    }
    return res.data;
  }, [draftId, activeSectionId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [draftRes, assigneeRes] = await Promise.all([
          getMigrationDraft(draftId),
          getMigrationAssignees(),
        ]);
        if (cancelled) return;
        setDraft(draftRes.data);
        setActiveSectionId(draftRes.data.sections?.[0]?.id || null);
        setAssignees(assigneeRes.data.assignees || []);
        setCoaches(assigneeRes.data.coaches || []);
        setAssigneeLocked(Boolean(assigneeRes.data.locked || draftRes.data.assigneeLocked));
        if (draftRes.data.jobId && draftRes.data.status !== 'review') {
          watchJob(draftRes.data.jobId);
        }
      } catch (err) {
        toast.error(err.response?.data?.message || t('Could not load draft'));
        navigate('/sales/import');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      if (pollRef.current) clearTimeout(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId]);

  const watchJob = (jobId) => {
    const tick = async () => {
      try {
        const res = await getMigrationJob(jobId);
        setJob(res.data);
        if (res.data.status === 'processing') {
          pollRef.current = setTimeout(tick, 800);
          return;
        }
        if (res.data.status === 'completed') toast.success(t('Import finished'));
        else if (res.data.status === 'failed') toast.error(res.data.errorMessage || t('Import stopped'));
      } catch {
        pollRef.current = setTimeout(tick, 2000);
      }
    };
    tick();
  };

  const markPending = (keys, delta) => {
    if (!keys.length) return;
    setPending((prev) => {
      const next = { ...prev };
      for (const key of keys) {
        const n = (next[key] || 0) + delta;
        if (n > 0) next[key] = n; else delete next[key];
      }
      return next;
    });
  };

  /**
   * Every draft change goes through here: the UI updates at once, the request
   * joins a queue (one at a time, so the server never sees two edits racing),
   * and the server's answer is only applied once the queue is empty, so a
   * reply can't undo an edit made after it was sent. A failure resyncs from
   * the server once the queue drains.
   */
  const mutateDraft = (patch, { keys = [], successMessage = null } = {}) => {
    setDraft((prev) => applyPatchLocally(prev, patch));
    markPending(keys, 1);
    inFlightRef.current += 1;

    const run = queueRef.current.then(async () => {
      try {
        const res = await patchMigrationDraft(draftId, patch);
        latestServerDraftRef.current = res.data;
        if (successMessage) toast.success(successMessage);
      } catch (err) {
        needsResyncRef.current = true;
        toast.error(err.response?.data?.message || t('Could not save changes'));
      } finally {
        inFlightRef.current -= 1;
        markPending(keys, -1);
        if (inFlightRef.current === 0) {
          if (needsResyncRef.current) {
            needsResyncRef.current = false;
            latestServerDraftRef.current = null;
            try {
              const res = await getMigrationDraft(draftId);
              // A newer edit started meanwhile: its own reply will bring fresh data.
              if (inFlightRef.current === 0) setDraft(overlayDirty(res.data, dirtyRef.current));
            } catch {
              // keep what is on screen; the next edit will try again
            }
          } else if (latestServerDraftRef.current) {
            const serverDraft = latestServerDraftRef.current;
            latestServerDraftRef.current = null;
            setDraft(overlayDirty(serverDraft, dirtyRef.current));
          }
        }
      }
    });
    queueRef.current = run;
    return run;
  };

  const patchRow = (sectionId, line, fields) => mutateDraft(
    { sectionId, rows: [{ line, ...fields }] },
    { keys: [rowKey(sectionId, line)] },
  );

  /** Typing: local only, remembered as dirty until the field is left. */
  const updateLocalRow = (sectionId, line, fields) => {
    const key = rowKey(sectionId, line);
    dirtyRef.current.set(key, { ...(dirtyRef.current.get(key) || {}), ...fields });
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sections: (prev.sections || []).map((s) => (
          s.id !== sectionId ? s : { ...s, rows: (s.rows || []).map((r) => (r.line === line ? { ...r, ...fields } : r)) }
        )),
      };
    });
  };

  /** Leaving a field: send it only if it was actually edited. */
  const commitLocalRow = (sectionId, line, field, value) => {
    const key = rowKey(sectionId, line);
    const dirty = dirtyRef.current.get(key);
    if (!dirty || !(field in dirty)) return;
    const { [field]: _sent, ...rest } = dirty;
    if (Object.keys(rest).length) dirtyRef.current.set(key, rest);
    else dirtyRef.current.delete(key);
    patchRow(sectionId, line, { [field]: value });
  };

  const isPending = (key) => Boolean(pending[key]);
  const anyPending = Object.keys(pending).length > 0;

  const section = useMemo(
    () => (draft?.sections || []).find((s) => s.id === activeSectionId) || draft?.sections?.[0] || null,
    [draft, activeSectionId],
  );

  const includedNeedsReview = useMemo(() => {
    if (!draft) return 0;
    return (draft.sections || [])
      .filter((s) => s.include && s.status === 'needs_review')
      .length;
  }, [draft]);

  const filteredRows = useMemo(() => {
    if (!section) return [];
    const rows = section.rows || [];
    switch (filter) {
      case 'needs_review':
        return rows.filter((r) => r.status === 'needs_review' && r.include !== false);
      case 'ready':
        return rows.filter((r) => r.status === 'ready' && r.include !== false);
      case 'dropin':
        return rows.filter((r) => r.offerKind === 'dropin');
      case 'membership':
        return rows.filter((r) => r.offerKind === 'membership' || r.offerKind === 'session_pack');
      case 'excluded':
        return rows.filter((r) => r.include === false || r.status === 'excluded');
      default:
        return rows;
    }
  }, [section, filter]);

  const lowConfidenceActive = useMemo(() => {
    if (!section) return [];
    return (section.columns || []).filter((c) => c.role !== 'ignore' && !c.excluded && c.confidence === 'low');
  }, [section]);

  // The general assignee only covers rows the sheet gives no (matched) sales rep.
  const needsAssignee = useMemo(() => includedSalesRows(draft).some((r) => !r.salesmanId), [draft]);

  // Each sales name in the sheet, with the person its rows are assigned to ('' when mixed or unmatched).
  const sheetSalesNames = useMemo(() => {
    const byKey = new Map();
    for (const row of includedSalesRows(draft)) {
      const key = salesLabelKey(row.salesman);
      if (!key) continue;
      const entry = byKey.get(key) || { label: String(row.salesman).trim(), ids: new Set(), count: 0 };
      entry.ids.add(row.salesmanId || '');
      entry.count += 1;
      byKey.set(key, entry);
    }
    return [...byKey.values()].map((e) => ({
      label: e.label,
      count: e.count,
      userId: e.ids.size === 1 ? [...e.ids][0] : '',
    }));
  }, [draft]);

  const canConfirm = draft
    && draft.status === 'review'
    && !anyPending
    && includedNeedsReview === 0
    && (draft.sections || []).some((s) => s.include)
    && (!needsAssignee || Boolean(draft.assigneeUserId))
    && ((draft.sections || []).every((s) => !s.include || s.entityConfidence !== 'low') || acceptLowConfidence)
    && (lowConfidenceActive.length === 0 || acceptLowConfidence);

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setConfirming(true);
    try {
      await queueRef.current;
      const res = await confirmMigrationDraft(draftId, {
        acceptLowConfidenceColumns: acceptLowConfidence,
        acceptLowConfidenceSections: acceptLowConfidence,
      });
      setJob(res.data);
      sessionStorage.setItem('ff_migration_job', res.data.jobId);
      toast.success(t('Import started'));
      watchJob(res.data.jobId);
      await loadDraft();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not confirm import'));
    } finally {
      setConfirming(false);
    }
  };

  if (loading || !draft) {
    return (
      <Layout>
        <PageHeader title={t('Review import')} backTo="/sales/import" backLabel={t('Import')} />
        <div className="page-wrap" style={{ paddingTop: 40, display: 'flex', justifyContent: 'center' }}>
          <Spinner />
        </div>
      </Layout>
    );
  }

  const reviewing = draft.status === 'review' && !job;
  const JOB_STEPS = [
    { key: 'validating', label: t('Validating') },
    { key: 'catalog', label: t('Creating catalog & branches') },
    { key: 'importing', label: t('Importing') },
    { key: 'done', label: t('Finished') },
  ];
  const entityTypes = (draft.allowedEntityTypes?.length
    ? [...draft.allowedEntityTypes, 'unknown']
    : (draft.entityTypes || [
      'sales_ledger', 'members', 'contracts', 'packages', 'locations', 'staff',
      'dropins', 'products', 'retail_sales', 'sessions', 'unknown',
    ]));
  const sectionBusy = section ? isPending(sectionKey(section.id)) : false;

  return (
    <Layout>
      <PageHeader title={t('Review import')} backTo="/sales/import" backLabel={t('Import')} />

      <div className="page-wrap" style={{ paddingTop: 16, paddingBottom: 48, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 14 }}>
        <p style={{ fontSize: 12, color: 'var(--t4)', margin: 0 }}>
          {draft.fileName}
          {draft.globalSummary?.sectionCount != null && (
            <> · {t('{count} sections', { count: draft.globalSummary.sectionCount })}</>
          )}
        </p>

        {job && (
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
              <div>
                <h3 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t1)' }}>{job.stage}</h3>
                <p style={{ fontSize: 12, color: 'var(--t4)' }}>
                  {t('{done} of {total} rows · {percent}%', {
                    done: fmtNumber(job.processedRows),
                    total: fmtNumber(job.totalRows),
                    percent: job.percent,
                  })}
                </p>
              </div>
              {job.status === 'processing' && <Spinner size="sm" />}
            </div>
            <ol style={{ listStyle: 'none', display: 'grid', gap: 8, marginBottom: 14 }}>
              {JOB_STEPS.map((step) => {
                const state = jobStepState(job, step.key);
                const color = state === 'failed' ? 'var(--red)' : state === 'waiting' ? 'var(--t4)' : 'var(--navy)';
                return (
                  <li key={step.key} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color }}>
                    {state === 'done' ? <Check size={14} /> : state === 'failed' ? <AlertTriangle size={14} /> : state === 'active' ? <CircleDot size={14} /> : <Circle size={12} />}
                    <span>{step.label}</span>
                  </li>
                );
              })}
            </ol>
            <div style={{ height: 8, borderRadius: 99, background: 'var(--bg)', border: '1px solid var(--border)', overflow: 'hidden' }}>
              <div style={{
                width: `${job.percent || 0}%`,
                height: '100%',
                background: job.status === 'failed' ? 'var(--red)' : 'var(--navy)',
              }} />
            </div>
            {job.status === 'completed' && (
              <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Btn size="sm" onClick={() => navigate('/reports/imported')}>{t('View imported')}</Btn>
                <Btn size="sm" variant="outline" onClick={() => navigate('/sales/import')}>{t('Import another file')}</Btn>
                <p style={{ width: '100%', fontSize: 12, color: 'var(--t3)', marginTop: 4 }}>
                  {t('{members} members · {subs} subscriptions · {dropins} drop-ins · {packages} packages · {staff} staff', {
                    members: fmtNumber((job.summary?.membersCreated || 0) + (job.summary?.membersUpdated || 0)),
                    subs: fmtNumber(job.summary?.subscriptions || 0),
                    dropins: fmtNumber(job.summary?.dropIns || 0),
                    packages: fmtNumber(job.summary?.packages || 0),
                    staff: fmtNumber(job.summary?.staff || 0),
                  })}
                </p>
              </div>
            )}
            {job.status === 'failed' && job.errorMessage && (
              <p style={{ fontSize: 12, color: 'var(--red)', marginTop: 8 }}>{job.errorMessage}</p>
            )}
          </Card>
        )}

        {reviewing && (
          <>
            <Card>
              <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>{t('Detected tables')}</h3>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(draft.sections || []).map((s) => {
                  const active = s.id === (section?.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setActiveSectionId(s.id)}
                      style={{
                        fontFamily: 'inherit',
                        textAlign: 'start',
                        border: `1px solid ${active ? 'var(--navy)' : 'var(--border)'}`,
                        background: active ? 'color-mix(in srgb, var(--navy) 8%, transparent)' : 'var(--bg)',
                        borderRadius: 10,
                        padding: '10px 12px',
                        cursor: 'pointer',
                        minWidth: 160,
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t1)' }}>
                        {s.sheetName}
                        {s.detection === 'stacked_table' ? ` · ${t('R{start}-{end}', { start: s.startRow, end: s.endRow })}` : ''}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--t3)', marginTop: 4 }}>
                        {s.entityType} · <span style={{ color: confidenceColor(s.entityConfidence) }}>{s.entityConfidence}</span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 4 }}>
                        {s.include ? t('{ready} ready / {review} review', {
                          ready: s.summary?.ready || 0,
                          review: s.summary?.needsReview || 0,
                        }) : t('Excluded')}
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>

            <Card>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <div>
                  <h3 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t1)', marginBottom: 4 }}>{t('Confirm before import')}</h3>
                  <p style={{ fontSize: 12, color: 'var(--t3)' }}>
                    {t('{ready} sections ready · {review} need review', {
                      ready: fmtNumber(draft.globalSummary?.readySections || 0),
                      review: fmtNumber(includedNeedsReview),
                    })}
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  {!assigneeLocked && sheetSalesNames.map((entry) => (
                    <label key={entry.label} style={{ fontSize: 12, color: 'var(--t3)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      {t('{name} ({count} rows)', { name: entry.label, count: fmtNumber(entry.count) })}
                      <select
                        value={entry.userId}
                        onChange={(e) => mutateDraft(
                          { salesmanMap: [{ label: entry.label, userId: e.target.value || null }] },
                          { keys: ['assignee'] },
                        )}
                        style={{
                          fontFamily: 'inherit', fontSize: 13, padding: '6px 10px',
                          borderRadius: 8, border: `1px solid ${entry.userId ? 'var(--border)' : 'var(--amber)'}`, background: 'var(--surface)', color: 'var(--t1)',
                        }}
                      >
                        <option value="">{t('Select sales person')}</option>
                        {assignees.map((a) => (
                          <option key={a._id} value={a._id}>{a.name} ({a.role})</option>
                        ))}
                      </select>
                    </label>
                  ))}
                  {!assigneeLocked && needsAssignee && (
                    <label style={{ fontSize: 12, color: 'var(--t3)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      {sheetSalesNames.length ? t('Assignee for rows without a sales rep') : t('Assignee')}
                      <select
                        value={draft.assigneeUserId || ''}
                        onChange={(e) => mutateDraft({ assigneeUserId: e.target.value || null }, { keys: ['assignee'] })}
                        style={{
                          fontFamily: 'inherit', fontSize: 13, padding: '6px 10px',
                          borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--t1)',
                        }}
                      >
                        <option value="">{t('Select sales person')}</option>
                        {assignees.map((a) => (
                          <option key={a._id} value={a._id}>{a.name} ({a.role})</option>
                        ))}
                      </select>
                      {isPending('assignee') && <Spinner size="sm" />}
                    </label>
                  )}
                  {assigneeLocked && <span style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Assigned to you')}</span>}
                  <Btn size="md" disabled={!canConfirm || confirming} onClick={handleConfirm}>
                    {confirming || anyPending ? <Spinner size="sm" /> : null}
                    {anyPending && !confirming ? t('Saving changes…') : t('Confirm import')}
                  </Btn>
                </div>
              </div>
              {(includedNeedsReview > 0 || lowConfidenceActive.length > 0) && (
                <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 10, fontSize: 12, color: 'var(--t2)' }}>
                  <input
                    type="checkbox"
                    checked={acceptLowConfidence}
                    onChange={(e) => setAcceptLowConfidence(e.target.checked)}
                  />
                  <span>{t('I confirm low-confidence mappings / entity types are correct')}</span>
                </label>
              )}
            </Card>

            {section && (
              <>
                <Card>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
                    <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(section.include)}
                        onChange={(e) => mutateDraft(
                          { sectionId: section.id, include: e.target.checked },
                          { keys: [sectionKey(section.id)] },
                        )}
                      />
                      {t('Include this section')}
                    </label>
                    <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
                      {t('Entity type')}
                      <select
                        value={section.entityType}
                        onChange={(e) => mutateDraft(
                          { sectionId: section.id, entityType: e.target.value, include: e.target.value !== 'unknown' },
                          { keys: [sectionKey(section.id)], successMessage: t('Rebuilt rows for this section') },
                        )}
                        style={{ fontFamily: 'inherit', padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)' }}
                      >
                        {entityTypes.map((et) => (
                          <option key={et} value={et}>{et}</option>
                        ))}
                      </select>
                    </label>
                    <span style={{ fontSize: 12, color: 'var(--t4)' }}>
                      {section.detection} · {t('rows {start}–{end}', { start: section.startRow, end: section.endRow })}
                    </span>
                    {sectionBusy && (
                      <span role="status" style={{ fontSize: 12, color: 'var(--t3)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Spinner size="sm" /> {t('Saving…')}
                      </span>
                    )}
                  </div>

                  <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>{t('Column mapping')}</h3>
                  <div style={{ display: 'grid', gap: 8 }}>
                    {(section.columns || []).map((col) => (
                      <div
                        key={col.index}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '56px 1fr 160px 90px',
                          gap: 10,
                          alignItems: 'center',
                          fontSize: 12,
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border)',
                          background: col.excluded || col.role === 'ignore' ? 'var(--bg)' : 'var(--surface)',
                          opacity: col.excluded || col.role === 'ignore' ? 0.75 : 1,
                        }}
                      >
                        <span style={{ fontFamily: 'monospace', color: 'var(--t4)' }}>#{col.index + 1}</span>
                        <div>
                          <div style={{ fontWeight: 600, color: 'var(--t1)' }}>{col.header || t('Untitled column')}</div>
                          <div style={{ color: 'var(--t4)', marginTop: 2 }} dir="ltr">
                            {(col.sampleValues || []).slice(0, 3).map((v) => String(v)).join(' · ')}
                          </div>
                        </div>
                        <Select
                          options={COLUMN_ROLE_OPTIONS}
                          value={col.role}
                          onChange={(e) => {
                            const role = e.target.value;
                            const nextColumns = section.columns.map((c) => (
                              c.index === col.index
                                ? { ...c, role, excluded: role === 'ignore' }
                                : (role !== 'ignore' && c.role === role ? { ...c, role: 'ignore', excluded: true } : c)
                            )).map((c) => (
                              c.index === col.index && role !== 'ignore' ? { ...c, excluded: false } : c
                            ));
                            mutateDraft({
                              sectionId: section.id,
                              columns: nextColumns,
                              forceIncludeColumns: role !== 'ignore' ? [col.index] : [],
                            }, { keys: [sectionKey(section.id)], successMessage: t('Rebuilt rows for this section') });
                          }}
                          placeholder={t('Type to search…')}
                          fieldStyle={{ marginBottom: 0 }}
                        />
                        <span style={{ color: confidenceColor(col.confidence), fontWeight: 700 }}>
                          {col.excluded || col.role === 'ignore' ? t('excluded') : col.confidence}
                        </span>
                      </div>
                    ))}
                  </div>
                </Card>

                {(section.branchMap?.length > 0 || section.packageMap?.length > 0) && (
                  <Card>
                    {section.branchMap?.length > 0 && (
                      <>
                        <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>{t('Branches')}</h3>
                        <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
                          {section.branchMap.map((b, idx) => (
                            <div key={b.key || idx} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
                              <strong style={{ minWidth: 120 }}>{b.sheetValue}</strong>
                              <select
                                value={b.action}
                                onChange={(e) => {
                                  const branchMap = section.branchMap.map((row, i) => (
                                    i === idx ? { ...row, action: e.target.value } : row
                                  ));
                                  mutateDraft({ sectionId: section.id, branchMap }, { keys: [sectionKey(section.id)] });
                                }}
                                style={{ fontFamily: 'inherit', padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)' }}
                              >
                                <option value="match">{t('Match existing')}</option>
                                <option value="create">{t('Create branch')}</option>
                                <option value="ignore">{t('Ignore')}</option>
                              </select>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                    {section.packageMap?.length > 0 && (
                      <>
                        <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>{t('Packages')}</h3>
                        <div style={{ display: 'grid', gap: 8 }}>
                          {section.packageMap.map((p, idx) => (
                            <div key={p.key || idx} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
                              <strong style={{ minWidth: 180 }}>{p.label}</strong>
                              <select
                                value={p.action}
                                onChange={(e) => {
                                  const packageMap = section.packageMap.map((row, i) => (
                                    i === idx ? { ...row, action: e.target.value } : row
                                  ));
                                  mutateDraft({ sectionId: section.id, packageMap }, { keys: [sectionKey(section.id)] });
                                }}
                                style={{ fontFamily: 'inherit', padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)' }}
                              >
                                <option value="create">{t('Auto-create')}</option>
                                <option value="match">{t('Match existing')}</option>
                                <option value="ignore">{t('Ignore')}</option>
                              </select>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </Card>
                )}

                <Card style={{ minWidth: 0, maxWidth: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <h3 style={{ fontSize: 14, fontWeight: 700 }}>{t('Rows')}</h3>
                      <Btn
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setFilter('all');
                          // Same line number the server would pick, so the new row shows up at once.
                          const line = (section.rows || []).reduce((m, r) => Math.max(m, Number(r.line) || 0), 0) + 1;
                          mutateDraft(
                            { sectionId: section.id, rows: [{ isNew: true, include: true, line }] },
                            { keys: [rowKey(section.id, line)] },
                          );
                        }}
                      >
                        <Plus size={12} aria-hidden /> {t('Add row')}
                      </Btn>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {ROW_FILTERS.map((f) => (
                        <button
                          key={f.key}
                          type="button"
                          onClick={() => setFilter(f.key)}
                          style={{
                            fontFamily: 'inherit',
                            fontSize: 11,
                            fontWeight: 600,
                            padding: '5px 10px',
                            borderRadius: 999,
                            border: '1px solid var(--border)',
                            background: filter === f.key ? 'var(--navy)' : 'var(--bg)',
                            color: filter === f.key ? '#fff' : 'var(--t2)',
                            cursor: 'pointer',
                          }}
                        >
                          {t(f.labelKey)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(() => {
                    const cols = ENTITY_COLUMNS[section.entityType] || ENTITY_COLUMNS.sales_ledger;
                    const cellInputStyle = {
                      width: '100%', fontFamily: 'inherit', fontSize: 12, padding: '4px 6px',
                      borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)',
                    };
                    return (
                      <div style={{ overflowX: 'auto', opacity: sectionBusy ? 0.6 : 1, transition: 'opacity 0.15s' }} aria-busy={sectionBusy}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 760 }}>
                          <thead>
                            <tr style={{ textAlign: 'start', color: 'var(--t4)', borderBottom: '1px solid var(--border)' }}>
                              <th style={{ padding: '8px 6px' }}>{t('In')}</th>
                              <th style={{ padding: '8px 6px' }}>{t('Line')}</th>
                              {cols.map((col) => (
                                <th key={col.key} style={{ padding: '8px 6px', minWidth: col.minWidth || col.width || 100 }}>
                                  <span>{t(col.label)}</span>
                                  {col.required ? (
                                    <span style={{ color: 'var(--red)', marginInlineStart: 3 }}>*</span>
                                  ) : (
                                    <span style={{ color: 'var(--t4)', fontWeight: 400, fontSize: 10, marginInlineStart: 4 }}>
                                      ({t('Optional')})
                                    </span>
                                  )}
                                </th>
                              ))}
                              <th style={{ padding: '8px 6px', minWidth: 130 }}>{t('Status')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredRows.map((row) => (
                              <tr key={`${section.id}-${row.line}`} aria-busy={isPending(rowKey(section.id, row.line))} style={{ borderBottom: '1px solid var(--border)' }}>
                                <td style={{ padding: '6px' }}>
                                  <input
                                    type="checkbox"
                                    checked={row.include !== false && row.status !== 'excluded'}
                                    onChange={(e) => patchRow(section.id, row.line, { include: e.target.checked })}
                                  />
                                </td>
                                <td style={{ padding: '6px', color: 'var(--t4)' }}>{row.line}</td>
                                {cols.map((col) => {
                                  if (col.type === 'salesman') {
                                    return (
                                      <td key={col.key} style={{ padding: '6px' }}>
                                        <select
                                          value={row.salesmanId || ''}
                                          disabled={assigneeLocked}
                                          onChange={(e) => {
                                            const picked = assignees.find((a) => a._id === e.target.value);
                                            patchRow(section.id, row.line, {
                                              salesmanId: e.target.value || null,
                                              salesman: picked ? picked.name : row.salesman,
                                            });
                                          }}
                                          style={{ ...cellInputStyle, maxWidth: 150 }}
                                        >
                                          <option value="">{row.salesman ? t('{name} (auto)', { name: row.salesman }) : t('Default')}</option>
                                          {assignees.map((a) => (
                                            <option key={a._id} value={a._id}>{a.name}</option>
                                          ))}
                                        </select>
                                      </td>
                                    );
                                  }
                                  if (col.type === 'coach') {
                                    return (
                                      <td key={col.key} style={{ padding: '6px' }}>
                                        <select
                                          value={row.coachId || ''}
                                          onChange={(e) => {
                                            const picked = coaches.find((c) => c._id === e.target.value);
                                            patchRow(section.id, row.line, {
                                              coachId: e.target.value || null,
                                              coach: picked ? picked.name : '',
                                            });
                                          }}
                                          style={{ ...cellInputStyle, maxWidth: 150 }}
                                        >
                                          <option value="">{row.coach ? t('{name} (auto)', { name: row.coach }) : t('None')}</option>
                                          {coaches.map((c) => (
                                            <option key={c._id} value={c._id}>{c.name}</option>
                                          ))}
                                        </select>
                                      </td>
                                    );
                                  }
                                  if (col.type === 'kind') {
                                    return (
                                      <td key={col.key} style={{ padding: '6px' }}>
                                        <select
                                          value={row.offerKind || 'unknown'}
                                          onChange={(e) => patchRow(section.id, row.line, { offerKind: e.target.value })}
                                          style={cellInputStyle}
                                        >
                                          <option value="membership">{t('membership')}</option>
                                          <option value="session_pack">{t('session_pack')}</option>
                                          <option value="dropin">{t('dropin')}</option>
                                          <option value="deposit">{t('deposit')}</option>
                                          <option value="guest">{t('guest')}</option>
                                          <option value="staff">{t('staff')}</option>
                                          <option value="product">{t('product')}</option>
                                          <option value="session">{t('session')}</option>
                                          <option value="unknown">{t('unknown')}</option>
                                        </select>
                                      </td>
                                    );
                                  }
                                  if (col.type === 'checkbox') {
                                    return (
                                      <td key={col.key} style={{ padding: '6px', textAlign: 'center' }}>
                                        <input
                                          type="checkbox"
                                          checked={Boolean(row[col.key])}
                                          onChange={(e) => patchRow(section.id, row.line, { [col.key]: e.target.checked })}
                                        />
                                      </td>
                                    );
                                  }
                                  if (col.type === 'select') {
                                    return (
                                      <td key={col.key} style={{ padding: '6px' }}>
                                        <select
                                          value={row[col.key] ?? ''}
                                          onChange={(e) => patchRow(section.id, row.line, { [col.key]: e.target.value })}
                                          style={cellInputStyle}
                                        >
                                          {col.options.map((opt) => (
                                            <option key={opt} value={opt}>{opt || '—'}</option>
                                          ))}
                                        </select>
                                      </td>
                                    );
                                  }
                                  if (col.type === 'date') {
                                    const rawVal = row[col.key] ? String(row[col.key]).slice(0, 10) : '';
                                    return (
                                      <td key={col.key} style={{ padding: '6px' }}>
                                        {/* Native date inputs show month-first on en-US browsers; this shows "Mar 5, 2026". */}
                                        <DatePicker
                                          value={rawVal}
                                          allowClear
                                          onChange={(e) => patchRow(section.id, row.line, { [col.key]: e.target.value || null })}
                                          fieldStyle={cellInputStyle}
                                        />
                                      </td>
                                    );
                                  }
                                  if (col.type === 'number') {
                                    return (
                                      <td key={col.key} style={{ padding: '6px' }}>
                                        <input
                                          type="number"
                                          value={row[col.key] ?? ''}
                                          onChange={(e) => updateLocalRow(section.id, row.line, {
                                            [col.key]: e.target.value === '' ? null : Number(e.target.value),
                                          })}
                                          onBlur={(e) => commitLocalRow(
                                            section.id, row.line, col.key, e.target.value === '' ? null : Number(e.target.value),
                                          )}
                                          style={{ ...cellInputStyle, width: col.width || 85 }}
                                        />
                                      </td>
                                    );
                                  }
                                  if (col.type === 'discountAmount') {
                                    // Only the percent is stored; this cell writes it.
                                    const price = col.listPrice(row);
                                    return (
                                      <td key={col.key} style={{ padding: '6px' }}>
                                        <input
                                          type="number"
                                          min="0"
                                          aria-label={t(col.label)}
                                          disabled={!(price > 0)}
                                          value={price > 0 ? percentToAmount(price, row[col.percentKey]) || '' : ''}
                                          onChange={(e) => {
                                            const off = Math.max(0, Number(e.target.value) || 0);
                                            updateLocalRow(section.id, row.line, { [col.percentKey]: amountToPercent(col.listPrice(row, off), off) });
                                          }}
                                          onBlur={() => commitLocalRow(section.id, row.line, col.percentKey, row[col.percentKey])}
                                          style={{ ...cellInputStyle, width: col.width }}
                                        />
                                      </td>
                                    );
                                  }
                                  return (
                                    <td key={col.key} style={{ padding: '6px' }}>
                                      <input
                                        value={row[col.key] ?? ''}
                                        dir={col.dir}
                                        onChange={(e) => updateLocalRow(section.id, row.line, { [col.key]: e.target.value })}
                                        onBlur={(e) => commitLocalRow(section.id, row.line, col.key, e.target.value)}
                                        style={{ ...cellInputStyle, minWidth: col.minWidth || 110 }}
                                      />
                                    </td>
                                  );
                                })}
                                <td style={{ padding: '6px' }}>
                                  {isPending(rowKey(section.id, row.line)) ? (
                                    <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--t3)', fontWeight: 600 }}>
                                      <Spinner size="sm" /> {t('Saving…')}
                                    </span>
                                  ) : (
                                    <span style={{ color: confidenceColor(row.status === 'ready' ? 'high' : 'low'), fontWeight: 700 }}>
                                      {row.status}
                                    </span>
                                  )}
                                  {row.issues?.[0] && (
                                    <div style={{ color: 'var(--t4)', marginTop: 2 }}>{row.issues[0]}</div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {!filteredRows.length && (
                          <p style={{ fontSize: 12, color: 'var(--t4)', padding: 12 }}>{t('No rows in this filter')}</p>
                        )}
                      </div>
                    );
                  })()}
                </Card>
              </>
            )}
          </>
        )}
      </div>
    </Layout>
  );
}

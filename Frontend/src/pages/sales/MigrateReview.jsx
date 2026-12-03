import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import Layout from '../../components/Layout';
import { PageHeader, Card, Btn, Spinner } from '../../components/ui';
import usePageTitle from '../../hooks/usePageTitle';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import {
  confirmMigrationDraft,
  getMigrationAssignees,
  getMigrationDraft,
  getMigrationJob,
  patchMigrationDraft,
} from '../../api/endpoints';
import { AlertTriangle, Check, Circle, CircleDot } from 'lucide-react';

const COLUMN_ROLES = [
  'ignore', 'date', 'name', 'phone', 'offer', 'amount', 'branch', 'salesman', 'coach', 'gender', 'source',
  'email', 'role', 'status', 'duration', 'freeze', 'sessions', 'packageName', 'startDate', 'endDate',
  'locationCode', 'productName', 'sku', 'stock', 'category', 'receipt', 'paymentMethod', 'items',
  'className', 'capacity',
];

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
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [filter, setFilter] = useState('needs_review');
  const [activeSectionId, setActiveSectionId] = useState(null);
  const [job, setJob] = useState(null);
  const [acceptLowConfidence, setAcceptLowConfidence] = useState(false);
  const pollRef = useRef(null);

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

  const savePatch = async (patch) => {
    setSaving(true);
    try {
      const res = await patchMigrationDraft(draftId, patch);
      setDraft(res.data);
      if (patch.entityType || patch.columns) {
        toast.success(t('Rebuilt rows for this section'));
      }
      return res.data;
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not save changes'));
      throw err;
    } finally {
      setSaving(false);
    }
  };

  const updateLocalRow = (line, fields) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const targetId = activeSectionId || prev.sections?.[0]?.id;
      if (!targetId) return prev;
      const sections = (prev.sections || []).map((s) => {
        if (s.id !== targetId) return s;
        return {
          ...s,
          rows: (s.rows || []).map((r) => (r.line === line ? { ...r, ...fields } : r)),
        };
      });
      return { ...prev, sections };
    });
  };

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

  const needsAssignee = useMemo(() => {
    if (!draft) return false;
    return (draft.sections || []).some(
      (s) => s.include && ['sales_ledger', 'members', 'contracts', 'dropins'].includes(s.entityType),
    );
  }, [draft]);

  const canConfirm = draft
    && draft.status === 'review'
    && includedNeedsReview === 0
    && (draft.sections || []).some((s) => s.include)
    && (!needsAssignee || Boolean(draft.assigneeUserId))
    && ((draft.sections || []).every((s) => !s.include || s.entityConfidence !== 'low') || acceptLowConfidence)
    && (lowConfidenceActive.length === 0 || acceptLowConfidence);

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setConfirming(true);
    try {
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
      'dropins', 'products', 'retail_sales', 'classes', 'unknown',
    ]));
  const rowRevision = `${section?.id || ''}-${draft.updatedAt || draft.createdAt || ''}`;

  return (
    <Layout>
      <PageHeader title={t('Review import')} backTo="/sales/import" backLabel={t('Import')} />

      <div className="page-wrap" style={{ paddingTop: 16, paddingBottom: 48, display: 'grid', gap: 14 }}>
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
                  {!assigneeLocked && needsAssignee && (
                    <label style={{ fontSize: 12, color: 'var(--t3)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      {t('Assignee')}
                      <select
                        value={draft.assigneeUserId || ''}
                        onChange={(e) => savePatch({ assigneeUserId: e.target.value || null })}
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
                    </label>
                  )}
                  {assigneeLocked && <span style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Assigned to you')}</span>}
                  <Btn size="md" disabled={!canConfirm || confirming || saving} onClick={handleConfirm}>
                    {confirming ? <Spinner size="sm" /> : null}
                    {t('Confirm import')}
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
                        onChange={(e) => savePatch({ sectionId: section.id, include: e.target.checked })}
                      />
                      {t('Include this section')}
                    </label>
                    <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
                      {t('Entity type')}
                      <select
                        value={section.entityType}
                        onChange={(e) => savePatch({ sectionId: section.id, entityType: e.target.value, include: e.target.value !== 'unknown' })}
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
                        <select
                          value={col.role}
                          onChange={async (e) => {
                            const role = e.target.value;
                            const nextColumns = section.columns.map((c) => (
                              c.index === col.index
                                ? { ...c, role, excluded: role === 'ignore' }
                                : (role !== 'ignore' && c.role === role ? { ...c, role: 'ignore', excluded: true } : c)
                            )).map((c) => (
                              c.index === col.index && role !== 'ignore' ? { ...c, excluded: false } : c
                            ));
                            await savePatch({
                              sectionId: section.id,
                              columns: nextColumns,
                              forceIncludeColumns: role !== 'ignore' ? [col.index] : [],
                            });
                          }}
                          style={{
                            fontFamily: 'inherit', fontSize: 12, padding: '6px 8px',
                            borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--t1)',
                          }}
                        >
                          {COLUMN_ROLES.map((role) => (
                            <option key={role} value={role}>{role}</option>
                          ))}
                        </select>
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
                                onChange={async (e) => {
                                  const branchMap = section.branchMap.map((row, i) => (
                                    i === idx ? { ...row, action: e.target.value } : row
                                  ));
                                  await savePatch({ sectionId: section.id, branchMap });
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
                                onChange={async (e) => {
                                  const packageMap = section.packageMap.map((row, i) => (
                                    i === idx ? { ...row, action: e.target.value } : row
                                  ));
                                  await savePatch({ sectionId: section.id, packageMap });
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

                <Card>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
                    <h3 style={{ fontSize: 14, fontWeight: 700 }}>{t('Rows')}</h3>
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

                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 760 }}>
                      <thead>
                        <tr style={{ textAlign: 'start', color: 'var(--t4)', borderBottom: '1px solid var(--border)' }}>
                          <th style={{ padding: '8px 6px' }}>{t('In')}</th>
                          <th style={{ padding: '8px 6px' }}>{t('Line')}</th>
                          <th style={{ padding: '8px 6px' }}>{t('Name')}</th>
                          <th style={{ padding: '8px 6px' }}>{t('Phone')}</th>
                          <th style={{ padding: '8px 6px' }}>{t('Detail')}</th>
                          <th style={{ padding: '8px 6px' }}>{t('Kind')}</th>
                          <th style={{ padding: '8px 6px' }}>{t('Amount')}</th>
                          {['members', 'contracts', 'sales_ledger', 'dropins'].includes(section.entityType) && (
                            <>
                              <th style={{ padding: '8px 6px' }}>{t('Sales Rep')}</th>
                              <th style={{ padding: '8px 6px' }}>{t('Coach')}</th>
                            </>
                          )}
                          <th style={{ padding: '8px 6px' }}>{t('Status')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRows.map((row) => (
                          <tr key={`${rowRevision}-${row.line}`} style={{ borderBottom: '1px solid var(--border)' }}>
                            <td style={{ padding: '6px' }}>
                              <input
                                type="checkbox"
                                checked={row.include !== false && row.status !== 'excluded'}
                                onChange={async (e) => {
                                  await savePatch({
                                    sectionId: section.id,
                                    rows: [{ line: row.line, include: e.target.checked }],
                                  });
                                }}
                              />
                            </td>
                            <td style={{ padding: '6px', color: 'var(--t4)' }}>{row.line}</td>
                            <td style={{ padding: '6px' }}>
                              <input
                                value={row.name || ''}
                                onChange={(e) => updateLocalRow(row.line, { name: e.target.value })}
                                onBlur={async (e) => {
                                  await savePatch({ sectionId: section.id, rows: [{ line: row.line, name: e.target.value }] });
                                }}
                                style={{ width: '100%', minWidth: 110, fontFamily: 'inherit', fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)' }}
                              />
                            </td>
                            <td style={{ padding: '6px' }}>
                              <input
                                value={row.phone || row.email || ''}
                                dir="ltr"
                                onChange={(e) => {
                                  if (section.entityType === 'staff' && e.target.value.includes('@')) {
                                    updateLocalRow(row.line, { email: e.target.value });
                                  } else {
                                    updateLocalRow(row.line, { phone: e.target.value });
                                  }
                                }}
                                onBlur={async (e) => {
                                  const patch = section.entityType === 'staff'
                                    ? { line: row.line, email: e.target.value.includes('@') ? e.target.value : row.email, phone: e.target.value }
                                    : { line: row.line, phone: e.target.value };
                                  await savePatch({ sectionId: section.id, rows: [patch] });
                                }}
                                style={{ width: '100%', minWidth: 110, fontFamily: 'inherit', fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)' }}
                              />
                            </td>
                            <td style={{ padding: '6px', maxWidth: 220 }}>
                              <input
                                value={row.offerRaw || row.duration || row.receipt || row.items || row.category || ''}
                                onChange={(e) => updateLocalRow(row.line, { offerRaw: e.target.value })}
                                onBlur={async (e) => {
                                  await savePatch({
                                    sectionId: section.id,
                                    rows: [{ line: row.line, offerRaw: e.target.value }],
                                  });
                                }}
                                style={{ width: '100%', fontFamily: 'inherit', fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)' }}
                              />
                            </td>
                            <td style={{ padding: '6px' }}>
                              <select
                                value={row.offerKind || 'unknown'}
                                onChange={async (e) => {
                                  await savePatch({
                                    sectionId: section.id,
                                    rows: [{ line: row.line, offerKind: e.target.value }],
                                  });
                                }}
                                style={{ fontFamily: 'inherit', fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)' }}
                              >
                                <option value="membership">{t('membership')}</option>
                                <option value="session_pack">{t('session_pack')}</option>
                                <option value="dropin">{t('dropin')}</option>
                                <option value="deposit">{t('deposit')}</option>
                                <option value="guest">{t('guest')}</option>
                                <option value="staff">{t('staff')}</option>
                                <option value="product">{t('product')}</option>
                                <option value="class">{t('class')}</option>
                                <option value="unknown">{t('unknown')}</option>
                              </select>
                            </td>
                            <td style={{ padding: '6px' }}>
                              <input
                                type="number"
                                value={row.amount ?? ''}
                                onChange={(e) => updateLocalRow(row.line, {
                                  amount: e.target.value === '' ? null : Number(e.target.value),
                                })}
                                onBlur={async (e) => {
                                  await savePatch({
                                    sectionId: section.id,
                                    rows: [{ line: row.line, amount: e.target.value === '' ? null : Number(e.target.value) }],
                                  });
                                }}
                                style={{ width: 80, fontFamily: 'inherit', fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)' }}
                              />
                            </td>
                            {['members', 'contracts', 'sales_ledger', 'dropins'].includes(section.entityType) && (
                              <>
                                <td style={{ padding: '6px' }}>
                                  <select
                                    value={row.salesmanId || ''}
                                    disabled={assigneeLocked}
                                    onChange={async (e) => {
                                      const picked = assignees.find((a) => a._id === e.target.value);
                                      await savePatch({
                                        sectionId: section.id,
                                        rows: [{
                                          line: row.line,
                                          salesmanId: e.target.value || null,
                                          salesman: picked ? picked.name : row.salesman,
                                        }],
                                      });
                                    }}
                                    style={{ fontFamily: 'inherit', fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)', maxWidth: 140 }}
                                  >
                                    <option value="">{row.salesman ? t('{name} (auto)', { name: row.salesman }) : t('Default')}</option>
                                    {assignees.map((a) => (
                                      <option key={a._id} value={a._id}>{a.name}</option>
                                    ))}
                                  </select>
                                </td>
                                <td style={{ padding: '6px' }}>
                                  <select
                                    value={row.coachId || ''}
                                    onChange={async (e) => {
                                      const picked = coaches.find((c) => c._id === e.target.value);
                                      await savePatch({
                                        sectionId: section.id,
                                        rows: [{
                                          line: row.line,
                                          coachId: e.target.value || null,
                                          coach: picked ? picked.name : '',
                                        }],
                                      });
                                    }}
                                    style={{ fontFamily: 'inherit', fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)', maxWidth: 140 }}
                                  >
                                    <option value="">{row.coach ? t('{name} (auto)', { name: row.coach }) : t('None')}</option>
                                    {coaches.map((c) => (
                                      <option key={c._id} value={c._id}>{c.name}</option>
                                    ))}
                                  </select>
                                </td>
                              </>
                            )}
                            <td style={{ padding: '6px' }}>
                              <span style={{ color: confidenceColor(row.status === 'ready' ? 'high' : 'low'), fontWeight: 700 }}>
                                {row.status}
                              </span>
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
                </Card>
              </>
            )}
          </>
        )}
      </div>
    </Layout>
  );
}

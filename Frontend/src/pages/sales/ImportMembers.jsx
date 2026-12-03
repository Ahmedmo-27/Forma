import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import Layout from '../../components/Layout';
import { PageHeader, Card, Btn, Spinner } from '../../components/ui';
import usePageTitle from '../../hooks/usePageTitle';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { tr } from '../../i18n/translate';
import {
  analyzeMigrationSheet,
  bulkImportMembers,
  getMemberImportJob,
} from '../../api/endpoints';
import { validateFile, SPREADSHEET_EXTENSIONS } from '../../lib/validation';
import {
  AlertTriangle, BarChart3, Check, Circle, CircleDot, Download, FolderOpen, X,
} from 'lucide-react';

const STEPS = [
  { key: 'received', label: tr('File received') },
  { key: 'divided', label: tr('Split into parts') },
  { key: 'importing', label: tr('Importing') },
  { key: 'done', label: tr('Finished') },
];

function withNode(text, token, node) {
  const [before, after = ''] = text.split(token);
  return <>{before}{node}{after}</>;
}

function stepState(job, key) {
  if (!job) return key === 'received' ? 'active' : 'waiting';
  const finished = job.status === 'completed' || job.status === 'failed';
  if (key === 'received') return 'done';
  if (key === 'divided') return 'done';
  if (key === 'importing') return finished ? 'done' : 'active';
  return finished ? (job.status === 'failed' ? 'failed' : 'done') : 'waiting';
}

export default function ImportMembers() {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  usePageTitle(t('Import Members'));
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const guestFileRef = useRef(null);
  const pollRef = useRef(null);
  const toldRef = useRef(false);
  const sawRunningRef = useRef(false);

  const [mode, setMode] = useState('smart');
  const [file, setFile] = useState(null);
  const [guestFile, setGuestFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [job, setJob] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    const saved = sessionStorage.getItem('ff_member_import_job');
    if (saved) watchJob(saved);
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const watchJob = (jobId) => {
    const tick = async () => {
      try {
        const res = await getMemberImportJob(jobId);
        setJob(res.data);
        if (res.data.status === 'processing') sawRunningRef.current = true;
        if (res.data.status === 'completed' || res.data.status === 'failed') {
          if (sawRunningRef.current && !toldRef.current) {
            toldRef.current = true;
            if (res.data.status === 'completed' && res.data.summary.created > 0) {
              toast.success(res.data.summary.created === 1
                ? t('1 member imported')
                : t('{count} members imported', { count: res.data.summary.created }));
            } else if (res.data.status === 'failed') {
              toast.error(res.data.errorMessage || t('Import stopped'));
            } else {
              toast.error(t('No new members were imported'));
            }
          }
          return;
        }
        pollRef.current = setTimeout(tick, 800);
      } catch (err) {
        if (err.response?.status === 404) {
          sessionStorage.removeItem('ff_member_import_job');
          return;
        }
        setJob((current) => current && ({
          ...current,
          pollError: err.response?.data?.message || t('Could not refresh the import status'),
        }));
        pollRef.current = setTimeout(tick, 2000);
      }
    };
    tick();
  };

  const handleSmartFile = (nextFile) => {
    if (!nextFile) return;
    const check = validateFile(nextFile, { maxSizeMB: 5, allowedExtensions: SPREADSHEET_EXTENSIONS });
    if (!check.valid) { toast.error(check.error); return; }
    setFile(nextFile);
  };

  const handleGuestFile = (nextFile) => {
    if (!nextFile) return;
    const check = validateFile(nextFile, { maxSizeMB: 5, allowedExtensions: ['.csv'] });
    if (!check.valid) { toast.error(check.error); return; }
    setGuestFile(nextFile);
    setJob(null);
    toldRef.current = false;
    sawRunningRef.current = false;
  };

  const handleAnalyze = async () => {
    if (!file) { toast.error(t('Please select a file first')); return; }
    setUploading(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await analyzeMigrationSheet(body);
      const draftId = res.data.draftId;
      sessionStorage.setItem('ff_migration_draft', draftId);
      toast.success(t('Sheet analyzed — review before importing'));
      navigate(`/sales/import/review/${draftId}`);
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not analyze spreadsheet'));
      setUploading(false);
    }
  };

  const handleGuestImport = async () => {
    if (!guestFile) { toast.error(t('Please select a file first')); return; }
    setUploading(true);
    toldRef.current = false;
    sawRunningRef.current = true;
    try {
      const body = new FormData();
      body.append('file', guestFile);
      const res = await bulkImportMembers(body);
      setJob(res.data);
      sessionStorage.setItem('ff_member_import_job', res.data.jobId);
      setUploading(false);
      watchJob(res.data.jobId);
    } catch (err) {
      toast.error(err.response?.data?.message || t('Import failed'));
      setUploading(false);
    }
  };

  const resetSmart = () => {
    setFile(null);
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const resetGuest = () => {
    if (pollRef.current) clearTimeout(pollRef.current);
    setGuestFile(null);
    setJob(null);
    setUploading(false);
    toldRef.current = false;
    sawRunningRef.current = false;
    sessionStorage.removeItem('ff_member_import_job');
    if (guestFileRef.current) guestFileRef.current.value = '';
  };

  const running = uploading || (job && job.status === 'processing');
  const showGuestPicker = mode === 'guest' && !uploading && !job;

  return (
    <Layout>
      <PageHeader
        walkthrough="import-header"
        title={t('Import Members')}
        backTo="/reports"
        backLabel={t('Reports')}
      />

      <div className="page-wrap" data-walkthrough="import-board" style={{ paddingTop: 20, paddingBottom: 40 }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
          <Btn
            size="sm"
            variant={mode === 'smart' ? 'primary' : 'outline'}
            onClick={() => setMode('smart')}
          >
            {t('Smart import')}
          </Btn>
          <Btn
            size="sm"
            variant={mode === 'guest' ? 'primary' : 'outline'}
            onClick={() => setMode('guest')}
          >
            {t('Guest CSV')}
          </Btn>
        </div>

        {mode === 'smart' && (
          <>
            <Card>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background: 'color-mix(in srgb, var(--navy) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--navy) 20%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: 'var(--navy)' }}><Download size={20} aria-hidden /></div>
                <div>
                  <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)', marginBottom: 6 }}>{t('How to use')}</h3>
                  <p style={{ fontSize: 13, color: 'var(--t3)', lineHeight: 1.6, marginBottom: 8 }}>
                    {t('Upload an Excel or CSV sales sheet (with or without headers). The system classifies columns and offers, then you confirm before anything is inserted.')}
                  </p>
                  <p style={{ fontSize: 12, color: 'var(--t4)' }}>
                    {t('Supports memberships, drop-ins, freezes, shared packages, and branch names. Low-confidence columns stay excluded until you map them.')}
                  </p>
                </div>
              </div>
            </Card>

            <Card>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                style={{ display: 'none' }}
                onChange={(event) => handleSmartFile(event.target.files[0])}
              />
              <div
                data-walkthrough="import-drop"
                onClick={() => !file && !uploading && fileRef.current?.click()}
                onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragOver(false);
                  handleSmartFile(event.dataTransfer.files[0]);
                }}
                style={{
                  border: `2px dashed ${dragOver ? 'var(--navy)' : file ? 'var(--green)' : 'var(--border-md)'}`,
                  borderRadius: 12, padding: '40px 24px', textAlign: 'center',
                  background: dragOver ? 'color-mix(in srgb, var(--navy) 4%, transparent)' : file ? 'rgba(34,197,94,0.04)' : 'var(--bg)',
                  cursor: file || uploading ? 'default' : 'pointer',
                }}
              >
                {file ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                    <BarChart3 size={40} strokeWidth={1.25} aria-hidden style={{ color: 'var(--t2)' }} />
                    <p style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)' }}>{file.name}</p>
                    <p style={{ fontSize: 12, color: 'var(--t4)' }}>{t('{size} KB', { size: (file.size / 1024).toFixed(1) })}</p>
                    {!uploading && (
                      <button type="button" onClick={(event) => { event.stopPropagation(); resetSmart(); }}
                        style={{ fontSize: 12, color: 'var(--red)', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <X size={12} aria-hidden /> {t('Remove')}
                      </button>
                    )}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                    <FolderOpen size={40} strokeWidth={1.25} aria-hidden style={{ opacity: 0.3, color: 'var(--t2)' }} />
                    <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--t2)' }}>{t('Drop your Excel or CSV file here')}</p>
                    <p style={{ fontSize: 12, color: 'var(--t4)' }}>{t('or click to browse')}</p>
                    <p style={{ fontSize: 11, color: 'var(--t4)' }}>{t('.xlsx / .csv — max 5 MB')}</p>
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                {!file && <Btn variant="outline" size="md" onClick={() => fileRef.current?.click()}>{t('Browse File')}</Btn>}
                {file && (
                  <Btn size="md" disabled={uploading} onClick={handleAnalyze}>
                    {uploading ? <Spinner size="sm" /> : <Download size={16} aria-hidden />}
                    {uploading ? t('Analyzing…') : t('Analyze & Review')}
                  </Btn>
                )}
              </div>
            </Card>
          </>
        )}

        {mode === 'guest' && (
          <>
            <Card>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background: 'color-mix(in srgb, var(--navy) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--navy) 20%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: 'var(--navy)' }}><Download size={20} aria-hidden /></div>
                <div>
                  <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)', marginBottom: 6 }}>{t('Guest CSV')}</h3>
                  <p style={{ fontSize: 13, color: 'var(--t3)', lineHeight: 1.6, marginBottom: 8 }}>
                    {withNode(
                      t('Upload a CSV file ({ext}) with at least two columns. Large sheets are split into parts and imported in the background.'),
                      '{ext}',
                      <code dir="ltr" style={{ background: 'var(--bg)', padding: '1px 6px', borderRadius: 4, fontSize: 12 }}>.csv</code>,
                    )}
                  </p>
                  <div data-walkthrough="import-columns" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {[
                      { col: 'name', desc: tr('Full name of the person') },
                      { col: 'phone', desc: tr('Phone number (also accepts "number", "mobile")') },
                    ].map(({ col, desc }) => (
                      <div key={col} style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 14px', fontSize: 12 }}>
                        <span style={{ fontWeight: 700, color: 'var(--navy)', fontFamily: 'monospace' }}>{col}</span>
                        <span style={{ color: 'var(--t3)', marginInlineStart: 8 }}>{t(desc)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </Card>

            {showGuestPicker && (
              <Card>
                <input ref={guestFileRef} type="file" accept=".csv,text/csv" style={{ display: 'none' }}
                  onChange={(event) => handleGuestFile(event.target.files[0])} />
                <div
                  onClick={() => !guestFile && guestFileRef.current?.click()}
                  onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragOver(false);
                    handleGuestFile(event.dataTransfer.files[0]);
                  }}
                  style={{
                    border: `2px dashed ${dragOver ? 'var(--navy)' : guestFile ? 'var(--green)' : 'var(--border-md)'}`,
                    borderRadius: 12, padding: '40px 24px', textAlign: 'center',
                    background: dragOver ? 'color-mix(in srgb, var(--navy) 4%, transparent)' : guestFile ? 'rgba(34,197,94,0.04)' : 'var(--bg)',
                    cursor: guestFile ? 'default' : 'pointer',
                  }}
                >
                  {guestFile ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                      <BarChart3 size={40} strokeWidth={1.25} aria-hidden style={{ color: 'var(--t2)' }} />
                      <p style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)' }}>{guestFile.name}</p>
                      <button type="button" onClick={(event) => { event.stopPropagation(); resetGuest(); }}
                        style={{ fontSize: 12, color: 'var(--red)', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>
                        {t('Remove')}
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                      <FolderOpen size={40} strokeWidth={1.25} aria-hidden style={{ opacity: 0.3, color: 'var(--t2)' }} />
                      <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--t2)' }}>{t('Drop your CSV file here')}</p>
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                  {guestFile && <Btn size="md" onClick={handleGuestImport}><Download size={16} aria-hidden /> {t('Import Now')}</Btn>}
                </div>
              </Card>
            )}

            {(uploading || job) && mode === 'guest' && (
              <Card>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', marginBottom: 16 }}>
                  <div>
                    <h3 style={{ fontSize: 15, fontWeight: 800, color: 'var(--t1)', marginBottom: 4 }}>
                      {uploading ? t('Uploading the file') : job.stage}
                    </h3>
                    <p style={{ fontSize: 12, color: 'var(--t4)' }}>
                      {job?.fileName || guestFile?.name}
                      {running ? ` · ${t('You can leave this page. The import keeps going.')}` : ''}
                    </p>
                  </div>
                  {running && <Spinner size="sm" />}
                </div>

                <ol style={{ listStyle: 'none', display: 'grid', gap: 8, marginBottom: 18 }}>
                  {STEPS.map((step) => {
                    const state = stepState(uploading ? null : job, step.key);
                    const color = state === 'failed' ? 'var(--red)' : state === 'waiting' ? 'var(--t4)' : 'var(--navy)';
                    return (
                      <li key={step.key} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color }}>
                        <span aria-hidden="true" style={{ width: 18, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {state === 'done' ? <Check size={14} strokeWidth={2.5} /> : state === 'failed' ? <AlertTriangle size={14} /> : state === 'active' ? <CircleDot size={14} /> : <Circle size={12} />}
                        </span>
                        <span style={{ fontWeight: state === 'active' ? 700 : 500 }}>{t(step.label)}</span>
                      </li>
                    );
                  })}
                </ol>

                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={job?.totalRows || 0}
                  aria-valuenow={job?.processedRows || 0}
                  style={{ height: 8, borderRadius: 99, background: 'var(--bg)', border: '1px solid var(--border)', overflow: 'hidden' }}
                >
                  <div style={{
                    width: `${uploading ? 8 : job?.percent || 0}%`,
                    height: '100%',
                    background: job?.status === 'failed' ? 'var(--red)' : 'var(--navy)',
                    transition: 'width 0.3s ease',
                  }} />
                </div>
                {job && (
                  <p aria-live="polite" style={{ fontSize: 12, color: 'var(--t3)', marginTop: 8 }}>
                    {t('{done} of {total} rows · {percent}%', { done: fmtNumber(job.processedRows), total: fmtNumber(job.totalRows), percent: job.percent })}
                  </p>
                )}
                {job && !running && (
                  <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
                    <Btn variant="outline" size="sm" onClick={resetGuest}>{t('Import another file')}</Btn>
                    <Btn size="sm" onClick={() => navigate('/reports/imported')}>{t('View imported')}</Btn>
                  </div>
                )}
              </Card>
            )}
          </>
        )}
      </div>
    </Layout>
  );
}

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { Modal, Btn, Spinner, Radio } from './ui';
import { useI18n } from '../i18n/useI18n';
import { useFormat } from '../i18n/useFormat';
import { tr } from '../i18n/translate';
import { undoImport } from '../api/endpoints';

const SUMMARY_PARTS = [
  ['membersCreated', tr('1 member'), tr('{count} members')],
  ['subscriptions', tr('1 subscription'), tr('{count} subscriptions')],
  ['dropIns', tr('1 drop-in'), tr('{count} drop-ins')],
  ['packages', tr('1 package'), tr('{count} packages')],
  ['locations', tr('1 branch'), tr('{count} branches')],
  ['staff', tr('1 staff member'), tr('{count} staff')],
  ['products', tr('1 product'), tr('{count} products')],
  ['sales', tr('1 retail sale'), tr('{count} retail sales')],
  ['sessions', tr('1 class'), tr('{count} classes')],
];

function useSummaryText() {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  return (summary = {}) => {
    const parts = SUMMARY_PARTS
      .filter(([key]) => Number(summary[key]) > 0)
      .map(([key, one, many]) => (Number(summary[key]) === 1 ? t(one) : t(many, { count: fmtNumber(summary[key]) })));
    return parts.length ? parts.join(' · ') : t('Nothing was added');
  };
}

function fileNames(item) {
  const names = (item.files || []).map((f) => f.name).filter(Boolean);
  return names.length ? names : [item.fileName].filter(Boolean);
}

function ImportRow({ item, selected, onSelect, showRadio }) {
  const { t } = useI18n();
  const { fmtDateTime } = useFormat();
  const summaryText = useSummaryText();
  const names = fileNames(item);
  const body = (
    <div style={{ minWidth: 0, flex: 1 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>
          {fmtDateTime(item.createdAt)}
        </span>
        {item.status === 'failed' && (
          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--red)' }}>· {t('Stopped partway')}</span>
        )}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
        {names.map((name, idx) => (
          <span key={`${name}-${idx}`} style={{
            display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--t2)',
            background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: '2px 8px',
          }}>
            <FileSpreadsheet size={11} aria-hidden /> <span dir="auto">{name}</span>
          </span>
        ))}
      </div>
      <div style={{ fontSize: 12, color: 'var(--t3)' }}>{summaryText(item.summary)}</div>
    </div>
  );

  if (!showRadio) {
    return (
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px' }}>{body}</div>
    );
  }
  return (
    <label style={{
      display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer',
      border: `1px solid ${selected ? 'var(--navy)' : 'var(--border)'}`,
      background: selected ? 'color-mix(in srgb, var(--navy) 5%, transparent)' : 'transparent',
      borderRadius: 10, padding: '12px 14px',
    }}>
      <Radio name="undo-import" value={item.jobId} checked={selected} onChange={() => onSelect(item.jobId)} style={{ marginTop: 2 }} />
      {body}
    </label>
  );
}

/**
 * Undo one of the user's own imports. With several imports it first asks which
 * one; with one it goes straight to the confirmation.
 */
export default function UndoImportModal({ open, imports = [], onClose, onUndone }) {
  const { t } = useI18n();
  const many = imports.length > 1;
  const [step, setStep] = useState('pick');
  const [selectedId, setSelectedId] = useState(null);
  const [working, setWorking] = useState(false);
  const [conflicts, setConflicts] = useState(null);

  useEffect(() => {
    if (!open) return;
    setStep(imports.length > 1 ? 'pick' : 'confirm');
    setSelectedId(imports[0]?.jobId || null);
    setConflicts(null);
    setWorking(false);
  }, [open, imports]);

  if (!open) return null;
  const selected = imports.find((item) => item.jobId === selectedId) || imports[0];
  const close = () => { if (!working) onClose(); };

  const runUndo = async () => {
    if (!selected) return;
    setWorking(true);
    setConflicts(null);
    try {
      await undoImport(selected.jobId);
      toast.success(t('Import undone'));
      onUndone?.(selected.jobId);
    } catch (err) {
      const data = err.response?.data || {};
      if (Array.isArray(data.conflicts) && data.conflicts.length) {
        setConflicts({ message: data.message, list: data.conflicts });
      } else {
        toast.error(data.message || t('Could not undo the import'));
      }
      setWorking(false);
    }
  };

  if (step === 'pick') {
    return (
      <Modal
        open
        onClose={close}
        title={t('Which import do you want to undo?')}
        footer={<>
          <Btn variant="ghost" size="sm" onClick={close}>{t('Cancel')}</Btn>
          <Btn size="sm" disabled={!selected} onClick={() => setStep('confirm')}>{t('Continue')}</Btn>
        </>}
      >
        <p style={{ fontSize: 13, color: 'var(--t3)', marginBottom: 12, lineHeight: 1.6 }}>
          {t('These are your latest imports, newest first.')}
        </p>
        <div style={{ display: 'grid', gap: 8 }}>
          {imports.map((item) => (
            <ImportRow
              key={item.jobId}
              item={item}
              showRadio
              selected={item.jobId === selected?.jobId}
              onSelect={setSelectedId}
            />
          ))}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={close}
      title={t('Undo this import?')}
      footer={<>
        {many
          ? <Btn variant="ghost" size="sm" disabled={working} onClick={() => { setConflicts(null); setStep('pick'); }}>{t('Back')}</Btn>
          : <Btn variant="ghost" size="sm" disabled={working} onClick={close}>{t('Cancel')}</Btn>}
        <Btn variant="danger" size="sm" disabled={working || !selected} onClick={runUndo}>
          {working ? <Spinner size="sm" /> : t('Undo import')}
        </Btn>
      </>}
    >
      {selected && <ImportRow item={selected} />}
      <p style={{ fontSize: 13, color: 'var(--t2)', lineHeight: 1.6, marginTop: 12 }}>
        {t('Everything this import added will be deleted, and members it changed go back to how they were. This cannot be reversed.')}
      </p>
      {Number(selected?.summary?.staff) > 0 && (
        <p style={{ fontSize: 12, color: 'var(--t3)', lineHeight: 1.6, marginTop: 6 }}>
          {t('Invite emails already sent to imported staff cannot be recalled, but their links will stop working.')}
        </p>
      )}
      {conflicts && (
        <div role="alert" style={{
          marginTop: 14, border: '1px solid var(--red-bd)', background: 'var(--red-bg)',
          borderRadius: 10, padding: '12px 14px',
        }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', color: 'var(--red)', fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
            <AlertTriangle size={15} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{conflicts.message ? t(conflicts.message) : t('This import cannot be undone yet.')}</span>
          </div>
          <ul style={{ margin: 0, paddingInlineStart: 22, display: 'grid', gap: 4, maxHeight: 180, overflowY: 'auto' }}>
            {conflicts.list.map((c, idx) => (
              <li key={idx} style={{ fontSize: 12, color: 'var(--t2)' }}>
                {t(c.reason)}{c.name ? <>: <strong dir="auto">{c.name}</strong></> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

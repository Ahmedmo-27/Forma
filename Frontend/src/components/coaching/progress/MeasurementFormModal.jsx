import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ChevronDown, ChevronUp, FileText, Image as ImageIcon, ScanLine } from 'lucide-react';
import { Alert, Btn, Checkbox, Input, Modal, Spinner, Textarea } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { tr } from '../../../i18n/translate';
import { createMeasurement, updateMeasurement, uploadMeasurementPhoto, scanMeasurement } from '../../../api/coachingProgress';
import { readyForUpload } from '../../../lib/shrinkImage';
import { uploadHint } from '../../../lib/validation';
import {
  MEASUREMENT_FIELDS, SEGMENT_FIELDS, CIRCUMFERENCE_FIELDS,
  emptyMeasurementForm, measurementToForm, validateMeasurementForm, formToPayload,
} from '../../../lib/progress';

const MAIN = ['weightKg', 'skeletalMuscleMassKg', 'bodyFatMassKg', 'bodyFatPct'];

const PRINTOUT_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,.pdf';

/**
 * Add or edit one InBody entry. Staff (coach, reception, managers) record it; on create the printout (photo or
 * PDF) can be scanned to fill the numbers, and is attached to the entry. `canComment` adds the coach comment field.
 */
export default function MeasurementFormModal({ memberId, measurement, canComment, onClose, onSaved }) {
  const { t } = useI18n();
  const editing = Boolean(measurement);
  const [form, setForm] = useState(() => (editing ? measurementToForm(measurement) : emptyMeasurementForm()));
  const [errors, setErrors] = useState({});
  const [more, setMore] = useState(() => editing && MEASUREMENT_FIELDS.some((f) => !MAIN.includes(f.key) && measurement[f.key] != null));
  const [photo, setPhoto] = useState(null);
  const [saving, setSaving] = useState(false);
  // Scan: the parser's draft fills the form; staff must confirm they checked it against the printout.
  const [scanning, setScanning] = useState(false);
  const [scan, setScan] = useState(null); // { found, unsure, fileName } after a scan
  const [scanError, setScanError] = useState('');
  const [checked, setChecked] = useState(false);
  const imageInput = useRef(null);
  const pdfInput = useRef(null);

  const runScan = async (file) => {
    if (!file) return;
    setScanning(true);
    setScanError('');
    setScan(null);
    setChecked(false);
    setPhoto(file); // the scanned printout is kept with the entry
    try {
      const { data } = await scanMeasurement(file);
      const filled = {};
      for (const f of MEASUREMENT_FIELDS) {
        if (data.values?.[f.key] != null) filled[f.key] = String(data.values[f.key]);
      }
      setForm((prev) => ({ ...prev, ...filled, ...(data.measuredOn ? { measuredAt: data.measuredOn } : {}) }));
      setErrors({});
      if (Object.keys(filled).some((k) => !MAIN.includes(k))) setMore(true);
      setScan({ found: Object.keys(filled), unsure: data.unsure || [], fileName: file.name });
    } catch (err) {
      setScanError(err?.response?.data?.message || t("We couldn't read this printout. Enter the numbers yourself."));
    } finally {
      setScanning(false);
    }
  };

  const pickFile = async (e) => {
    const picked = e.target.files?.[0];
    e.target.value = ''; // the same file can be picked again
    if (!picked) return;
    const { file, error } = await readyForUpload(picked, 'printout');
    if (error) return toast.error(error);
    runScan(file);
  };

  const pickPhoto = async (e) => {
    const picked = e.target.files?.[0] || null;
    if (!picked) return setPhoto(null);
    const { file, error } = await readyForUpload(picked, 'printout');
    if (error) {
      e.target.value = '';
      toast.error(error);
      return setPhoto(null);
    }
    setPhoto(file);
  };

  const fieldHint = (key) => {
    if (!scan?.found.includes(key)) return undefined;
    return scan.unsure.includes(key) ? t('From the scan: check this one carefully') : t('From the scan');
  };

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setNested = (group, key, value) => setForm((f) => ({ ...f, [group]: { ...f[group], [key]: value } }));

  const numberInput = (f, value, onChange, errorKey) => (
    <Input
      key={f.key}
      label={f.unit && !f.label.endsWith(f.unit) ? `${t(f.label)} (${f.unit})` : t(f.label)}
      type="number"
      inputMode="decimal"
      step={f.step || 0.1}
      min={0}
      max={f.max}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={errors[errorKey] ? t(errors[errorKey]) : undefined}
      hint={fieldHint(errorKey)}
    />
  );

  const save = async () => {
    const found = validateMeasurementForm(form);
    if (scan && !checked) found.scanChecked = tr('Confirm you checked the numbers against the printout');
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      const body = formToPayload(form, { includeComment: canComment });
      let saved;
      if (editing) {
        if (!canComment) delete body.coachComment;
        saved = (await updateMeasurement(measurement.id, body)).data.measurement;
      } else {
        if (!canComment || !body.coachComment) delete body.coachComment;
        saved = (await createMeasurement({ memberId, ...body })).data.measurement;
        if (photo) {
          try {
            saved = (await uploadMeasurementPhoto(saved.id, photo)).data.measurement;
          } catch (err) {
            toast.error(err?.response?.data?.message || t('The entry was saved but the photo failed to upload'));
          }
        }
      }
      toast.success(editing ? t('Measurement updated') : t('Measurement recorded'));
      onSaved?.(saved);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to save the measurement'));
    } finally {
      setSaving(false);
    }
  };

  const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 10 };
  const fields = MEASUREMENT_FIELDS.filter((f) => more || MAIN.includes(f.key));

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={editing ? t('Edit measurement') : t('Record InBody measurement')}
      footer={(
        <>
          <Btn variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Btn>
          <Btn onClick={save} disabled={saving}>{saving ? t('Saving…') : t('Save')}</Btn>
        </>
      )}
    >
      <div style={{ display: 'grid', gap: 14 }}>
        {!editing && (
          <div style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: 12, display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <ScanLine size={18} style={{ color: 'var(--t3)' }} />
              <div style={{ flex: 1, minWidth: 180 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--t1)' }}>{t('Scan document')}</div>
                <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Upload the InBody printout and the numbers are filled in for you to check.')}</div>
                <div style={{ fontSize: 11.5, color: 'var(--t3)' }}>{uploadHint('document')}</div>
              </div>
              <Btn variant="outline" size="sm" onClick={() => imageInput.current?.click()} disabled={scanning}>
                <ImageIcon size={14} /> {t('Image')}
              </Btn>
              <Btn variant="outline" size="sm" onClick={() => pdfInput.current?.click()} disabled={scanning}>
                <FileText size={14} /> {t('PDF')}
              </Btn>
              <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pickFile} />
              <input ref={pdfInput} type="file" accept="application/pdf,.pdf" hidden onChange={pickFile} />
            </div>
            {scanning && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--t2)' }}>
                <Spinner size="sm" /> {t('Reading the printout…')}
              </div>
            )}
            {scanError && <Alert type="error">{scanError}</Alert>}
            {scan && (
              <Alert type={scan.unsure.length ? 'warning' : 'info'}>
                <div style={{ display: 'grid', gap: 4 }}>
                  <span>
                    {t('Filled {count} of {total} fields from {file}. Fields it couldn\'t read are left for you to type.', {
                      count: scan.found.length, total: MEASUREMENT_FIELDS.length, file: scan.fileName,
                    })}
                  </span>
                  {scan.unsure.length > 0 && (
                    <span>
                      {t('Check these carefully: {fields}', {
                        fields: MEASUREMENT_FIELDS.filter((f) => scan.unsure.includes(f.key)).map((f) => t(f.label)).join(', '),
                      })}
                    </span>
                  )}
                </div>
              </Alert>
            )}
            {scan && (
              <div style={{ display: 'grid', gap: 4 }}>
                <Checkbox
                  label={t('I checked every number against the printout')}
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                />
                {errors.scanChecked && <span style={{ fontSize: 12, color: 'var(--red)' }}>{t(errors.scanChecked)}</span>}
              </div>
            )}
          </div>
        )}
        <div style={grid}>
          <Input
            label={t('Measurement date')}
            type="date"
            value={form.measuredAt}
            onChange={(e) => set('measuredAt', e.target.value)}
            error={errors.measuredAt ? t(errors.measuredAt) : undefined}
          />
          {fields.map((f) => numberInput(f, form[f.key], (v) => set(f.key, v), f.key))}
        </div>
        <Btn variant="ghost" size="sm" onClick={() => setMore((m) => !m)}>
          {more ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          {more ? t('Fewer fields') : t('More InBody fields')}
        </Btn>
        {more && (
          <>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t3)', marginBottom: 6 }}>{t('Segmental lean mass (kg)')}</div>
              <div style={grid}>
                {SEGMENT_FIELDS.map((f) => numberInput(f, form.segmentalLean[f.key] ?? '', (v) => setNested('segmentalLean', f.key, v), `segmentalLean.${f.key}`))}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t3)', marginBottom: 6 }}>{t('Circumferences (cm)')}</div>
              <div style={grid}>
                {CIRCUMFERENCE_FIELDS.map((f) => numberInput(f, form.circumferences[f.key] ?? '', (v) => setNested('circumferences', f.key, v), `circumferences.${f.key}`))}
              </div>
            </div>
          </>
        )}
        {!editing && (
          <label style={{ display: 'grid', gap: 6, fontSize: 12.5, color: 'var(--t2)' }}>
            <span style={{ fontWeight: 600 }}>{t('Printout photo or PDF (optional)')}</span>
            {photo && scan ? (
              <span>{t('The scanned file {file} is kept with this entry.', { file: photo.name })}</span>
            ) : (
              <>
                <input type="file" accept={PRINTOUT_ACCEPT} onChange={pickPhoto} />
                <span style={{ fontSize: 11.5, color: 'var(--t3)' }}>{uploadHint('document')}</span>
              </>
            )}
          </label>
        )}
        <Textarea label={t('Notes')} value={form.notes} onChange={(e) => set('notes', e.target.value)} maxLength={1000} />
        {canComment && (
          <Textarea label={t('Coach comment')} value={form.coachComment} onChange={(e) => set('coachComment', e.target.value)} maxLength={1000} />
        )}
      </div>
    </Modal>
  );
}

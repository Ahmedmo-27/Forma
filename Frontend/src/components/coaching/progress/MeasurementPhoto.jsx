import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Image as ImageIcon, Upload, Trash2, FileText } from 'lucide-react';
import { Btn, Modal, Spinner } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { fetchMeasurementPhotoBlob, uploadMeasurementPhoto, deleteMeasurementPhoto } from '../../../api/coachingProgress';
import { readyForUpload } from '../../../lib/shrinkImage';
import { uploadHint } from '../../../lib/validation';

/**
 * The printout photo (or the PDF a member scanned in the app) of one entry: view (private, fetched as a blob with the session), upload / replace, remove.
 */
export default function MeasurementPhoto({ measurement, canEdit, onChange }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(null);
  const [isPdf, setIsPdf] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    if (!open || !measurement.hasPhoto) return undefined;
    let alive = true;
    let made = null;
    setLoading(true);
    fetchMeasurementPhotoBlob(measurement.id)
      .then((res) => {
        made = URL.createObjectURL(res.data);
        if (alive) {
          setIsPdf(res.data?.type === 'application/pdf');
          setUrl(made);
        }
        else URL.revokeObjectURL(made);
      })
      .catch(() => { if (alive) toast.error(t('Failed to load the photo')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [open, measurement.id, measurement.hasPhoto, measurement.updatedAt, t]);

  const upload = async (picked) => {
    if (!picked) return;
    const { file, error } = await readyForUpload(picked, 'printout');
    if (error) {
      toast.error(error);
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setBusy(true);
    try {
      const res = await uploadMeasurementPhoto(measurement.id, file);
      toast.success(t('Photo saved'));
      onChange?.(res.data.measurement);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to upload the photo'));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const remove = async () => {
    if (!window.confirm(t('Remove the printout photo?'))) return;
    setBusy(true);
    try {
      const res = await deleteMeasurementPhoto(measurement.id);
      toast.success(t('Photo removed'));
      setOpen(false);
      onChange?.(res.data.measurement);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Something went wrong'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.pdf" style={{ display: 'none' }} onChange={(e) => upload(e.target.files?.[0])} />
      {measurement.hasPhoto ? (
        <Btn size="sm" variant="outline" onClick={() => setOpen(true)}><ImageIcon size={13} /> {t('Printout')}</Btn>
      ) : canEdit ? (
        <Btn size="sm" variant="ghost" onClick={() => fileRef.current?.click()} disabled={busy} title={uploadHint('document')}><Upload size={13} /> {t('Add printout')}</Btn>
      ) : null}
      {open && (
        <Modal
          open
          size="lg"
          onClose={() => setOpen(false)}
          title={t('InBody printout')}
          footer={canEdit ? (
            <>
              <Btn variant="danger" onClick={remove} disabled={busy}><Trash2 size={13} /> {t('Remove')}</Btn>
              <Btn variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}><Upload size={13} /> {t('Replace')}</Btn>
            </>
          ) : null}
        >
          <div style={{ display: 'flex', justifyContent: 'center', minHeight: 160, alignItems: 'center' }}>
            {loading && <Spinner />}
            {/* The CSP has no frame-src for blob:, so a PDF opens in its own tab. */}
            {url && isPdf && <Btn onClick={() => window.open(url, '_blank', 'noopener')}><FileText size={14} /> {t('Open PDF')}</Btn>}
            {url && !isPdf && <img src={url} alt={t('InBody printout')} style={{ maxWidth: '100%', maxHeight: '70svh', borderRadius: 8 }} />}
          </div>
        </Modal>
      )}
    </>
  );
}

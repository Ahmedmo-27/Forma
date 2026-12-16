import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Download } from 'lucide-react';
import { Alert, Btn, Spinner } from './ui';
import { getClassQr } from '../api/endpoints';
import { usePrintBrand } from '../hooks/usePrintBrand';
import { classQrUrl } from '../lib/classQr';
import { buildClassPoster, classQrCanvas } from '../lib/classPoster';
import { INK } from '../lib/printBrand';
import { downloadBlob } from '../lib/download';
import { useI18n } from '../i18n/useI18n';

/** A class's one permanent QR, the same for every date it runs, with its printable poster in color or black and white. */
export default function ClassQrPanel({ sessionId, className }) {
  const { t, dir } = useI18n();
  const brand = usePrintBrand();
  const [qr, setQr] = useState(null);
  const [error, setError] = useState('');
  const [making, setMaking] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await getClassQr(sessionId);
        const url = classQrUrl(res.data.token);
        const image = (await classQrCanvas(url, 720)).toDataURL();
        if (alive) { setQr({ url, image }); setError(''); }
      } catch (err) {
        if (alive) setError(err.response?.data?.message || t('Could not make the class QR'));
      }
    })();
    return () => { alive = false; };
  }, [sessionId, t]);

  const downloadPoster = async (version) => {
    setMaking(version);
    try {
      const pdf = await buildClassPoster({
        url: qr.url,
        brand,
        color: version === 'color',
        className,
        headline: t('Scan to check in'),
        hint: t('Point your phone camera or the app at the code'),
        dir,
      });
      downloadBlob(pdf, `${className.replace(/[/\\?%*:|"<>\s]+/g, '-')}-QR-${version}.pdf`);
    } catch {
      toast.error(t('Could not make the poster'));
    } finally {
      setMaking('');
    }
  };

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, padding: '22px 20px', textAlign: 'center',
      borderRadius: 14, border: '1px solid var(--border)', borderTop: `6px solid ${brand.color}`, background: '#ffffff', color: INK,
    }}
    >
      <div style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.25 }} dir="auto">{className}</div>
      {error ? <Alert type="error">{error}</Alert> : (
        <div style={{ width: 280, maxWidth: '100%', aspectRatio: '1', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {qr
            ? <img src={qr.image} alt={t('Class check-in QR')} style={{ width: '100%', height: '100%', display: 'block' }} />
            : <Spinner />}
        </div>
      )}
      <div style={{ maxWidth: 380 }}>
        <div style={{ fontSize: 16, fontWeight: 800 }}>{t('Scan to check in')}</div>
        <div style={{ fontSize: 12, lineHeight: 1.5, color: '#4B5563', marginTop: 4 }}>
          {t('Members scan this with the app or their phone camera. Each scan uses one session from a package that includes this class.')}
          {' '}
          {t('This code stays the same for every date. It works from 30 minutes before each class until 30 minutes after it.')}
        </div>
      </div>
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>{t('Download QR poster (PDF)')}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          {[['color', t('Color')], ['black-and-white', t('Black and white')]].map(([version, label]) => (
            <Btn key={version} variant="outline" size="sm" onClick={() => downloadPoster(version)} disabled={!qr || Boolean(making)}>
              {making === version ? <Spinner size="sm" /> : <Download size={14} />} {label}
            </Btn>
          ))}
        </div>
      </div>
    </div>
  );
}

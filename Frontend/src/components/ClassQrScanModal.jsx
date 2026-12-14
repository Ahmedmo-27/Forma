import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Modal, Alert, Btn } from './ui';
import { useI18n } from '../i18n/useI18n';

/**
 * Bare camera scanner for members: reads one QR and hands back the raw text.
 * (The staff CheckInScanner parses member IDs and drops anything else.)
 */
export default function ClassQrScanModal({ open, onClose, onScan }) {
  const { t } = useI18n();
  const [error, setError] = useState('');
  const regionId = useRef(`class-qr-${Math.random().toString(36).slice(2, 9)}`).current;
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!open) return undefined;
    setError('');
    let scanner = null;
    let done = false;
    const timer = setTimeout(async () => {
      try {
        scanner = new Html5Qrcode(regionId);
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: 230 },
          (text) => {
            if (done) return;
            done = true;
            scanner.stop().catch(() => {}).finally(() => onScanRef.current?.(text));
          },
          () => {},
        );
      } catch {
        setError(t('Could not open the camera. Allow camera access and try again.'));
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      if (scanner?.isScanning) scanner.stop().catch(() => {});
    };
  }, [open, regionId, t]);

  if (!open) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Scan class QR')}
      size="sm"
      footer={<Btn variant="ghost" size="sm" onClick={onClose}>{t('Close')}</Btn>}
    >
      <p style={{ fontSize: 13, color: 'var(--t3)', marginTop: 0 }}>
        {t('Point your camera at the QR code shown for your class.')}
      </p>
      {error && <Alert type="error">{error}</Alert>}
      <div id={regionId} style={{ width: '100%', minHeight: 260, borderRadius: 12, overflow: 'hidden', background: '#0f172a' }} />
    </Modal>
  );
}

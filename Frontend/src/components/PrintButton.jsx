import { useState } from 'react';
import { Printer } from 'lucide-react';
import { Btn } from './ui';
import { useI18n } from '../i18n/useI18n';

/**
 * Print button with the color / black-and-white choice beside it. The choice is
 * remembered on this device per kind of document (`doc`), so it is made once.
 * Calls onPrint(inColor).
 */
export default function PrintButton({ doc, onPrint, label, defaultVersion = 'color', disabled, variant = 'ghost', size = 'sm' }) {
  const { t } = useI18n();
  const key = `ff_print_version_${doc}`;
  const [version, setVersion] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved === 'color' || saved === 'bw' ? saved : defaultVersion;
    } catch {
      return defaultVersion;
    }
  });

  const choose = (next) => {
    setVersion(next);
    try { localStorage.setItem(key, next); } catch { /* private mode */ }
  };

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <select
        aria-label={t('Print version')}
        value={version}
        disabled={disabled}
        onChange={(e) => choose(e.target.value)}
        style={{
          height: 32, padding: '0 8px', borderRadius: 8, border: '1px solid var(--border)',
          background: 'var(--card)', color: 'var(--t1)', fontSize: 12, fontFamily: 'inherit', cursor: 'pointer',
        }}
      >
        <option value="color">{t('Color')}</option>
        <option value="bw">{t('Black and white')}</option>
      </select>
      <Btn variant={variant} size={size} disabled={disabled} onClick={() => onPrint(version === 'color')}>
        <Printer size={14} /> {label || t('Print')}
      </Btn>
    </span>
  );
}

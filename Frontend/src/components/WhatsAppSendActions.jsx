import { useEffect, useRef, useState } from 'react';
import { Btn } from './ui';
import { useI18n } from '../i18n/useI18n';

/**
 * Primary send button. For Sales Managers, adds a dropdown to choose
 * "Send as yourself" vs "Send as sales rep…".
 */
export default function WhatsAppSendActions({
  canSendAsSalesRep = false,
  disabled = false,
  sending = false,
  label,
  sendingLabel,
  onSendAsSelf,
  onSendAsSalesRep,
}) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (e) => {
      if (!wrapRef.current?.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  useEffect(() => {
    if (sending || disabled) setMenuOpen(false);
  }, [sending, disabled]);

  if (!canSendAsSalesRep) {
    return (
      <Btn variant="success" size="sm" onClick={onSendAsSelf} disabled={disabled}>
        {sending ? sendingLabel : label}
      </Btn>
    );
  }

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-flex' }}>
      <div style={{ display: 'inline-flex', borderRadius: 8, overflow: 'hidden' }}>
        <Btn
          variant="success"
          size="sm"
          onClick={onSendAsSelf}
          disabled={disabled}
          style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
        >
          {sending ? sendingLabel : label}
        </Btn>
        <Btn
          variant="success"
          size="sm"
          onClick={() => setMenuOpen((v) => !v)}
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          style={{
            borderTopLeftRadius: 0,
            borderBottomLeftRadius: 0,
            borderLeft: '1px solid color-mix(in srgb, #fff 35%, transparent)',
            paddingLeft: 10,
            paddingRight: 10,
            minWidth: 36,
          }}
        >
          ▾
        </Btn>
      </div>
      {menuOpen && (
        <div
          role="menu"
          style={{
            position: 'absolute',
            right: 0,
            bottom: 'calc(100% + 6px)',
            minWidth: 200,
            maxWidth: 'calc(100vw - 24px)',
            background: 'var(--card)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            boxShadow: '0 8px 24px color-mix(in srgb, #000 12%, transparent)',
            zIndex: 30,
            overflow: 'hidden',
          }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onSendAsSelf?.();
            }}
            style={menuItemStyle}
          >
            {t('Send as yourself')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onSendAsSalesRep?.();
            }}
            style={menuItemStyle}
          >
            {t('Send as sales rep…')}
          </button>
        </div>
      )}
    </div>
  );
}

const menuItemStyle = {
  display: 'block',
  width: '100%',
  textAlign: 'left',
  padding: '10px 12px',
  border: 'none',
  background: 'transparent',
  color: 'var(--t1)',
  fontSize: 13,
  fontWeight: 600,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

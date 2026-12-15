import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import BotPanel from './BotPanel';
import { useI18n } from '../../i18n/useI18n';

export default function BotButton() {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();

  return (
    <>
      <button
        type="button"
        className="bot-btn"
        data-walkthrough="bot-btn"
        aria-label={t('Ask Forma')}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('Ask Forma')}
        onClick={() => setOpen(true)}
        style={{
          background: 'rgba(255,255,255,0.14)',
          border: '1px solid rgba(255,255,255,0.45)',
          borderRadius: 20,
          borderEndStartRadius: 4, // chat-bubble corner, so it doesn't read as the gym's logo
          position: 'relative',
          height: 40,
          padding: 0,
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#fff',
          fontSize: 13,
          fontWeight: 700,
          fontFamily: 'inherit',
          whiteSpace: 'nowrap',
          flexShrink: 0,
        }}
      >
        <img src="/forma-favicon.png" alt="" width={26} height={26} style={{ borderRadius: 8 }} />
        {/* Without the label, the logo alone can look like the gym's own. */}
        <span className="bot-btn-badge" aria-hidden="true" style={{ position: 'absolute', bottom: -4, insetInlineEnd: -4, width: 18, height: 18, borderRadius: '50%', background: '#fff', color: 'var(--navy)', alignItems: 'center', justifyContent: 'center' }}>
          <MessageCircle size={12} strokeWidth={2.6} />
        </span>
        <span className="bot-btn-label">{t('Ask Forma')}</span>
      </button>
      {open && <BotPanel onClose={() => setOpen(false)} />}
    </>
  );
}

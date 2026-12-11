/**
 * How a push notification looks on a member's Android phone: the lock screen
 * and the notification card the system draws (app icon, "Forma · now", title,
 * message). The card mirrors the real one in the member app: the Forma "F"
 * status icon (android/.../ic_stat_forma.xml) and the app name "Forma".
 */

const PHONE = {
  ink: '#192A46',
  cream: '#FCF2E1',
  card: 'rgba(255, 255, 255, 0.9)',
  cardText: '#1F2330',
  cardMuted: '#5C6270',
};

/** The Forma "F" mark, same paths as the app's notification icon. */
export function FormaMark({ size = 18, color = PHONE.cream }) {
  return (
    <svg width={size} height={size} viewBox="0 0 440 440" aria-hidden focusable="false">
      <g transform="translate(-302 -291.5)" fill={color}>
        <path d="M349,613 L349,377 A70,70 0 0,1 419,307 L695,307 L695,401 L467,401 L467,452 L624,452 L624,530 L467,530 L467,553 Z" />
        <path d="M467,565 L467,629 L349,714 L349,644 Z" />
      </g>
    </svg>
  );
}

function StatusBar({ time }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 22px 0', color: '#fff', fontSize: 12, fontWeight: 600 }}>
      <span>{time}</span>
      <span style={{ display: 'flex', gap: 5, alignItems: 'center' }} aria-hidden>
        <svg width="14" height="10" viewBox="0 0 14 10"><path d="M1 9h2V7H1zm3.5 0h2V5h-2zM8 9h2V3H8zm3.5 0h2V1h-2z" fill="#fff" /></svg>
        <svg width="13" height="10" viewBox="0 0 13 10"><path d="M6.5 9.5 0 3a9.2 9.2 0 0 1 13 0z" fill="#fff" /></svg>
        <svg width="20" height="10" viewBox="0 0 20 10"><rect x=".5" y=".5" width="16" height="9" rx="2" fill="none" stroke="#fff" /><rect x="2" y="2" width="11" height="6" rx="1" fill="#fff" /><rect x="17.5" y="3" width="1.5" height="4" rx=".5" fill="#fff" /></svg>
      </span>
    </div>
  );
}

/** The system notification card on its own (also used in the history list). */
export function NotificationCard({ title, body, appName = 'Forma', nowLabel = 'now', rtl = false, placeholderTitle, placeholderBody, compact = false }) {
  const shownTitle = title || placeholderTitle;
  const shownBody = body || placeholderBody;
  return (
    <div
      dir={rtl ? 'rtl' : 'ltr'}
      style={{
        background: PHONE.card,
        borderRadius: compact ? 16 : 22,
        padding: compact ? '10px 12px' : '12px 14px',
        display: 'flex',
        gap: 12,
        alignItems: 'flex-start',
        boxShadow: '0 6px 20px rgba(0, 0, 0, 0.18)',
        backdropFilter: 'blur(8px)',
        textAlign: rtl ? 'right' : 'left',
      }}
    >
      <div style={{ width: 34, height: 34, borderRadius: '50%', background: PHONE.ink, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
        <FormaMark size={20} />
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div dir="ltr" style={{ fontSize: 11, color: PHONE.cardMuted, marginBottom: 2, textAlign: rtl ? 'right' : 'left' }}>
          {appName} · {nowLabel}
        </div>
        <div style={{ fontSize: 14, fontWeight: 600, color: title ? PHONE.cardText : PHONE.cardMuted, lineHeight: 1.3, overflowWrap: 'anywhere' }}>
          {shownTitle}
        </div>
        <div
          style={{
            fontSize: 13,
            color: body ? PHONE.cardText : PHONE.cardMuted,
            lineHeight: 1.4,
            marginTop: 2,
            overflowWrap: 'anywhere',
            display: '-webkit-box',
            WebkitLineClamp: compact ? 2 : 6,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {shownBody}
        </div>
      </div>
    </div>
  );
}

/**
 * Lock-screen phone with the notification on it.
 * `labels` are already translated: { now, placeholderTitle, placeholderBody, date, caption }.
 */
export default function PhonePreview({ title, body, rtl, appName = 'Forma', labels, time = '9:41' }) {
  return (
    <figure style={{ margin: 0 }} aria-label={labels.caption}>
      <div
        style={{
          width: 300,
          maxWidth: '100%',
          margin: '0 auto',
          aspectRatio: '9 / 19',
          borderRadius: 44,
          padding: 10,
          background: '#0B0D12',
          boxShadow: '0 20px 40px rgba(15, 23, 42, 0.25), inset 0 0 0 2px #2A2E38',
        }}
      >
        <div
          style={{
            position: 'relative',
            height: '100%',
            borderRadius: 36,
            overflow: 'hidden',
            background: `radial-gradient(120% 70% at 20% 0%, #3B5B8C 0%, ${PHONE.ink} 55%, #0E1626 100%)`,
          }}
        >
          <div style={{ position: 'absolute', top: 10, insetInline: 0, marginInline: 'auto', width: 70, height: 20, borderRadius: 12, background: '#0B0D12' }} />
          <StatusBar time={time} />
          <div style={{ textAlign: 'center', color: '#fff', marginTop: 34 }}>
            <div style={{ fontSize: 13, opacity: 0.85 }}>{labels.date}</div>
            <div style={{ fontSize: 64, fontWeight: 300, lineHeight: 1.05, letterSpacing: -1 }}>{time}</div>
          </div>
          <div style={{ padding: '26px 12px 0' }}>
            <NotificationCard
              title={title}
              body={body}
              rtl={rtl}
              appName={appName}
              nowLabel={labels.now}
              placeholderTitle={labels.placeholderTitle}
              placeholderBody={labels.placeholderBody}
            />
          </div>
          <div style={{ position: 'absolute', bottom: 10, insetInline: 0, marginInline: 'auto', width: 110, height: 4, borderRadius: 4, background: 'rgba(255,255,255,0.7)' }} />
        </div>
      </div>
      <figcaption style={{ fontSize: 12, color: 'var(--t3)', textAlign: 'center', marginTop: 10 }}>{labels.caption}</figcaption>
    </figure>
  );
}

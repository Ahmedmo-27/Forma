import { CalendarDays, DoorOpen, Dumbbell, Flame, PersonStanding, Swords, Target, Zap } from 'lucide-react';
import { Modal, Spinner, CAIRO_ZONE } from './ui';
import { useI18n } from '../i18n/useI18n';
import { useFormat } from '../i18n/useFormat';

const ACTIVITY_ICONS = {
  gym: DoorOpen,
  sessions: CalendarDays,
  crossfit: Flame,
  box: Target,
  mma: Swords,
  kickboxing: Zap,
  calisthenics: PersonStanding,
  pt: Dumbbell,
  session: CalendarDays,
};

function Choice({ icon: Icon, title, lines, onClick, disabled }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        flex: '1 1 200px',
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 6,
        padding: '16px 16px',
        textAlign: 'start',
        background: 'var(--card)',
        border: '1px solid var(--border)',
        borderRadius: 12,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.6 : 1,
        fontFamily: 'inherit',
        transition: 'border-color 0.12s, box-shadow 0.12s',
      }}
      onMouseEnter={(e) => {
        if (disabled) return;
        e.currentTarget.style.borderColor = 'var(--navy)';
        e.currentTarget.style.boxShadow = '0 0 0 3px color-mix(in srgb, var(--navy) 12%, transparent)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = 'var(--border)';
        e.currentTarget.style.boxShadow = 'none';
      }}
    >
      <span style={{
        width: 36, height: 36, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'color-mix(in srgb, var(--navy) 10%, transparent)', color: 'var(--navy)',
      }}>
        <Icon size={18} aria-hidden />
      </span>
      <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--t1)' }}>{title}</span>
      {lines.filter(Boolean).map((line) => (
        <span key={line} style={{ fontSize: 12, color: 'var(--t3)' }}>{line}</span>
      ))}
    </button>
  );
}

function activityTitle(t, activityType) {
  if (activityType === 'gym') return t('Regular gym');
  if (activityType === 'pt') return t('PT session');
  if (activityType === 'session') return t('Session');
  return t(activityType);
}

function promptMessage(t, prompt) {
  const packages = prompt?.packages || prompt?.member?.packages || [];
  const hasPt = Array.isArray(prompt?.options)
    ? prompt.options.includes('pt')
    : Number(prompt?.member?.ptSessionsLeft) > 0;
  const hasSession = Array.isArray(prompt?.options)
    ? prompt.options.includes('session')
    : Boolean((prompt?.sessionPackages || prompt?.member?.sessionPackages || []).length);
  if (hasSession && !packages.length && !hasPt) {
    return t('Which session is this member attending?');
  }
  if (hasSession && (packages.length > 0 || hasPt)) {
    return t('This member can check in for open gym and/or a session. Ask them what they are attending today, then pick one.');
  }
  if (packages.length > 1 && hasPt) {
    return t('This member has multiple active packages and PT sessions. Ask them what they are attending today, then pick one.');
  }
  if (packages.length > 1) {
    return t('This member has more than one active package. Ask them what they are attending today, then pick one.');
  }
  if (packages.length >= 1 && hasPt) {
    return t('This member has both a membership package and PT sessions. Ask them what they are attending today, then pick one.');
  }
  return t('This member has more than one active package. Ask them what they are attending today, then pick one.');
}

/**
 * Shown when a member has more than one active check-in choice
 * (multiple package categories and/or PT). `onChoose` receives the option key.
 */
export default function CheckInTypeModal({ prompt, busy = false, onChoose, onClose }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const member = prompt?.member || {};
  const packages = prompt?.packages || member.packages || [];
  const sessionPackages = prompt?.sessionPackages || member.sessionPackages || [];
  const options = Array.isArray(prompt?.options) && prompt.options.length
    ? prompt.options
    : [
      ...packages.map((pkg) => pkg.activityType),
      ...(sessionPackages.length ? ['session'] : []),
      ...(member.ptSessionsLeft > 0 ? ['pt'] : []),
    ];
  const packageByType = Object.fromEntries(
    packages.map((pkg) => [pkg.activityType, pkg]),
  );
  const sessionsLeft = member.ptSessionsLeft ?? 0;

  // One card per session the member's packages open, with what is left for it.
  // Latest package first (the server charges that one); a later package only replaces a used-up line.
  const bySession = new Map();
  for (const pkg of [...sessionPackages].reverse()) {
    for (const choice of pkg.sessionChoices || []) {
      const prev = bySession.get(choice.sessionId);
      if (prev && !(prev.left === 0 && choice.left !== 0)) continue;
      bySession.set(choice.sessionId, { ...choice, packageName: pkg.packageName });
    }
  }
  const sessionChoices = [...bySession.values()];

  const sessionCard = (choice) => ({
    key: `session:${choice.sessionId}`,
    icon: ACTIVITY_ICONS.session,
    title: choice.name,
    disabled: choice.left === 0,
    lines: [
      choice.packageName || null,
      choice.left == null
        ? t('Unlimited sessions')
        : (choice.credits != null
          ? t('{left} out of {total} sessions', { left: choice.left, total: choice.credits })
          : t('{count} session credits left', { count: choice.left })),
      choice.sharedWithCategory ? t('Shared with its category') : null,
    ],
  });

  const choices = options.flatMap((key) => {
    if (key === 'session' && sessionChoices.length) return sessionChoices.map(sessionCard);
    if (key === 'pt') {
      return {
        key: 'pt',
        icon: ACTIVITY_ICONS.pt,
        title: activityTitle(t, 'pt'),
        lines: [
          member.ptSessionsLeft === 1
            ? t('1 session left')
            : t('{count} sessions left', { count: sessionsLeft }),
          member.coachName ? t('Coach: {name}', { name: member.coachName }) : null,
          t('Uses 1 PT session'),
        ],
      };
    }
    if (key === 'session') {
      const first = sessionPackages[0];
      const creditsLeft = first?.sessionCreditsLeft;
      return {
        key: 'session',
        icon: ACTIVITY_ICONS.session,
        title: activityTitle(t, 'session'),
        lines: [
          first?.packageName || null,
          first?.unlimitedSessions
            ? t('Unlimited sessions')
            : (creditsLeft != null ? t('{count} session credits left', { count: creditsLeft }) : null),
          t('Uses 1 session credit'),
        ],
      };
    }
    const pkg = packageByType[key];
    const endsAt = pkg?.endsAt || (key === 'gym' ? member.gymEndsAt : null);
    const packageName = pkg?.packageName || (key === 'gym' ? member.gymPackage : null);
    const sessionBased = pkg?.accessType === 'sessions';
    const pkgSessionsLeft = sessionBased
      ? Math.max(0, Number(pkg.sessionsLeft ?? ((pkg.sessionLimit || 0) - (pkg.sessionsUsed || 0))))
      : null;
    const sessionLimit = sessionBased ? Math.max(0, Number(pkg.sessionLimit) || 0) : null;
    return {
      key,
      icon: ACTIVITY_ICONS[key] || DoorOpen,
      title: activityTitle(t, key),
      lines: [
        packageName || null,
        sessionBased && sessionLimit != null
          ? t('{left} out of {total} sessions', { left: pkgSessionsLeft, total: sessionLimit })
          : null,
        endsAt
          ? t('Active until {date}', {
            date: fmtDate(endsAt, {
              timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric',
            }),
          })
          : null,
      ],
    };
  });

  return (
    <Modal
      open={Boolean(prompt)}
      onClose={busy ? undefined : onClose}
      title={member.name ? t('Check in {name}', { name: member.name }) : t('Check in')}
      maxWidth={520}
      footer={(
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          style={{
            background: 'none', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 14px',
            fontSize: 13, fontWeight: 600, color: 'var(--t2)', cursor: busy ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
          }}
        >
          {t('Cancel')}
        </button>
      )}
    >
      <p style={{ fontSize: 13, color: 'var(--t2)', margin: '0 0 14px', lineHeight: 1.5 }}>
        {promptMessage(t, prompt)}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, maxHeight: '60vh', overflowY: 'auto' }}>
        {choices.map((choice) => (
          <Choice
            key={choice.key}
            icon={choice.icon}
            title={choice.title}
            lines={choice.lines}
            disabled={busy || choice.disabled}
            onClick={() => onChoose(choice.key)}
          />
        ))}
      </div>
      {busy && (
        <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 14 }}><Spinner size="sm" /></div>
      )}
    </Modal>
  );
}

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Play, SendHorizontal, X } from 'lucide-react';
import * as endpoints from '../../api/endpoints';
import { getAdherenceSummary, getMemberAdherence } from '../../api/coachingOversight';
import { getCoachingClients } from '../../api/coachingProgress';
import { useAuth } from '../../context/AuthContext';
import { useLocationScope } from '../../context/LocationContext';
import { useTenant } from '../../context/TenantContext';
import { useWalkthrough } from '../../tutorials/walkthrough-context';
import { formatDateTime } from '../../i18n/format';
import { useI18n } from '../../i18n/useI18n';
import { createFormat, PARTS } from '../../bot/answers';
import { aiReply, aiRequest, answerWith, ask, denied, fetchAnswer, needsAi, rejected, renderAnswer, suggestionsFor } from '../../bot/catalog';
import { tr, translate } from '../../i18n/translate';
import { Btn, toLocalDateString } from '../ui';

const api = { ...endpoints, getCoachingClients, getAdherenceSummary, getMemberAdherence };
const TYPING_MS = 500;
const pill = { borderRadius: 999, whiteSpace: 'normal', textAlign: 'start' };

// Every page mounts its own header, so the chat is kept here to survive "Open page".
// In memory only, and per account: the front desk shares computers.
let saved = { owner: null, messages: [] };
const listeners = new Set();
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const save = (owner, messages) => {
  saved = { owner, messages };
  listeners.forEach((listener) => listener());
};
const NO_MESSAGES = [];

/** Who is signed in and which branch requests are sent for, read where the API client reads them. */
function requestScope() {
  try {
    const user = JSON.parse(localStorage.getItem('ff_user'));
    return [user?.tenantSlug, user?._id || user?.id || user?.username, localStorage.getItem('ff_location_id') || 'all'].join('|');
  } catch {
    return '';
  }
}

/** Asks the AI model when the bot could not place the message. Any failure leaves the bot's own reply. */
async function placed(reply, message, ctx, messages) {
  if (!needsAi(reply)) return reply;
  const question = reply.question || message;
  try {
    const final = aiReply((await api.askBot(aiRequest(question, ctx, messages, reply.skip))).data, reply, ctx, messages);
    return final.type === 'chat' ? { ...final, question } : final;
  } catch {
    return aiReply({}, reply, ctx, messages);
  }
}

async function finish(reply, ctx, scope) {
  if (reply.type !== 'data') return reply;
  const { id, query } = reply;
  if (reply.data && reply.from === scope.key) return { ...reply, scope };
  const failed = { type: 'failed', id, asked: { ...query, period: query.implied ? null : query.period } };
  try {
    const data = await fetchAnswer(reply, api, ctx);
    // Switched meanwhile: these numbers may belong to another branch or person.
    return requestScope() === scope.request ? { ...reply, data, from: scope.key, scope } : { ...failed, moved: true };
  } catch (error) {
    return error?.response?.status === 403 ? denied(id, ctx) : failed;
  }
}

/** Adds the message, then the reply once it is ready. Runs outside the panel, so closing it loses nothing. */
async function say(owner, message, reply, ctx, scope) {
  const typing = { type: 'typing' };
  const before = saved.owner === owner ? saved.messages : [];
  save(owner, [...before, message, typing]);
  const [done] = await Promise.all([placed(reply, message.text, ctx, before).then((final) => finish(final, ctx, scope)), new Promise((resolve) => { setTimeout(resolve, TYPING_MS); })]);
  if (saved.owner === owner) save(owner, saved.messages.map((item) => (item === typing ? done : item)));
}

function Bubble({ mine = false, children, dir = 'auto' }) {
  return (
    <div
      dir={dir}
      style={{
        maxWidth: '85%',
        boxSizing: 'border-box',
        padding: '9px 13px',
        borderRadius: 16,
        [mine ? 'borderEndEndRadius' : 'borderEndStartRadius']: 4,
        alignSelf: mine ? 'flex-end' : 'flex-start',
        flexShrink: 0,
        background: mine ? 'var(--navy)' : 'var(--card)',
        color: mine ? '#fff' : 'var(--t1)',
        border: mine ? 'none' : '1px solid var(--border)',
        fontSize: 14,
        lineHeight: 1.5,
        overflowWrap: 'anywhere',
      }}
    >
      {children}
    </div>
  );
}

export default function BotPanel({ onClose }) {
  const { t, lang, dir } = useI18n();
  const tx = (value) => (value ? t(value) : value);
  const navigate = useNavigate();
  const { user } = useAuth();
  const { hasFeature, hasSessions, currency } = useTenant();
  const { locations, selectedLocation, canAccessAllLocations } = useLocationScope();
  const { startTutorial } = useWalkthrough();
  const owner = `${user?.tenantSlug}:${user?.role}:${user?._id || user?.id || user?.username}`;
  const chat = useSyncExternalStore(subscribe, () => saved);
  const messages = chat.owner === owner ? chat.messages : NO_MESSAGES;
  const [text, setText] = useState('');
  const logRef = useRef(null);
  const inputRef = useRef(null);

  const today = toLocalDateString();
  const ctx = useMemo(() => ({ user, hasFeature, hasSessions, today, branchId: selectedLocation?._id }), [user, hasFeature, hasSessions, today, selectedLocation]);
  let branch = null;
  // Staff locked to one branch must see its name too, or its numbers read as the whole gym's.
  if (locations.length > 1 || (locations.length === 1 && !canAccessAllLocations)) branch = selectedLocation?.name || (canAccessAllLocations ? tr('all branches') : tr('your branches'));
  const request = requestScope();
  // Kept with each answer, so older ones still name the branch they were given for.
  const scope = { request, key: `${request}|${today}`, branch, oneBranch: Boolean(branch && selectedLocation), currency, today };
  const name = user?.name?.trim().split(/\s+/)[0] || t('there');
  const last = messages.at(-1);
  const typing = last?.type === 'typing';
  const rendered = useMemo(() => messages.map((message) => {
    if (message.type !== 'data') return null;
    const { branch: place, ...rest } = message.scope;
    return renderAnswer(message, ctx, createFormat({ ...rest, lang, branch: place && translate(lang, place) }));
  }), [messages, ctx, lang]);
  const answered = new Set(messages.flatMap((message) => (message.type === 'answer' || message.type === 'data' ? message.entries.map((entry) => entry.id) : [])));
  const suggestions = suggestionsFor(ctx).filter((item) => !answered.has(item.entry.id)).slice(0, messages.length ? 3 : 5);

  const focusInput = () => {
    // On a phone the keyboard would cover the chat.
    if (window.matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
  };

  useEffect(() => {
    focusInput();
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages]);

  const respond = (message, reply) => {
    say(owner, { mine: true, text: message }, reply, ctx, scope);
    focusInput();
  };

  const send = (message) => {
    let reply = ask(message, ctx, messages);
    // "Yes" to a single "Do you mean…?" is the answer; to a list it is not enough to go on.
    if (reply.type === 'yes' && last?.type === 'choices') reply = last.entries.length === 1 ? answerWith(last.entries[0].id, ctx, messages, last.asked) : last;
    if (reply.type === 'no' && last?.type === 'choices') reply = rejected(last);
    respond(message, reply);
  };

  const submit = (event) => {
    event.preventDefault();
    const message = text.trim();
    if (!message || typing) return;
    send(message);
    setText('');
  };

  const openPage = (route) => {
    onClose();
    navigate(route);
  };

  const showMe = (id) => {
    onClose();
    startTutorial(id);
  };

  const replyText = ({ type, title, entries, moved, text: aiText, at }) => {
    switch (type) {
      case 'chat': return (
        <>
          <span style={{ whiteSpace: 'pre-line' }}>{aiText}</span>
          <p dir="auto" style={{ fontSize: 12.5, color: 'var(--t3)', margin: '6px 0 0' }}>{t('AI answer. It can be wrong.')}</p>
        </>
      );
      case 'hello': return t('Hi {name}! How can I help you today?', { name });
      case 'thanks': return t('You’re welcome, {name}! Anything else I can help with?', { name });
      case 'bye': return t('Bye, {name}! I’m here whenever you need me.', { name });
      case 'now': return t('It is {time}.', { time: formatDateTime(lang, at, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) });
      case 'help': return t('I can answer questions about the gym, such as “how many people joined last week?”. I can look up a member by name, member ID or phone number. I can take you to a page or show you how to do something step by step. You can also ask me for offer ideas, messages to members, or training and nutrition basics. You only see what your account allows.');
      case 'yes': return t('Great! What do you want to do?');
      case 'no': return t('No problem. Tell me in other words what you want to do.');
      case 'denied': return t('{title} is not available for your account or this gym’s plan. Ask your manager if you need it.', { title: tx(title) });
      case 'failed': return moved
        ? t('The branch changed before I finished counting. Ask me again to get the numbers for the branch you are on now.')
        : t('I couldn’t reach Forma just now, so I have no numbers to show. Please try again.');
      case 'untracked': return t('Forma does not record costs such as rent and salaries, so I cannot take them off. I can add or remove these: {list}.', { list: Object.values(PARTS).map((part) => tx(part.label)).join(t(', ')) });
      case 'unread': return t('I can’t read that date yet. Try “yesterday”, “last week”, “last 10 days”, “in November”, “on 5 November” or “since Monday”.');
      case 'dates': return t('I can only count dates up to today, and one year at a time at most. Try other dates.');
      case 'none': return t('I can’t answer that one right now. Try it in other words, or pick a question below.');
      case 'choices': return entries.length === 1
        ? t('Do you mean “{title}”?', { title: tx(entries[0].title) })
        : t('I’m not sure which one. Do you mean one of these?');
      default:
        if (entries[0].route && entries[0].guide) return t('Sure! I can take you there, or show you step by step.');
        return entries[0].route ? t('Sure! I can take you there.') : t('Sure! I can show you step by step.');
    }
  };

  const openButton = (route) => (
    <Btn size="sm" onClick={() => openPage(route)}>
      <ArrowRight size={13} className="rtl:rotate-180" aria-hidden="true" /> {t('Open page')}
    </Btn>
  );

  const dataReply = ({ entries: [entry] }, reply) => (reply.denied ? replyText({ type: 'denied', title: entry.title }) : (
    <>
      {reply.text}
      {reply.rows.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
          {reply.rows.map(({ label, value, detail }, index) => (
            <li key={index} style={{ borderTop: '1px solid var(--border)', padding: '6px 0', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 }}>
              <span dir="auto" style={{ color: detail ? undefined : 'var(--t2)' }}>{label}</span>
              {value && <strong>{value}</strong>}
              {detail && <span dir="auto" style={{ flexBasis: '100%', fontSize: 13, color: 'var(--t3)' }}>{detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {reply.notes.map((note) => <p key={note} style={{ fontSize: 12.5, color: 'var(--t3)', margin: '6px 0 0' }}>{note}</p>)}
      {(reply.route || entry.route) && <div style={{ marginTop: 8 }}>{openButton(reply.route || entry.route)}</div>}
    </>
  ));

  const card = (entry) => (
    <div key={entry.id} style={{ borderTop: '1px solid var(--border)', marginTop: 10, paddingTop: 10 }}>
      <p style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>{tx(entry.title)}</p>
      {entry.subtitle && <p style={{ fontSize: 12, color: 'var(--t3)', margin: '2px 0 0' }}>{tx(entry.subtitle)}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        {entry.route && openButton(entry.route)}
        {entry.guide && (
          <Btn size="sm" variant="outline" onClick={() => showMe(entry.id)}>
            <Play size={12} aria-hidden="true" /> {t('Show me')}
          </Btn>
        )}
      </div>
    </div>
  );

  let quickReplies = suggestions.map(({ entry, question }) => ({ key: entry.id, label: tx(question) }));
  if (last?.type === 'choices') {
    quickReplies = [
      ...last.entries.map((entry) => ({
        key: entry.id,
        label: last.entries.length === 1 ? t('Yes') : tx(entry.title),
        reply: () => answerWith(entry.id, ctx, messages, last.asked),
      })),
      { key: 'no', label: last.entries.length === 1 ? t('No') : t('None of these'), reply: () => rejected(last) },
    ];
  } else if (last?.type === 'failed') {
    quickReplies = [{ key: 'again', label: t('Try again'), reply: () => answerWith(last.id, ctx, messages, last.asked) }];
  } else if (last?.type === 'untracked') {
    quickReplies = [{ key: 'counted', label: t('What is counted?') }];
  } else if (rendered.at(-1)?.chips?.length) {
    quickReplies = rendered.at(-1).chips.map((label) => ({ key: label, label }));
  }

  // The top bar clips fixed children, so the panel is mounted on the body.
  return createPortal(
    <div role="presentation" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 10065 }}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bot-panel-title"
        onClick={(event) => event.stopPropagation()}
        style={{
          position: 'fixed',
          top: 64,
          insetInlineEnd: 12,
          width: 'min(390px, calc(100vw - 24px))',
          height: 'min(580px, calc(100dvh - 88px))',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg)',
          color: 'var(--t1)',
          border: '1px solid var(--border)',
          borderRadius: 18,
          boxShadow: '0 24px 64px rgba(0,0,0,0.35)',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', background: 'var(--nav-bg, var(--navy))', color: '#fff' }}>
          <img src="/forma-favicon.png" alt="" width={38} height={38} style={{ borderRadius: 10, flexShrink: 0, border: '1px solid rgba(255,255,255,0.25)' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 id="bot-panel-title" style={{ fontSize: 15, fontWeight: 800, margin: 0, color: '#fff' }}>{t('Forma Bot')}</h2>
            <p style={{ fontSize: 12, margin: 0, color: 'rgba(255,255,255,0.75)' }}>{t('Ask about the gym, or how to do something')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close')}
            style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', padding: 8 }}
          >
            <X size={18} />
          </button>
        </div>

        <div
          ref={logRef}
          role="log"
          aria-live="polite"
          style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <Bubble>{t('Hi {name}, I’m Forma Bot. Ask me about the gym’s numbers, or tell me what you want to do.', { name })}</Bubble>
          {messages.map((message, index) => message.type !== 'typing' && (
            // A name in Latin letters must not turn an Arabic card left to right.
            <Bubble key={index} mine={message.mine} dir={message.type === 'data' ? dir : undefined}>
              {message.mine && message.text}
              {message.type === 'data' && dataReply(message, rendered[index])}
              {!message.mine && message.type !== 'data' && replyText(message)}
              {(message.type === 'answer' || message.type === 'denied') && message.entries.map(card)}
            </Bubble>
          ))}
          {typing ? (
            <Bubble>
              <span className="bot-typing" role="img" aria-label={t('Forma Bot is typing')}><i /><i /><i /></span>
            </Bubble>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
              {quickReplies.map(({ key, label, reply }) => (
                <Btn key={key} size="sm" variant="outline" style={pill} onClick={() => (reply ? respond(label, reply()) : send(label))}>{label}</Btn>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={submit} style={{ display: 'flex', gap: 8, padding: 12, background: 'var(--card)', borderTop: '1px solid var(--border)' }}>
          <input
            ref={inputRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={200}
            autoComplete="off"
            aria-label={t('Type your message')}
            placeholder={t('Type your message')}
            dir="auto"
            style={{
              flex: 1,
              minWidth: 0,
              boxSizing: 'border-box',
              padding: '10px 14px',
              borderRadius: 999,
              border: '1px solid var(--border)',
              background: 'var(--bg)',
              color: 'var(--t1)',
              fontSize: 16, // below 16px iOS zooms the page on focus
              fontFamily: 'inherit',
            }}
          />
          <Btn type="submit" title={t('Send')} style={{ borderRadius: 999 }}>
            <SendHorizontal size={16} className="rtl:rotate-180" aria-hidden="true" />
          </Btn>
        </form>
      </div>
    </div>,
    document.body,
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, FileText, ImagePlus, Link2, MessageSquare, Mic, Plus, RefreshCw, Send, Square, Trash2, Unlink, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import Layout from '../../components/Layout';
import usePageTitle from '../../hooks/usePageTitle';
import useInboxEvents from '../../hooks/useInboxEvents';
import { useAuth } from '../../context/AuthContext';
import { hasAccess } from '../../lib/access';
import { PageHeader, Card, Btn, Spinner, EmptyState, FilterTabs, SearchInput, Avatar, ConfirmDialog, CAIRO_ZONE } from '../../components/ui';
import ExportExcelButton from '../../components/ExportExcelButton';
import {
  getInboxConversations,
  getInboxMessages,
  sendInboxReply,
  sendInboxImageReply,
  sendInboxDocumentReply,
  sendInboxAudioReply,
  startInboxConversation,
  updateInboxConversation,
  resyncInboxChats,
  clearInboxChats,
  syncInboxConversationHistory,
  searchMembersQuick,
} from '../../api/endpoints';
import { fetchInboxMessageMediaBlobUrl } from '../../api/axios';
import {
  clearLocalAttachmentPreviews,
  getLocalAttachmentPreview,
  localAttachmentPreviewKey,
  setLocalAttachmentPreview,
} from '../../lib/inboxMediaPreviewCache';

function rememberLocalPreview(userId, messageId, index, blobUrl) {
  if (!messageId || !blobUrl) return;
  setLocalAttachmentPreview(localAttachmentPreviewKey(userId, `${messageId}:${index}`), blobUrl);
}

function localPreviewOf(userId, messageId, index) {
  if (!messageId) return null;
  return getLocalAttachmentPreview(localAttachmentPreviewKey(userId, `${messageId}:${index}`));
}

function attachmentHasRemoteMedia(att) {
  return Boolean(att?.media || att?.url === 'proxy' || att?.url === 'wa');
}

/** Visual/playable media only — never treat plain-text bubbles as media errors. */
function attachmentPlayable(att, messageId, index, userId) {
  const kind = att?.type || '';
  const mediaKind = kind === 'voice' || kind === 'audio' || kind === 'image'
    || kind === 'sticker' || kind === 'video' || kind === 'document';
  if (!mediaKind) return false;
  // Voice/audio need real media keys (or a local preview). Thumbnails alone are not playable audio.
  if (kind === 'voice' || kind === 'audio') {
    return Boolean(att?.localUrl || localPreviewOf(userId, messageId, index) || attachmentHasRemoteMedia(att));
  }
  return Boolean(
    att?.localUrl
    || localPreviewOf(userId, messageId, index)
    || attachmentHasRemoteMedia(att)
    || att?.thumbnail
  );
}

function thumbnailSrc(att) {
  if (!att?.thumbnail) return null;
  if (String(att.thumbnail).startsWith('data:')) return att.thumbnail;
  return `data:image/jpeg;base64,${att.thumbnail}`;
}
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { tr } from '../../i18n/translate';
import { ERROR_MESSAGES } from '../../lib/errorCatalog';
import { PHOTO_EDGE, shrinkImage } from '../../lib/shrinkImage';
import { uploadHint } from '../../lib/validation';

const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
const DOC_ACCEPT = 'application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.txt';
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

/** Light fallback poll — SSE is primary. */
const LIST_POLL_MS = 45000;
const THREAD_POLL_MS = 30000;
const PAGE = 50;
const MAX_THREAD_LIMIT = 500;
const NEAR_BOTTOM_PX = 96;
const DATE_TIME_OPTIONS = {
  timeZone: CAIRO_ZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
};

const CHANNEL_LABELS = { whatsapp: 'WhatsApp' };
const CHANNEL_COLORS = { whatsapp: '#16a34a' };

const STATUS_OPTIONS = [
  { value: 'open', label: tr('Open') },
  { value: 'snoozed', label: tr('Snoozed') },
  { value: 'done', label: tr('Done') },
];
const CHANNEL_OPTIONS = [
  { value: '', label: tr('All channels') },
  { value: 'whatsapp', label: 'WhatsApp' },
];
const ASSIGNEE_OPTIONS = [
  { value: '', label: tr('Everyone') },
  { value: 'me', label: tr('Mine') },
  { value: 'unassigned', label: tr('Unassigned') },
];

function translateOptions(options, t) {
  return options.map((opt) => ({ ...opt, label: t(opt.label) }));
}

function ChannelTag({ type }) {
  return (
    <span style={{
      fontSize: 10, fontWeight: 700, letterSpacing: '0.3px', textTransform: 'uppercase',
      color: CHANNEL_COLORS[type] || 'var(--t3)',
      border: `1px solid ${CHANNEL_COLORS[type] || 'var(--border)'}`,
      borderRadius: 10, padding: '1px 7px', whiteSpace: 'nowrap',
    }}>
      {CHANNEL_LABELS[type] || type}
    </span>
  );
}

function contactLabel(conversation) {
  return conversation.contactName || conversation.memberId?.name || conversation.contactExternalId;
}

/** WhatsApp-like delivery ticks for outbound messages. */
function DeliveryTicks({ status, outbound }) {
  const { t } = useI18n();
  if (!outbound) return null;
  if (status === 'failed') {
    return <span style={{ marginInlineStart: 4, color: '#fca5a5', fontWeight: 700 }} title={t('failed')}>!</span>;
  }
  if (status === 'read') {
    return <span style={{ marginInlineStart: 4, color: '#53bdeb', letterSpacing: -1 }} aria-label={t('read')}>✓✓</span>;
  }
  if (status === 'delivered') {
    return <span style={{ marginInlineStart: 4, letterSpacing: -1, opacity: 0.9 }} aria-label={t('delivered')}>✓✓</span>;
  }
  if (status === 'sent' || status === 'received') {
    return <span style={{ marginInlineStart: 4, opacity: 0.85 }} aria-label={t('sent')}>✓</span>;
  }
  return null;
}

function ConversationRow({ conversation, active, onSelect }) {
  const { t } = useI18n();
  const { fmtDateTime } = useFormat();
  const unread = conversation.unreadCount > 0;
  return (
    <button
      type="button"
      onClick={() => onSelect(conversation._id)}
      style={{
        display: 'flex', gap: 10, width: '100%', textAlign: 'start', cursor: 'pointer',
        padding: '12px 14px', border: 'none', borderBottom: '1px solid var(--border)',
        background: active ? 'var(--bg, rgba(0,0,0,0.04))' : 'transparent',
        fontFamily: 'inherit', color: 'inherit',
      }}
    >
      <Avatar name={contactLabel(conversation)} size="sm" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'space-between' }}>
          <span dir="auto" style={{ fontSize: 14, fontWeight: unread ? 800 : 600, color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {contactLabel(conversation)}
          </span>
          <span style={{ fontSize: 11, color: 'var(--t4)', flexShrink: 0 }}>
            {conversation.lastMessageAt ? fmtDateTime(conversation.lastMessageAt, DATE_TIME_OPTIONS, 'en-US') : ''}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
          <ChannelTag type={conversation.channelType} />
          <span style={{ flex: 1, fontSize: 13, color: unread ? 'var(--t1)' : 'var(--t3)', fontWeight: unread ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {conversation.lastMessageDirection === 'outbound'
              ? t('You: {text}', { text: conversation.lastMessageText || '' })
              : conversation.lastMessageText || ''}
          </span>
          {unread && (
            <span style={{ background: 'var(--navy)', color: '#fff', borderRadius: 10, fontSize: 11, fontWeight: 700, padding: '1px 7px' }}>
              {conversation.unreadCount}
            </span>
          )}
        </div>
        {conversation.assignedTo?.name && (
          <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 3 }}>{t('Assigned to {name}', { name: conversation.assignedTo.name })}</div>
        )}
      </div>
    </button>
  );
}

function useInboxMediaSrc(message, att, index, conversationId, userId) {
  const remembered = localPreviewOf(userId, message?._id, index);
  const [src, setSrc] = useState(att?.localUrl || remembered || null);
  const [failed, setFailed] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [sessionHint, setSessionHint] = useState(false);
  const [generation, setGeneration] = useState(0);
  const threadId = conversationId || message?.conversationId;
  useEffect(() => {
    const local = att?.localUrl || localPreviewOf(userId, message?._id, index);
    if (local) {
      setSrc(local);
      setFailed(false);
      setErrorText('');
      setSessionHint(false);
      return undefined;
    }
    const playable = attachmentHasRemoteMedia(att);
    if (!playable) {
      const thumb = thumbnailSrc(att);
      setSrc(thumb);
      setFailed(false);
      setErrorText('');
      setSessionHint(false);
      return undefined;
    }
    if (!message?._id || !threadId) {
      setSrc(thumbnailSrc(att));
      setFailed(Boolean(att?.media));
      setErrorText(att?.media ? tr('Missing conversation id for media fetch') : '');
      setSessionHint(false);
      return undefined;
    }
    let cancelled = false;
    let blobUrl = null;
    let retryTimer = null;
    const controller = new AbortController();
    // Drop the previous blob immediately so Retry cannot remount a bad URL.
    setSrc(null);
    setFailed(false);
    setErrorText('');
    setSessionHint(false);
    const mimeHint = att?.mimeType
      || ((att?.type === 'voice' || att?.type === 'audio') ? 'audio/ogg' : undefined);
    const run = (attempt) => fetchInboxMessageMediaBlobUrl(threadId, message._id, index, mimeHint, {
      signal: controller.signal,
      fresh: generation > 0 || attempt > 0,
    })
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        blobUrl = url;
        setSrc(url);
        setFailed(false);
        setErrorText('');
      })
      .catch((err) => {
        if (cancelled || err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError' || err?.name === 'AbortError') {
          return;
        }
        // One short retry — waMedia merge/prefetch may land just after first paint.
        // Do not retry hard timeouts; that only amplifies toast/load storms.
        const timedOut = err?.code === 'ECONNABORTED'
          || err?.normalized?.code === 'REQUEST_TIMEOUT'
          || String(err?.message || '').toLowerCase().includes('timeout');
        if (attempt < 1 && !timedOut) {
          retryTimer = setTimeout(() => {
            if (!cancelled) run(attempt + 1);
          }, 1200);
          return;
        }
        setSrc(null);
        setFailed(true);
        const status = err?.normalized?.status || err?.response?.status;
        const code = err?.normalized?.code || '';
        const reason = err?.normalized?.message || err?.message || tr('Download failed');
        setErrorText(status ? tr('{reason} (HTTP {status})', { reason, status }) : reason);
        setSessionHint(
          status === 409
          || code === 'WHATSAPP_NOT_CONNECTED'
          || code === 'INBOX_CHANNEL_NOT_CONNECTED'
          || /not connected|reconnect/i.test(String(reason))
        );
      });
    run(0);
    return () => {
      cancelled = true;
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
      // Keep remembered outbound previews; only revoke proxied fetches.
      if (blobUrl && blobUrl !== localPreviewOf(userId, message?._id, index)) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [att?.localUrl, att?.media, att?.url, att?.mimeType, att?.type, message?._id, threadId, index, generation, userId]);
  return {
    src,
    failed,
    errorText,
    sessionHint,
    generation,
    retry: () => {
      setFailed(false);
      setErrorText('');
      setSessionHint(false);
      setSrc(null);
      setGeneration((n) => n + 1);
    },
  };
}

function AttachmentBlock({ message, att, index, outbound, conversationId, userId }) {
  const { t } = useI18n();
  const { src, failed, errorText, sessionHint, generation, retry } = useInboxMediaSrc(
    message, att, index, conversationId, userId
  );
  const [decodeFailed, setDecodeFailed] = useState(false);
  const [decodeError, setDecodeError] = useState('');
  const kind = att.type || 'attachment';
  const isAudio = kind === 'voice' || kind === 'audio';
  const isImage = kind === 'image' || kind === 'sticker';
  const isVideo = kind === 'video';
  const isDocument = kind === 'document';
  const linkColor = outbound ? 'inherit' : 'var(--navy)';
  const playable = attachmentPlayable(att, message?._id, index, userId);
  const mediaLike = isAudio || isImage || isVideo || isDocument;
  const failReason = errorText || decodeError;

  useEffect(() => {
    setDecodeFailed(false);
    setDecodeError('');
  }, [src, generation]);

  if (!mediaLike) {
    if (kind === 'location') {
      return <span style={{ fontSize: 13, opacity: 0.85 }}>[{t('location')}]</span>;
    }
    return <span style={{ fontSize: 13, opacity: 0.85 }}>[{kind}]</span>;
  }

  if (!playable) {
    return (
      <span style={{ fontSize: 13, opacity: 0.85 }}>
        {t('Media unavailable — open WhatsApp on the phone or wait for a new message (old history may lack media keys)')}
      </span>
    );
  }

  // Download/decode errors are scoped to THIS attachment only (hook state is per block).
  if (failed || decodeFailed) {
    const label = isAudio ? t('Could not play media') : t('Could not load media');
    const hint = sessionHint
      ? t('reconnect WhatsApp and try again')
      : (decodeFailed
        ? t('download may be incomplete — try Retry')
        : t('try Retry, or open the chat again'));
    return (
      <span style={{ fontSize: 13, opacity: 0.85 }}>
        {label}
        {failReason ? `: ${failReason}` : ''}
        {' — '}
        <button
          type="button"
          onClick={() => {
            setDecodeFailed(false);
            setDecodeError('');
            retry();
          }}
          style={{ background: 'none', border: 'none', padding: 0, color: linkColor, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}
        >
          {t('Retry')}
        </button>
        {hint ? <>{' · '}{hint}</> : null}
      </span>
    );
  }
  if (!src) {
    return <span style={{ fontSize: 13, opacity: 0.75 }}>{t('Loading media…')}</span>;
  }
  if (isAudio) {
    // Blob URL carries the MIME (mp3 after server transcode). No <source codecs=>
    // and no dual sources — those remount races made Retry look dead.
    return (
      <audio
        key={`${message?._id || 'm'}-${index}-${generation}-${src}`}
        controls
        preload="auto"
        src={src}
        style={{ display: 'block', width: '100%', maxWidth: 280, height: 36 }}
        onError={(event) => {
          const mediaError = event?.currentTarget?.error;
          const code = mediaError?.code;
          const detail = t('browser could not decode this audio');
          setDecodeError(code ? `${detail} (MediaError ${code})` : detail);
          setDecodeFailed(true);
        }}
      />
    );
  }
  if (isImage) {
    return (
      <a href={src} target="_blank" rel="noreferrer">
        <img
          src={src}
          alt={att.name || t('Attachment')}
          style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 8, display: 'block' }}
          onError={() => {
            setDecodeError(t('Could not load media'));
            setDecodeFailed(true);
          }}
        />
      </a>
    );
  }
  if (isVideo) {
    return (
      <video
        key={`${message?._id || 'm'}-${index}-${generation}-${src}`}
        controls
        preload="metadata"
        src={src}
        style={{ display: 'block', maxWidth: '100%', maxHeight: 320, borderRadius: 8 }}
        onError={() => {
          setDecodeError(t('Could not load media'));
          setDecodeFailed(true);
        }}
      >
        {t('Video not supported')}
      </video>
    );
  }
  return (
    <a href={src} download={att.name || undefined} target="_blank" rel="noreferrer" style={{ color: linkColor, textDecoration: 'underline', fontSize: 13 }}>
      {att.name || kind || t('Attachment')}
    </a>
  );
}

function MessageBubble({ message, conversationId, userId }) {
  const { t } = useI18n();
  const { fmtDateTime } = useFormat();
  const out = message.direction === 'outbound';
  return (
    <div style={{ display: 'flex', justifyContent: out ? 'flex-end' : 'flex-start' }}>
      <div style={{
        maxWidth: '78%', padding: '8px 12px', borderRadius: 12,
        background: out ? 'var(--navy)' : 'var(--card)',
        color: out ? '#fff' : 'var(--t1)',
        border: out ? 'none' : '1px solid var(--border)',
        fontSize: 14, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
      }}>
        {message.text ? <div dir="auto">{message.text}</div> : null}
        {(message.attachments || []).map((att, i) => (
          <div
            key={`${message._id}-${i}-${att.type || 'att'}-${att.media ? 'm' : 'x'}`}
            style={{ marginTop: message.text || i > 0 ? 6 : 0 }}
          >
            <AttachmentBlock
              message={message}
              att={att}
              index={i}
              outbound={out}
              conversationId={conversationId || message.conversationId}
              userId={userId}
            />
          </div>
        ))}
        <div style={{ fontSize: 10, opacity: 0.65, marginTop: 4, textAlign: 'end' }}>
          {out && message.sentBy?.name ? `${message.sentBy.name} · ` : ''}
          {message.timestamp ? fmtDateTime(message.timestamp, DATE_TIME_OPTIONS, 'en-US') : '—'}
          {out && message.status === 'failed' ? <> · {t('failed')}</> : null}
          <DeliveryTicks status={message.status} outbound={out} />
        </div>
      </div>
    </div>
  );
}

function messageTailKey(messages) {
  const last = messages[messages.length - 1];
  if (!last) return '';
  return `${last._id}:${last.timestamp || ''}:${last.status || ''}`;
}

function MemberLinkControls({ conversation, canReply, patch }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      searchMembersQuick(term, { signal: controller.signal })
        .then((res) => {
          setHits(res?.data?.members ?? []);
        })
        .catch(() => setHits([]))
        .finally(() => setSearching(false));
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, open]);

  if (!canReply) {
    return conversation.memberId ? (
      <>{t('Member:')} <Link to={`/members/${conversation.memberId._id}`} style={{ fontWeight: 600 }}><bdi>{conversation.memberId.name}</bdi></Link></>
    ) : t('Not linked to a member');
  }

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      {conversation.memberId ? (
        <>
          <span>
            {t('Member:')}{' '}
            <Link to={`/members/${conversation.memberId._id}`} style={{ fontWeight: 600 }}>
              <bdi>{conversation.memberId.name}</bdi>
            </Link>
          </span>
          <button
            type="button"
            disabled={patch.isPending}
            onClick={() => patch.mutate({ memberId: null })}
            title={t('Unlink member')}
            aria-label={t('Unlink member')}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--t3)', padding: 2, display: 'inline-flex' }}
          >
            <Unlink size={13} />
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--navy)', fontSize: 12, fontWeight: 600, padding: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}
        >
          <Link2 size={13} />
          {t('Link member')}
        </button>
      )}
      {open && !conversation.memberId && (
        <div style={{
          position: 'absolute', zIndex: 20, marginTop: 28, minWidth: 240, maxWidth: 320,
          background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, padding: 8,
          boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
        }}>
          <SearchInput value={q} onChange={setQ} placeholder={t('Search members…')} />
          <div style={{ marginTop: 6, maxHeight: 180, overflowY: 'auto' }}>
            {searching && <div style={{ padding: 8, fontSize: 12, color: 'var(--t4)' }}>{t('Searching…')}</div>}
            {!searching && hits.length === 0 && q.trim().length >= 2 && (
              <div style={{ padding: 8, fontSize: 12, color: 'var(--t4)' }}>{t('No members found')}</div>
            )}
            {hits.map((m) => (
              <button
                key={m._id}
                type="button"
                disabled={patch.isPending}
                onClick={() => {
                  patch.mutate({ memberId: m._id }, {
                    onSuccess: () => { setOpen(false); setQ(''); },
                  });
                }}
                style={{
                  display: 'block', width: '100%', textAlign: 'start', padding: '8px 10px',
                  border: 'none', borderBottom: '1px solid var(--border)', background: 'transparent',
                  cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, color: 'var(--t1)',
                }}
              >
                <bdi>{m.name}</bdi>
                {m.phone || m.phones?.[0] ? (
                  <span style={{ color: 'var(--t4)', marginInlineStart: 6 }}>{m.phone || m.phones?.[0]}</span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Thread({ conversation, canReply, currentUserId, onBack }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState(PAGE);
  const [draft, setDraft] = useState('');
  const [pendingFile, setPendingFile] = useState(null);
  const [pendingKind, setPendingKind] = useState(null); // image | document | voice
  const [previewUrl, setPreviewUrl] = useState(null);
  const [recording, setRecording] = useState(false);
  const imageInputRef = useRef(null);
  const docInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const bottomRef = useRef(null);
  const scrollerRef = useRef(null);
  const stickToBottom = useRef(true);
  const prevTailKey = useRef('');
  const forceScrollRef = useRef(true);
  const id = conversation._id;

  useEffect(() => {
    if (!pendingFile || (pendingKind !== 'image' && pendingKind !== 'voice')) {
      setPreviewUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(pendingFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingFile, pendingKind]);

  const messagesQuery = useQuery({
    queryKey: ['inbox', currentUserId, 'messages', id, limit],
    queryFn: async () => (await getInboxMessages(id, { limit })).data,
    enabled: Boolean(currentUserId && id),
    refetchInterval: THREAD_POLL_MS,
    staleTime: 0,
    // Keep the open thread visible while "Load earlier" bumps the limit/query key.
    placeholderData: (previousData) => previousData,
  });
  const messages = messagesQuery.data?.messages || [];
  const tailKey = messageTailKey(messages);

  // Pull one older WhatsApp history page after the thread paints so we do not
  // race media proxy + list/message polls on open (that was toast-spamming timeouts).
  useEffect(() => {
    if (conversation.channelType !== 'whatsapp' || !currentUserId) return undefined;
    let cancelled = false;
    const start = setTimeout(async () => {
      try {
        await syncInboxConversationHistory(id);
      } catch {
        return;
      }
      if (cancelled) return;
      await new Promise((resolve) => setTimeout(resolve, 3500));
      if (cancelled) return;
      queryClient.invalidateQueries({ queryKey: ['inbox', currentUserId, 'messages', id] });
      queryClient.invalidateQueries({ queryKey: ['inbox', currentUserId, 'conversations'] });
    }, 1500);
    return () => {
      cancelled = true;
      clearTimeout(start);
    };
  // Only when the open conversation changes — not on every poll.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, conversation.channelType, currentUserId]);

  const updateStickToBottom = () => {
    const el = scrollerRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  };

  useEffect(() => {
    if (!tailKey) return;
    const changed = tailKey !== prevTailKey.current;
    prevTailKey.current = tailKey;
    if (!changed) return;
    if (forceScrollRef.current || stickToBottom.current) {
      bottomRef.current?.scrollIntoView({ block: 'end' });
      forceScrollRef.current = false;
      stickToBottom.current = true;
    }
  }, [tailKey]);

  const refreshAll = async () => {
    // Drop in-flight polls so a stale response cannot wipe a just-sent message.
    await queryClient.cancelQueries({ queryKey: ['inbox', currentUserId, 'conversations'] });
    await queryClient.cancelQueries({ queryKey: ['inbox', currentUserId, 'messages', id] });
    queryClient.invalidateQueries({ queryKey: ['inbox', currentUserId, 'conversations'] });
    queryClient.invalidateQueries({ queryKey: ['inbox', currentUserId, 'messages', id] });
  };

  const patch = useMutation({
    mutationFn: (data) => updateInboxConversation(id, data),
    onSuccess: () => { refreshAll(); },
  });
  const applySentMessage = async (message) => {
    setDraft('');
    setPendingFile(null);
    setPendingKind(null);
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (docInputRef.current) docInputRef.current.value = '';
    await queryClient.cancelQueries({ queryKey: ['inbox', currentUserId, 'messages', id] });
    await queryClient.cancelQueries({ queryKey: ['inbox', currentUserId, 'conversations'] });
    if (message?._id) {
      // Show the reply immediately; polling/invalidate then reconciles with the server page.
      queryClient.setQueryData(['inbox', currentUserId, 'messages', id, limit], (old) => {
        if (!old?.messages) {
          return { messages: [message], hasMore: false };
        }
        if (old.messages.some((row) => String(row._id) === String(message._id))) return old;
        return { ...old, messages: [...old.messages, message] };
      });
      const snippet = message.text
        || (message.attachments?.[0] ? `[${message.attachments[0].type || 'attachment'}]` : '');
      // Keep the conversation list snippet/order in sync before the next poll.
      queryClient.setQueriesData({ queryKey: ['inbox', currentUserId, 'conversations'] }, (old) => {
        if (!old?.conversations) return old;
        const next = old.conversations.map((row) => (
          String(row._id) === String(id)
            ? {
              ...row,
              lastMessageText: snippet || row.lastMessageText,
              lastMessageDirection: 'outbound',
              lastMessageAt: message.timestamp || new Date().toISOString(),
              unreadCount: 0,
            }
            : row
        ));
        next.sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));
        return { ...old, conversations: next };
      });
    }
    forceScrollRef.current = true;
    stickToBottom.current = true;
    refreshAll();
    requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ block: 'end' }));
  };

  const onSendError = (err) => {
    // Axios already surfaces toast/modal/banner catalog presentations.
    const code = err?.normalized?.code;
    const presentation = (ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR).presentation;
    if (presentation === 'toast' || presentation === 'modal' || presentation === 'banner') return;
    const status = err?.normalized?.status;
    if (status === 403 || status === 429 || status >= 500) return;
    toast.error(err?.normalized?.message || err?.response?.data?.message || t('Failed to send message'));
  };

  const send = useMutation({
    mutationFn: (text) => sendInboxReply(id, text),
    onSuccess: async (res) => applySentMessage(res?.data?.message),
    onError: onSendError,
  });

  const sendImage = useMutation({
    mutationFn: ({ file, caption }) => {
      const body = new FormData();
      body.append('image', file);
      if (caption) body.append('caption', caption);
      return sendInboxImageReply(id, body);
    },
    onSuccess: async (res) => {
      const message = res?.data?.message;
      if (message && pendingFile) {
        const localUrl = URL.createObjectURL(pendingFile);
        rememberLocalPreview(currentUserId, message._id, 0, localUrl);
        const attachments = (message.attachments?.length
          ? message.attachments
          : [{ type: 'image' }]
        ).map((att, i) => (i === 0 ? { ...att, localUrl } : att));
        await applySentMessage({ ...message, attachments });
        return;
      }
      await applySentMessage(message);
    },
    onError: onSendError,
  });

  const sendDocument = useMutation({
    mutationFn: ({ file, caption }) => {
      const body = new FormData();
      body.append('document', file);
      if (caption) body.append('caption', caption);
      return sendInboxDocumentReply(id, body);
    },
    onSuccess: async (res) => {
      const message = res?.data?.message;
      if (message && pendingFile) {
        const localUrl = URL.createObjectURL(pendingFile);
        rememberLocalPreview(currentUserId, message._id, 0, localUrl);
        const attachments = (message.attachments?.length
          ? message.attachments
          : [{ type: 'document', name: pendingFile.name }]
        ).map((att, i) => (i === 0 ? { ...att, localUrl, name: att.name || pendingFile.name } : att));
        await applySentMessage({ ...message, attachments });
        return;
      }
      await applySentMessage(message);
    },
    onError: onSendError,
  });

  const sendAudio = useMutation({
    mutationFn: ({ file }) => {
      const body = new FormData();
      body.append('audio', file, file.name || 'voice.webm');
      body.append('ptt', 'true');
      return sendInboxAudioReply(id, body);
    },
    onSuccess: async (res) => {
      const message = res?.data?.message;
      if (message && pendingFile) {
        const localUrl = URL.createObjectURL(pendingFile);
        rememberLocalPreview(currentUserId, message._id, 0, localUrl);
        const attachments = (message.attachments?.length
          ? message.attachments
          : [{ type: 'voice' }]
        ).map((att, i) => (i === 0 ? { ...att, localUrl } : att));
        await applySentMessage({ ...message, attachments });
        return;
      }
      await applySentMessage(message);
    },
    onError: onSendError,
  });

  const sending = send.isPending || sendImage.isPending || sendDocument.isPending || sendAudio.isPending;

  const unread = conversation.unreadCount;
  const markRead = patch.mutate;
  useEffect(() => {
    if (unread > 0 && canReply) markRead({ markRead: true });
  // Clear unread once per opened thread or when new inbound arrives.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, unread, canReply]);

  const mine = conversation.assignedTo && String(conversation.assignedTo._id) === String(currentUserId);
  const text = draft.trim();

  const clearPending = () => {
    setPendingFile(null);
    setPendingKind(null);
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (docInputRef.current) docInputRef.current.value = '';
  };

  const pickImage = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      toast.error(t('Choose a jpeg, png, or webp image.'));
      event.target.value = '';
      return;
    }
    if (file.size > MAX_MEDIA_BYTES) {
      toast.error(t('Image is too large. Maximum size is 16 MB.'));
      event.target.value = '';
      return;
    }
    setPendingKind('image');
    setPendingFile(await shrinkImage(file, { maxEdge: PHOTO_EDGE }));
  };

  const pickDocument = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_MEDIA_BYTES) {
      toast.error(t('File is too large. Maximum size is 16 MB.'));
      event.target.value = '';
      return;
    }
    setPendingKind('document');
    setPendingFile(file);
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    setRecording(false);
  };

  const startRecording = async () => {
    if (recording || sending) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error(t('Voice recording is not supported in this browser.'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : (MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '');
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data?.size) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        chunksRef.current = [];
        if (!blob.size) {
          toast.error(t('Recording was empty. Try again.'));
          return;
        }
        if (blob.size > MAX_MEDIA_BYTES) {
          toast.error(t('File is too large. Maximum size is 16 MB.'));
          return;
        }
        const file = new File([blob], `voice-${Date.now()}.webm`, { type: blob.type || 'audio/webm' });
        setPendingKind('voice');
        setPendingFile(file);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      toast.error(t('Could not access the microphone.'));
    }
  };

  const submit = () => {
    if (sending || recording) return;
    if (pendingKind === 'image' && pendingFile) {
      sendImage.mutate({ file: pendingFile, caption: text });
      return;
    }
    if (pendingKind === 'document' && pendingFile) {
      sendDocument.mutate({ file: pendingFile, caption: text });
      return;
    }
    if (pendingKind === 'voice' && pendingFile) {
      sendAudio.mutate({ file: pendingFile });
      return;
    }
    if (!text) return;
    send.mutate(text);
  };

  useEffect(() => () => {
    try {
      mediaRecorderRef.current?.stream?.getTracks?.().forEach((track) => track.stop());
    } catch {
      /* ignore */
    }
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
        {onBack && (
          <button type="button" onClick={onBack} aria-label={t('Back to conversations')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: 'var(--t2)' }}>
            <ArrowLeft size={18} className="rtl-flip" />
          </button>
        )}
        <div style={{ flex: 1, minWidth: 140, position: 'relative' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span dir="auto" style={{ fontSize: 15, fontWeight: 700, color: 'var(--t1)' }}>{contactLabel(conversation)}</span>
            <ChannelTag type={conversation.channelType} />
          </div>
          <div style={{ fontSize: 12, color: 'var(--t4)', marginTop: 2 }}>
            <MemberLinkControls conversation={conversation} canReply={canReply} patch={patch} />
            {' · '}
            {conversation.assignedTo?.name ? t('Assigned to {name}', { name: conversation.assignedTo.name }) : t('Unassigned')}
          </div>
        </div>
        {canReply && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {mine ? (
              <Btn size="sm" variant="outline" disabled={patch.isPending} onClick={() => patch.mutate({ assignedTo: null })}>{t('Unassign')}</Btn>
            ) : (
              <Btn size="sm" variant="outline" disabled={patch.isPending} onClick={() => patch.mutate({ assignedTo: currentUserId })}>{t('Assign to me')}</Btn>
            )}
            {conversation.status === 'open' ? (
              <>
                <Btn size="sm" variant="outline" disabled={patch.isPending} onClick={() => patch.mutate({ status: 'snoozed', snoozedUntil: new Date(Date.now() + 24 * 3600 * 1000).toISOString() })}>{t('Snooze 1 day')}</Btn>
                <Btn size="sm" variant="success" disabled={patch.isPending} onClick={() => patch.mutate({ status: 'done' })}>{t('Mark done')}</Btn>
              </>
            ) : (
              <Btn size="sm" variant="outline" disabled={patch.isPending} onClick={() => patch.mutate({ status: 'open' })}>{t('Reopen')}</Btn>
            )}
          </div>
        )}
      </div>

      <div
        ref={scrollerRef}
        onScroll={updateStickToBottom}
        style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }}
      >
        {messagesQuery.isLoading && messages.length === 0 ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}><Spinner /></div>
        ) : (
          <>
            {messagesQuery.data?.hasMore && limit < MAX_THREAD_LIMIT && (
              <div style={{ textAlign: 'center' }}>
                <Btn
                  size="sm"
                  variant="outline"
                  disabled={messagesQuery.isFetching}
                  onClick={() => setLimit((n) => Math.min(MAX_THREAD_LIMIT, n + PAGE))}
                >
                  {t('Load earlier messages')}
                </Btn>
              </div>
            )}
            {messages.map((m) => (
              <MessageBubble key={m._id} message={m} conversationId={id} userId={currentUserId} />
            ))}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {canReply ? (
        <div data-walkthrough="inbox-reply" style={{ borderTop: '1px solid var(--border)', padding: 10 }}>
          {pendingFile && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, padding: 8, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--card)' }}>
              {pendingKind === 'image' && previewUrl && (
                <img src={previewUrl} alt={t('Selected image')} style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 6 }} />
              )}
              {pendingKind === 'voice' && previewUrl && (
                <audio src={previewUrl} controls style={{ height: 36, maxWidth: 220 }} />
              )}
              {pendingKind === 'document' && (
                <FileText size={20} style={{ color: 'var(--t3)', flexShrink: 0 }} />
              )}
              <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--t2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {pendingFile.name || (pendingKind === 'voice' ? t('Voice note') : t('Attachment'))}
              </div>
              <button
                type="button"
                onClick={clearPending}
                disabled={sending}
                aria-label={t('Remove attachment')}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--t3)', padding: 4 }}
              >
                <X size={16} />
              </button>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            <input
              ref={imageInputRef}
              type="file"
              accept={IMAGE_ACCEPT}
              onChange={pickImage}
              style={{ display: 'none' }}
            />
            <input
              ref={docInputRef}
              type="file"
              accept={DOC_ACCEPT}
              onChange={pickDocument}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              disabled={sending || recording}
              onClick={() => imageInputRef.current?.click()}
              aria-label={t('Attach image')}
              title={`${t('Attach image')} · ${uploadHint('inbox')}`}
              style={{
                flexShrink: 0, height: 40, width: 40, padding: 0, borderRadius: 8,
                border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--t2)',
                cursor: sending || recording ? 'not-allowed' : 'pointer', opacity: sending || recording ? 0.5 : 1,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <ImagePlus size={16} />
            </button>
            <button
              type="button"
              disabled={sending || recording}
              onClick={() => docInputRef.current?.click()}
              aria-label={t('Attach document')}
              title={`${t('Attach document')} · ${uploadHint('inbox')}`}
              style={{
                flexShrink: 0, height: 40, width: 40, padding: 0, borderRadius: 8,
                border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--t2)',
                cursor: sending || recording ? 'not-allowed' : 'pointer', opacity: sending || recording ? 0.5 : 1,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <FileText size={16} />
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => (recording ? stopRecording() : startRecording())}
              aria-label={recording ? t('Stop recording') : t('Record voice note')}
              title={recording ? t('Stop recording') : t('Record voice note')}
              style={{
                flexShrink: 0, height: 40, width: 40, padding: 0, borderRadius: 8,
                border: '1px solid var(--border)',
                background: recording ? 'rgba(220,38,38,0.12)' : 'var(--card)',
                color: recording ? '#dc2626' : 'var(--t2)',
                cursor: sending ? 'not-allowed' : 'pointer', opacity: sending ? 0.5 : 1,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              {recording ? <Square size={14} /> : <Mic size={16} />}
            </button>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              dir="auto"
              rows={2}
              maxLength={4000}
              placeholder={
                pendingKind === 'image' || pendingKind === 'document'
                  ? t('Add an optional caption, then send.')
                  : pendingKind === 'voice'
                    ? t('Voice note ready — press Send.')
                    : recording
                      ? t('Recording…')
                      : t('Write a reply. Enter sends, Shift+Enter adds a line.')
              }
              disabled={sending || recording || pendingKind === 'voice'}
              style={{ flex: 1, resize: 'none', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 14, background: 'var(--card)', color: 'var(--t1)' }}
            />
            <Btn
              variant="primary"
              onClick={submit}
              disabled={(!text && !pendingFile) || sending || recording}
            >
              <Send size={14} className="rtl-flip" style={{ marginInlineEnd: 6, verticalAlign: 'text-bottom' }} />
              {sending ? t('Sending…') : t('Send')}
            </Btn>
          </div>
        </div>
      ) : (
        <div style={{ borderTop: '1px solid var(--border)', padding: 12, fontSize: 13, color: 'var(--t4)' }}>
          {t('You can read this conversation but not reply.')}
        </div>
      )}
    </div>
  );
}

function StartChatModal({ open, onClose, onStarted }) {
  const { t } = useI18n();
  const [phone, setPhone] = useState('');
  const [text, setText] = useState('');
  const start = useMutation({
    mutationFn: () => startInboxConversation({ phone: phone.trim(), text: text.trim() }),
    onSuccess: (res) => {
      const conversation = res?.data?.conversation;
      toast.success(t('Conversation ready'));
      onStarted?.(conversation);
      setPhone('');
      setText('');
      onClose?.();
    },
    onError: (err) => {
      const code = err?.normalized?.code;
      const presentation = (ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR).presentation;
      if (presentation === 'toast' || presentation === 'modal' || presentation === 'banner') return;
      toast.error(err?.normalized?.message || err?.response?.data?.message || t('Could not start chat'));
    },
  });

  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(0,0,0,0.35)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: '100%', maxWidth: 420, background: 'var(--card)', borderRadius: 12,
          border: '1px solid var(--border)', padding: 16,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--t1)' }}>{t('Start chat by phone')}</div>
          <button type="button" onClick={onClose} aria-label={t('Close')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--t3)' }}>
            <X size={16} />
          </button>
        </div>
        <label style={{ display: 'block', fontSize: 12, color: 'var(--t3)', marginBottom: 4 }}>{t('Phone number')}</label>
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder={t('e.g. 01001234567 or +201001234567')}
          dir="ltr"
          style={{
            width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8,
            border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 14,
            background: 'var(--bg)', color: 'var(--t1)', marginBottom: 10,
          }}
        />
        <label style={{ display: 'block', fontSize: 12, color: 'var(--t3)', marginBottom: 4 }}>{t('First message (optional)')}</label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          maxLength={4000}
          dir="auto"
          placeholder={t('Say hello…')}
          style={{
            width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8,
            border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 14,
            background: 'var(--bg)', color: 'var(--t1)', marginBottom: 12, resize: 'vertical',
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Btn size="sm" variant="outline" onClick={onClose} disabled={start.isPending}>{t('Cancel')}</Btn>
          <Btn
            size="sm"
            variant="primary"
            disabled={!phone.trim() || start.isPending}
            onClick={() => start.mutate()}
          >
            {start.isPending ? t('Starting…') : t('Start chat')}
          </Btn>
        </div>
      </div>
    </div>
  );
}

export default function Inbox() {
  const { t } = useI18n();
  usePageTitle(t('Inbox'));
  const { user } = useAuth();
  const userId = user?._id || user?.id || null;
  const canReply = hasAccess(user, 'inbox_reply');
  const [status, setStatus] = useState('open');
  const [channelType, setChannelType] = useState('');
  const [assignee, setAssignee] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [startOpen, setStartOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);

  useEffect(() => {
    setSelectedId(null);
    setStartOpen(false);
    setClearOpen(false);
  }, [userId]);

  useInboxEvents({ enabled: Boolean(userId), userId });

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const params = useMemo(() => {
    const p = { status, limit: 50 };
    if (channelType) p.channelType = channelType;
    if (assignee) p.assignedTo = assignee;
    if (debouncedSearch) p.search = debouncedSearch;
    return p;
  }, [status, channelType, assignee, debouncedSearch]);

  const queryClient = useQueryClient();
  const listQuery = useQuery({
    queryKey: ['inbox', userId, 'conversations', params],
    queryFn: async () => (await getInboxConversations(params)).data,
    enabled: Boolean(userId),
    refetchInterval: LIST_POLL_MS,
    staleTime: 0,
  });
  const conversations = useMemo(() => {
    const rows = [...(listQuery.data?.conversations || [])];
    rows.sort((a, b) => {
      const tb = new Date(b.lastMessageAt || 0).getTime();
      const ta = new Date(a.lastMessageAt || 0).getTime();
      if (tb !== ta) return tb - ta;
      return String(b._id || '').localeCompare(String(a._id || ''));
    });
    return rows;
  }, [listQuery.data?.conversations]);
  const selected = conversations.find((c) => c._id === selectedId) || null;

  const resync = useMutation({
    mutationFn: () => resyncInboxChats(),
    onSuccess: async (res) => {
      const detail = res?.data?.channels?.[0] || res?.data;
      const requested = detail?.resync?.onDemandRequested;
      toast.success(
        typeof requested === 'number' && requested > 0
          ? t('Re-sync running — refreshing {count} recent threads from WhatsApp…', { count: requested })
          : t('Re-sync running — reconnecting WhatsApp for recent chat history…')
      );
      // Give Baileys a moment to deliver history chunks, then refresh the list twice.
      await queryClient.invalidateQueries({ queryKey: ['inbox', userId] });
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ['inbox', userId] }), 4000);
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ['inbox', userId] }), 12000);
    },
    onError: (err) => {
      const code = err?.normalized?.code;
      const presentation = (ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR).presentation;
      if (presentation === 'toast' || presentation === 'modal' || presentation === 'banner') return;
      toast.error(err?.normalized?.message || err?.response?.data?.message || t('Could not re-sync chats'));
    },
  });

  const clearChats = useMutation({
    mutationFn: () => clearInboxChats(),
    onSuccess: async () => {
      setClearOpen(false);
      setSelectedId(null);
      clearLocalAttachmentPreviews(userId);
      await queryClient.cancelQueries({ queryKey: ['inbox', userId] });
      queryClient.removeQueries({ queryKey: ['inbox', userId, 'messages'] });
      queryClient.setQueriesData({ queryKey: ['inbox', userId, 'conversations'] }, (old) => (
        old ? { ...old, conversations: [] } : { conversations: [] }
      ));
      await queryClient.invalidateQueries({ queryKey: ['inbox', userId] });
      toast.success(t('Loaded chats cleared'));
    },
    onError: (err) => {
      const code = err?.normalized?.code;
      const presentation = (ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR).presentation;
      if (presentation === 'toast' || presentation === 'modal' || presentation === 'banner') return;
      toast.error(err?.normalized?.message || err?.response?.data?.message || t('Could not clear chats'));
    },
  });

  return (
    <Layout>
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '16px 0' }}>
        <PageHeader walkthrough="inbox-header" title={t('Inbox')}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <ExportExcelButton
              resource="inbox-conversations"
              params={{
                status: status && status !== 'all' ? status : undefined,
                channelType: channelType && channelType !== 'all' ? channelType : undefined,
                assignedTo: assignee && assignee !== 'all' ? assignee : undefined,
                search: search || undefined,
              }}
            />
            {canReply && (
              <>
                <Btn size="sm" variant="primary" onClick={() => setStartOpen(true)}>
                  <Plus size={14} style={{ marginInlineEnd: 6, verticalAlign: 'text-bottom' }} />
                  {t('Start chat')}
                </Btn>
                <Btn
                  size="sm"
                  variant="outline"
                  disabled={resync.isPending || clearChats.isPending}
                  onClick={() => resync.mutate()}
                >
                  <RefreshCw size={14} style={{ marginInlineEnd: 6, verticalAlign: 'text-bottom' }} />
                  {resync.isPending ? t('Re-syncing…') : t('Re-sync chats')}
                </Btn>
                <Btn
                  size="sm"
                  variant="outline"
                  disabled={clearChats.isPending || resync.isPending}
                  onClick={() => setClearOpen(true)}
                >
                  <Trash2 size={14} style={{ marginInlineEnd: 6, verticalAlign: 'text-bottom' }} />
                  {clearChats.isPending ? t('Clearing…') : t('Clear chats')}
                </Btn>
              </>
            )}
            <Link to="/account/channels" style={{ fontSize: 13, fontWeight: 600 }}>{t('Connected channels')}</Link>
          </div>
        </PageHeader>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '8px 0 12px' }}>
          <FilterTabs options={translateOptions(STATUS_OPTIONS, t)} active={status} onChange={(v) => { setStatus(v); setSelectedId(null); }} />
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <FilterTabs options={translateOptions(CHANNEL_OPTIONS, t)} active={channelType} onChange={setChannelType} />
            <FilterTabs options={translateOptions(ASSIGNEE_OPTIONS, t)} active={assignee} onChange={setAssignee} />
            <SearchInput value={search} onChange={setSearch} placeholder={t('Search name or message…')} />
          </div>
        </div>

        <Card noPad>
          <div className="inbox-grid" data-walkthrough="inbox-board" style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 340px) 1fr', height: 'calc(100vh - 290px)', minHeight: 420 }}>
            <div
              className={selected ? 'inbox-list inbox-hide-mobile' : 'inbox-list'}
              style={{ borderInlineEnd: '1px solid var(--border)', overflowY: 'auto', minHeight: 0 }}
            >
              {listQuery.isLoading ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}><Spinner /></div>
              ) : conversations.length === 0 ? (
                <EmptyState icon={MessageSquare} message={t('No conversations')} sub={t('New WhatsApp messages appear here.')} />
              ) : (
                conversations.map((c) => (
                  <ConversationRow key={c._id} conversation={c} active={c._id === selectedId} onSelect={setSelectedId} />
                ))
              )}
            </div>
            <div className={selected ? 'inbox-thread' : 'inbox-thread inbox-hide-mobile'} style={{ minHeight: 0, minWidth: 0 }}>
              {selected ? (
                <Thread
                  key={`${userId || 'anon'}:${selected._id}`}
                  conversation={selected}
                  canReply={canReply}
                  currentUserId={userId}
                  onBack={() => setSelectedId(null)}
                />
              ) : (
                <EmptyState icon={MessageSquare} message={t('Select a conversation')} />
              )}
            </div>
          </div>
        </Card>
      </div>
      <StartChatModal
        open={startOpen}
        onClose={() => setStartOpen(false)}
        onStarted={(conversation) => {
          queryClient.invalidateQueries({ queryKey: ['inbox', userId, 'conversations'] });
          if (conversation?._id) setSelectedId(conversation._id);
        }}
      />
      <ConfirmDialog
        open={clearOpen}
        onClose={() => !clearChats.isPending && setClearOpen(false)}
        onConfirm={() => clearChats.mutate()}
        title={t('Clear loaded chats')}
        message={t('This will remove all loaded conversations and messages from your inbox. You can re-sync chats from WhatsApp at any time.')}
        confirmLabel={t('Clear chats')}
        danger
        loading={clearChats.isPending}
      />
      {/* i18n-ignore */}
      <style>{`
        @media (max-width: 800px) {
          .inbox-grid { grid-template-columns: 1fr !important; }
          .inbox-hide-mobile { display: none !important; }
        }
      `}</style>
    </Layout>
  );
}

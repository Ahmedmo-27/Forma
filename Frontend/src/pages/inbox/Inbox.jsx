import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ImagePlus, MessageSquare, RefreshCw, Send, X } from 'lucide-react';
import toast from 'react-hot-toast';
import Layout from '../../components/Layout';
import usePageTitle from '../../hooks/usePageTitle';
import { useAuth } from '../../context/AuthContext';
import { hasAccess } from '../../lib/access';
import { PageHeader, Card, Btn, Spinner, EmptyState, FilterTabs, SearchInput, Avatar, CAIRO_ZONE } from '../../components/ui';
import {
  getInboxConversations,
  getInboxMessages,
  sendInboxReply,
  sendInboxImageReply,
  updateInboxConversation,
  resyncInboxChats,
} from '../../api/endpoints';
import { fetchInboxMessageMediaBlobUrl } from '../../api/axios';

/** Survives poll/refetch so outbound image bubbles keep a preview without R2. */
const localAttachmentPreviews = new Map();

function rememberLocalPreview(messageId, index, blobUrl) {
  if (!messageId || !blobUrl) return;
  localAttachmentPreviews.set(`${messageId}:${index}`, blobUrl);
}

function localPreviewOf(messageId, index) {
  if (!messageId) return null;
  return localAttachmentPreviews.get(`${messageId}:${index}`) || null;
}

function attachmentPlayable(att, messageId, index) {
  return Boolean(
    att?.localUrl
    || localPreviewOf(messageId, index)
    || att?.media
    || att?.url === 'proxy'
    || att?.url === 'wa'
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

const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const LIST_POLL_MS = 10000;
const THREAD_POLL_MS = 5000;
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

function useInboxMediaSrc(message, att, index) {
  const remembered = localPreviewOf(message?._id, index);
  const [src, setSrc] = useState(att?.localUrl || remembered || null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const local = att?.localUrl || localPreviewOf(message?._id, index);
    if (local) {
      setSrc(local);
      setFailed(false);
      return undefined;
    }
    const playable = att?.media || att?.url === 'proxy' || att?.url === 'wa';
    if (!playable) {
      const thumb = thumbnailSrc(att);
      setSrc(thumb);
      setFailed(false);
      return undefined;
    }
    if (!message?._id || !message?.conversationId) {
      setSrc(thumbnailSrc(att));
      setFailed(false);
      return undefined;
    }
    let cancelled = false;
    let blobUrl = null;
    setFailed(false);
    fetchInboxMessageMediaBlobUrl(message.conversationId, message._id, index)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        blobUrl = url;
        setSrc(url);
      })
      .catch(() => {
        if (!cancelled) {
          setSrc(null);
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
      // Keep remembered outbound previews; only revoke proxied fetches.
      if (blobUrl && blobUrl !== localPreviewOf(message?._id, index)) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [att?.localUrl, att?.media, att?.url, message?._id, message?.conversationId, index]);
  return { src, failed };
}

function AttachmentBlock({ message, att, index, outbound }) {
  const { t } = useI18n();
  const { src, failed } = useInboxMediaSrc(message, att, index);
  const kind = att.type || 'attachment';
  const isAudio = kind === 'voice' || kind === 'audio';
  const isImage = kind === 'image' || kind === 'sticker';
  const isVideo = kind === 'video';
  const linkColor = outbound ? 'inherit' : 'var(--navy)';
  const playable = attachmentPlayable(att, message?._id, index);
  const mediaLike = isAudio || isImage || isVideo || kind === 'document';

  if (!playable) {
    if (kind === 'location') {
      return <span style={{ fontSize: 13, opacity: 0.85 }}>[{t('location')}]</span>;
    }
    if (mediaLike) {
      return (
        <span style={{ fontSize: 13, opacity: 0.85 }}>
          {t('Media unavailable — open WhatsApp on the phone or wait for a new message (old history may lack media keys)')}
        </span>
      );
    }
    return <span style={{ fontSize: 13, opacity: 0.85 }}>[{kind}]</span>;
  }
  if (failed) {
    return <span style={{ fontSize: 13, opacity: 0.85 }}>{t('Media unavailable — reconnect WhatsApp to play')}</span>;
  }
  if (!src) {
    return <span style={{ fontSize: 13, opacity: 0.75 }}>{t('Loading media…')}</span>;
  }
  if (isAudio) {
    return (
      <audio
        controls
        preload="metadata"
        src={src}
        style={{ display: 'block', width: '100%', maxWidth: 280, height: 36 }}
      >
        {t('Audio not supported')}
      </audio>
    );
  }
  if (isImage) {
    return (
      <a href={src} target="_blank" rel="noreferrer">
        <img
          src={src}
          alt={att.name || t('Attachment')}
          style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 8, display: 'block' }}
        />
      </a>
    );
  }
  if (isVideo) {
    return (
      <video
        controls
        preload="metadata"
        src={src}
        style={{ display: 'block', maxWidth: '100%', maxHeight: 320, borderRadius: 8 }}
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

function MessageBubble({ message }) {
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
          <div key={`${message._id}-${i}-${att.type || 'att'}`} style={{ marginTop: message.text || i > 0 ? 6 : 0 }}>
            <AttachmentBlock message={message} att={att} index={i} outbound={out} />
          </div>
        ))}
        <div style={{ fontSize: 10, opacity: 0.65, marginTop: 4, textAlign: 'end' }}>
          {out && message.sentBy?.name ? `${message.sentBy.name} · ` : ''}
          {message.timestamp ? fmtDateTime(message.timestamp, DATE_TIME_OPTIONS, 'en-US') : '—'}
          {out && message.status === 'failed' ? <> · {t('failed')}</> : ''}
        </div>
      </div>
    </div>
  );
}

function messageTailKey(messages) {
  const last = messages[messages.length - 1];
  if (!last) return '';
  return `${last._id}:${last.timestamp || ''}`;
}

function Thread({ conversation, canReply, currentUserId, onBack }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState(PAGE);
  const [draft, setDraft] = useState('');
  const [pendingImage, setPendingImage] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const fileInputRef = useRef(null);
  const bottomRef = useRef(null);
  const scrollerRef = useRef(null);
  const stickToBottom = useRef(true);
  const prevTailKey = useRef('');
  const forceScrollRef = useRef(true);
  const id = conversation._id;

  useEffect(() => {
    if (!pendingImage) {
      setPreviewUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(pendingImage);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingImage]);

  const messagesQuery = useQuery({
    queryKey: ['inbox', 'messages', id, limit],
    queryFn: async () => (await getInboxMessages(id, { limit })).data,
    refetchInterval: THREAD_POLL_MS,
    staleTime: 0,
    // Keep the open thread visible while "Load earlier" bumps the limit/query key.
    placeholderData: (previousData) => previousData,
  });
  const messages = messagesQuery.data?.messages || [];
  const tailKey = messageTailKey(messages);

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
    await queryClient.cancelQueries({ queryKey: ['inbox', 'conversations'] });
    await queryClient.cancelQueries({ queryKey: ['inbox', 'messages', id] });
    queryClient.invalidateQueries({ queryKey: ['inbox', 'conversations'] });
    queryClient.invalidateQueries({ queryKey: ['inbox', 'messages', id] });
  };

  const patch = useMutation({
    mutationFn: (data) => updateInboxConversation(id, data),
    onSuccess: () => { refreshAll(); },
  });
  const applySentMessage = async (message) => {
    setDraft('');
    setPendingImage(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    await queryClient.cancelQueries({ queryKey: ['inbox', 'messages', id] });
    await queryClient.cancelQueries({ queryKey: ['inbox', 'conversations'] });
    if (message?._id) {
      // Show the reply immediately; polling/invalidate then reconciles with the server page.
      queryClient.setQueryData(['inbox', 'messages', id, limit], (old) => {
        if (!old?.messages) {
          return { messages: [message], hasMore: false };
        }
        if (old.messages.some((row) => String(row._id) === String(message._id))) return old;
        return { ...old, messages: [...old.messages, message] };
      });
      const snippet = message.text
        || (message.attachments?.[0] ? `[${message.attachments[0].type || 'attachment'}]` : '');
      // Keep the conversation list snippet/order in sync before the next poll.
      queryClient.setQueriesData({ queryKey: ['inbox', 'conversations'] }, (old) => {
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
      // Keep a local preview across poll/refetch; we do not store outbound bytes in R2.
      if (message && pendingImage) {
        const localUrl = URL.createObjectURL(pendingImage);
        rememberLocalPreview(message._id, 0, localUrl);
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

  const sending = send.isPending || sendImage.isPending;

  const unread = conversation.unreadCount;
  const markRead = patch.mutate;
  useEffect(() => {
    if (unread > 0 && canReply) markRead({ markRead: true });
  // Clear unread once per opened thread or when new inbound arrives.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, unread, canReply]);

  const mine = conversation.assignedTo && String(conversation.assignedTo._id) === String(currentUserId);
  const text = draft.trim();

  const pickImage = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      toast.error(t('Choose a jpeg, png, or webp image.'));
      event.target.value = '';
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error(t('Image is too large. Maximum size is 2 MB.'));
      event.target.value = '';
      return;
    }
    setPendingImage(file);
  };

  const submit = () => {
    if (sending) return;
    if (pendingImage) {
      sendImage.mutate({ file: pendingImage, caption: text });
      return;
    }
    if (!text) return;
    send.mutate(text);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
        {onBack && (
          <button type="button" onClick={onBack} aria-label={t('Back to conversations')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: 'var(--t2)' }}>
            <ArrowLeft size={18} className="rtl-flip" />
          </button>
        )}
        <div style={{ flex: 1, minWidth: 140 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span dir="auto" style={{ fontSize: 15, fontWeight: 700, color: 'var(--t1)' }}>{contactLabel(conversation)}</span>
            <ChannelTag type={conversation.channelType} />
          </div>
          <div style={{ fontSize: 12, color: 'var(--t4)', marginTop: 2 }}>
            {conversation.memberId ? (
              <>{t('Member:')} <Link to={`/members/${conversation.memberId._id}`} style={{ fontWeight: 600 }}><bdi>{conversation.memberId.name}</bdi></Link></>
            ) : t('Not linked to a member')}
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
            {messages.map((m) => <MessageBubble key={m._id} message={m} />)}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {canReply ? (
        <div data-walkthrough="inbox-reply" style={{ borderTop: '1px solid var(--border)', padding: 10 }}>
          {pendingImage && previewUrl && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, padding: 8, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--card)' }}>
              <img src={previewUrl} alt={t('Selected image')} style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 6 }} />
              <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--t2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {pendingImage.name}
              </div>
              <button
                type="button"
                onClick={() => {
                  setPendingImage(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                disabled={sending}
                aria-label={t('Remove image')}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--t3)', padding: 4 }}
              >
                <X size={16} />
              </button>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept={IMAGE_ACCEPT}
              onChange={pickImage}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              disabled={sending}
              onClick={() => fileInputRef.current?.click()}
              aria-label={t('Attach image')}
              title={t('Attach image')}
              style={{
                flexShrink: 0, height: 40, width: 40, padding: 0, borderRadius: 8,
                border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--t2)',
                cursor: sending ? 'not-allowed' : 'pointer', opacity: sending ? 0.5 : 1,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <ImagePlus size={16} />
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
              placeholder={pendingImage
                ? t('Add an optional caption, then send.')
                : t('Write a reply. Enter sends, Shift+Enter adds a line.')}
              disabled={sending}
              style={{ flex: 1, resize: 'none', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', fontFamily: 'inherit', fontSize: 14, background: 'var(--card)', color: 'var(--t1)' }}
            />
            <Btn variant="primary" onClick={submit} disabled={(!text && !pendingImage) || sending}>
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

export default function Inbox() {
  const { t } = useI18n();
  usePageTitle(t('Inbox'));
  const { user } = useAuth();
  const canReply = hasAccess(user, 'inbox_reply');
  const [status, setStatus] = useState('open');
  const [channelType, setChannelType] = useState('');
  const [assignee, setAssignee] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);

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
    queryKey: ['inbox', 'conversations', params],
    queryFn: async () => (await getInboxConversations(params)).data,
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
      await queryClient.invalidateQueries({ queryKey: ['inbox'] });
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ['inbox'] }), 4000);
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ['inbox'] }), 12000);
    },
    onError: (err) => {
      const code = err?.normalized?.code;
      const presentation = (ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR).presentation;
      if (presentation === 'toast' || presentation === 'modal' || presentation === 'banner') return;
      toast.error(err?.normalized?.message || err?.response?.data?.message || t('Could not re-sync chats'));
    },
  });

  return (
    <Layout>
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '16px 0' }}>
        <PageHeader walkthrough="inbox-header" title={t('Inbox')}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {canReply && (
              <Btn
                size="sm"
                variant="outline"
                disabled={resync.isPending}
                onClick={() => resync.mutate()}
              >
                <RefreshCw size={14} style={{ marginInlineEnd: 6, verticalAlign: 'text-bottom' }} />
                {resync.isPending ? t('Re-syncing…') : t('Re-sync chats')}
              </Btn>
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
                  key={selected._id}
                  conversation={selected}
                  canReply={canReply}
                  currentUserId={user?._id}
                  onBack={() => setSelectedId(null)}
                />
              ) : (
                <EmptyState icon={MessageSquare} message={t('Select a conversation')} />
              )}
            </div>
          </div>
        </Card>
      </div>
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

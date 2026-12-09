/**
 * Pure per-user cache of local object URLs for outbound inbox media previews.
 * Survives list/thread query refetches within the same user session without
 * leaking across user switches or sign-out.
 */
const localAttachmentPreviews = new Map();

export function localAttachmentPreviewKey(userId, clientId) {
  return `${userId || 'anon'}:${clientId}`;
}

function resolveKey(keyOrUserId, clientId) {
  if (clientId !== undefined) {
    return localAttachmentPreviewKey(keyOrUserId, clientId);
  }
  return keyOrUserId ? String(keyOrUserId) : '';
}

function revokeObjectUrl(url) {
  if (typeof url === 'string' && url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore invalid or non-object URLs */
    }
  }
}

export function getLocalAttachmentPreview(keyOrUserId, clientId) {
  const key = resolveKey(keyOrUserId, clientId);
  if (!key) return null;
  return localAttachmentPreviews.get(key) || null;
}

export function setLocalAttachmentPreview(keyOrUserId, valueOrClientId, maybeValue) {
  const hasSeparateClientId = maybeValue !== undefined;
  const key = hasSeparateClientId
    ? localAttachmentPreviewKey(keyOrUserId, valueOrClientId)
    : (keyOrUserId ? String(keyOrUserId) : '');
  const value = hasSeparateClientId ? maybeValue : valueOrClientId;
  if (!key || !value) return;
  const existing = localAttachmentPreviews.get(key);
  if (existing && existing !== value) {
    revokeObjectUrl(existing);
  }
  localAttachmentPreviews.set(key, value);
}

export function clearLocalAttachmentPreviews(userId) {
  if (userId !== undefined) {
    const prefix = `${userId || 'anon'}:`;
    for (const [key, url] of localAttachmentPreviews.entries()) {
      if (key.startsWith(prefix)) {
        revokeObjectUrl(url);
        localAttachmentPreviews.delete(key);
      }
    }
    return;
  }
  for (const url of localAttachmentPreviews.values()) {
    revokeObjectUrl(url);
  }
  localAttachmentPreviews.clear();
}

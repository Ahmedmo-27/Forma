import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { inboxEventsUrl } from '../api/endpoints';
import { getTenantBearer } from '../lib/sessionBearer';

/**
 * Subscribe to inbox SSE and invalidate React Query caches on events.
 * Falls back silently if the stream drops; list/thread keep a light poll.
 */
export default function useInboxEvents({ enabled = true, userId = null } = {}) {
  const queryClient = useQueryClient();
  const esRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    if (!enabled || !userId) {
      abortRef.current?.abort();
      try {
        esRef.current?.close?.();
      } catch {
        /* ignore */
      }
      esRef.current = null;
      return undefined;
    }

    let closed = false;
    let retryTimer = null;
    let activeReader = null;
    let attempt = 0;

    const closeStream = () => {
      closed = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      abortRef.current?.abort();
      try {
        activeReader?.cancel?.().catch(() => {});
      } catch {
        /* ignore */
      }
      activeReader = null;
      try {
        esRef.current?.close?.();
      } catch {
        /* ignore */
      }
      esRef.current = null;
    };

    const invalidateFor = (payload) => {
      if (closed) return;
      const type = payload?.type;
      const conversationId = payload?.conversationId;
      if (type === 'status' && conversationId && payload?.messageId) {
        // Patch message status in open thread caches without a full refetch when possible.
        queryClient.setQueriesData({ queryKey: ['inbox', userId, 'messages', conversationId] }, (old) => {
          if (!old?.messages) return old;
          let changed = false;
          const messages = old.messages.map((row) => {
            if (String(row._id) !== String(payload.messageId)) return row;
            if (row.status === payload.status) return row;
            changed = true;
            return { ...row, status: payload.status };
          });
          return changed ? { ...old, messages } : old;
        });
      }
      queryClient.invalidateQueries({ queryKey: ['inbox', userId, 'conversations'] });
      if (conversationId) {
        queryClient.invalidateQueries({ queryKey: ['inbox', userId, 'messages', conversationId] });
      } else {
        queryClient.invalidateQueries({ queryKey: ['inbox', userId, 'messages'] });
      }
    };

    const connect = async () => {
      if (closed) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const headers = {
        Accept: 'text/event-stream',
      };
      const tenantSlug = localStorage.getItem('ff_tenant_slug');
      if (tenantSlug) headers['X-Tenant-Slug'] = tenantSlug;
      const locationId = localStorage.getItem('ff_location_id');
      if (locationId) headers['X-Location-Id'] = locationId;
      const bearer = getTenantBearer();
      if (bearer) headers.Authorization = `Bearer ${bearer}`;

      try {
        const res = await fetch(inboxEventsUrl(), {
          method: 'GET',
          headers,
          credentials: 'include',
          signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          closeStream();
          return;
        }
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }
        attempt = 0;
        const reader = res.body.getReader();
        activeReader = reader;
        const decoder = new TextDecoder();
        let buffer = '';
        while (!closed) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split('\n\n');
          buffer = chunks.pop() || '';
          for (const chunk of chunks) {
            const lines = chunk.split('\n');
            let eventName = 'message';
            const dataLines = [];
            for (const line of lines) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (eventName !== 'inbox' || !dataLines.length) continue;
            try {
              const payload = JSON.parse(dataLines.join('\n'));
              invalidateFor(payload);
            } catch {
              /* ignore malformed */
            }
          }
        }
      } catch (_err) {
        if (closed || controller.signal.aborted) return;
      } finally {
        activeReader = null;
      }

      if (closed) return;
      attempt += 1;
      const delay = Math.min(30000, 1500 * (2 ** Math.min(attempt, 4)));
      retryTimer = setTimeout(connect, delay);
    };

    connect();

    return () => {
      closeStream();
    };
  }, [enabled, userId, queryClient]);
}

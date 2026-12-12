import axios from "axios";
import toast from "react-hot-toast";
import { logRequest, logResponse, logError } from "./apiLogger";
import { normalizeError } from "./errorNormalizer";
import { emitErrorEvent } from "../lib/errorBus";
import { ERROR_MESSAGES } from "../lib/errorCatalog";
import { ensureAbsoluteOrigin, normalizeApiBaseURL } from "./axiosOrigin";
import { getTenantBearer } from "../lib/sessionBearer";
import { shouldEmitAuthErrorModal } from "../lib/authErrorGate";
import { isPlainRefusal } from "../lib/forbiddenMessage";

export { ensureAbsoluteOrigin, normalizeApiBaseURL };

const rawApiURL = import.meta.env.BACKEND_ORIGIN || import.meta.env.VITE_API_URL;
/** Dev uses Vite proxy (same origin) so httpOnly cookies work without Domain. */
export const apiBaseURL = import.meta.env.DEV ? "/api" : normalizeApiBaseURL(rawApiURL);

/** Server origin without /api — use for authenticated /uploads downloads. */
export const apiOrigin = import.meta.env.DEV ? "" : (apiBaseURL?.replace(/\/api$/, "") ?? "");

/**
 * Fetch a protected upload with the cookie session and return a blob URL.
 * Callers should revoke the URL when done (URL.revokeObjectURL).
 */
export async function fetchProtectedUploadBlobUrl(filename) {
  const name = String(filename).split(/[/\\]/).pop();
  const res = await api.get(`${apiOrigin}/uploads/${encodeURIComponent(name)}`, {
    responseType: "blob",
    skipGlobalError: true,
  });
  return URL.createObjectURL(res.data);
}

/** Cap parallel inbox media proxy calls so opening a voice-heavy thread cannot storm the API. */
const MEDIA_FETCH_CONCURRENCY = 2;
let mediaFetchActive = 0;
const mediaFetchWaiters = [];

function mediaAbortError() {
  const abortErr = new Error("Media fetch cancelled");
  abortErr.name = "CanceledError";
  abortErr.code = "ERR_CANCELED";
  return abortErr;
}

async function withMediaFetchSlot(fn, signal) {
  await new Promise((resolve, reject) => {
    const tryRun = () => {
      if (signal?.aborted) {
        reject(mediaAbortError());
        return;
      }
      if (mediaFetchActive < MEDIA_FETCH_CONCURRENCY) {
        mediaFetchActive += 1;
        resolve();
        return;
      }
      mediaFetchWaiters.push(tryRun);
    };
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          const idx = mediaFetchWaiters.indexOf(tryRun);
          if (idx >= 0) mediaFetchWaiters.splice(idx, 1);
          reject(mediaAbortError());
        },
        { once: true }
      );
    }
    tryRun();
  });
  try {
    return await fn();
  } finally {
    mediaFetchActive = Math.max(0, mediaFetchActive - 1);
    const next = mediaFetchWaiters.shift();
    if (next) next();
  }
}

/**
 * On-demand WhatsApp inbox media (proxied via Baileys — not cloud storage).
 * Forces a playable Blob type so Chrome will decode Opus/Ogg voice notes.
 */
export async function fetchInboxMessageMediaBlobUrl(conversationId, messageId, index, mimeHint, options = {}) {
  const signal = options?.signal;
  const fresh = Boolean(options?.fresh);
  return withMediaFetchSlot(async () => {
    if (signal?.aborted) throw mediaAbortError();
    let res;
    try {
      res = await api.get(
        `/inbox/conversations/${conversationId}/messages/${messageId}/media/${index}`,
        {
          responseType: "blob",
          skipGlobalError: true,
          // Match server media download + one reupload budget; fail soft in UI.
          timeout: 45000,
          signal,
          params: fresh ? { fresh: 1, _t: Date.now() } : undefined,
          headers: fresh ? { "X-Inbox-Media-Fresh": "1" } : undefined,
        }
      );
    } catch (err) {
      const data = err?.response?.data;
      if (data instanceof Blob) {
        try {
          const parsed = JSON.parse(await data.text());
          const mediaStatus = parsed?.mediaStatus || parsed?.details?.mediaStatus;
          let message = parsed?.message || "Media download failed";
          if (mediaStatus && !String(message).includes(String(mediaStatus))) {
            message = `${message} (CDN ${mediaStatus})`;
          }
          const error = new Error(message);
          error.normalized = {
            message,
            code: parsed?.code || err?.normalized?.code || "INBOX_MEDIA_FAILED",
            status: err?.response?.status,
            mediaStatus: mediaStatus || null,
          };
          throw error;
        } catch (inner) {
          if (inner?.normalized) throw inner;
        }
      }
      throw err;
    }
    const headerType = String(res.headers?.["content-type"] || "").trim();
    if (headerType.includes("application/json")) {
      try {
        const text = await res.data.text();
        const parsed = JSON.parse(text);
        throw new Error(parsed?.message || "Media proxy returned an error payload");
      } catch (inner) {
        if (inner?.message && !String(inner.message).includes("JSON")) throw inner;
        throw new Error("Media proxy returned an error payload", { cause: inner });
      }
    }
    // Prefer the server Content-Type (mp3 after transcode). Avoid codecs= on Blob.
    let type = headerType || mimeHint || res.data?.type || "application/octet-stream";
    type = String(type).split(";")[0].trim() || "application/octet-stream";
    const raw = res.data instanceof Blob ? await res.data.arrayBuffer() : res.data;
    const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw;
    if (!bytes?.byteLength && !bytes?.length) throw new Error("Empty media payload");
    // Reject JSON/HTML mistakenly labeled as audio.
    if (bytes.length >= 1 && (bytes[0] === 0x7b || bytes[0] === 0x3c)) {
      throw new Error("Media proxy returned a non-audio payload");
    }
    const blob = new Blob([bytes], { type });
    if (!blob.size) throw new Error("Empty media payload");
    return URL.createObjectURL(blob);
  }, signal);
}

const api = axios.create({
  baseURL: apiBaseURL,
  timeout: 15000,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  // Tenant scoping header (hint only — auth is cookie/Bearer)
  const tenantSlug = localStorage.getItem("ff_tenant_slug");
  if (tenantSlug) config.headers["X-Tenant-Slug"] = tenantSlug;

  // Branch / location scope (all | ObjectId)
  const locationId = localStorage.getItem("ff_location_id");
  if (locationId) config.headers["X-Location-Id"] = locationId;

  // Cross-site preview fallback when httpOnly cookies are blocked (Safari ITP)
  const bearer = getTenantBearer();
  if (bearer && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${bearer}`;
  }

  const reqId = `req_${crypto.randomUUID().slice(0, 8)}`;
  config.headers["X-Request-Id"] = reqId;
  logRequest(config);
  return config;
});

function isTimeoutError(err) {
  return (
    err?.code === "ECONNABORTED" ||
    err?.normalized?.code === "REQUEST_TIMEOUT" ||
    String(err?.message || "").toLowerCase().includes("timeout")
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isReadRequest(config) {
  const method = String(config?.method || "get").toLowerCase();
  return method === "get" || method === "head";
}

/** Prevent identical timeout/network toasts from stacking during poll storms. */
const lastToastAtByKey = new Map();
const TOAST_DEDUP_MS = 10000;

function emitDedupedToast(code, message) {
  const key = String(code || message || "toast");
  const now = Date.now();
  const last = lastToastAtByKey.get(key) || 0;
  if (now - last < TOAST_DEDUP_MS) return;
  lastToastAtByKey.set(key, now);
  toast.error(message, { id: key });
}

api.interceptors.response.use(
  (res) => {
    logResponse(res);
    return res;
  },
  async (err) => {
    const config = err.config;

    // One GET retry after deploy/cold-start timeouts (idempotent only).
    // Skip opt-out / media / elevated-timeout calls — those retry in the feature layer.
    if (
      config &&
      !config.__retried &&
      !config.skipGlobalError &&
      config.responseType !== "blob" &&
      String(config.method || "get").toLowerCase() === "get" &&
      isTimeoutError(err)
    ) {
      config.__retried = true;
      await sleep(1500);
      return api.request(config);
    }

    logError(err);
    const normalized = normalizeError(err);
    err.normalized = normalized;

    // Support opt-out of global error handling
    if (config?.skipGlobalError) {
      return Promise.reject(err);
    }

    const isLoginEndpoint = config?.url?.includes("/users/login");

    // Don't intercept login validation errors with modals
    if (isLoginEndpoint) {
      return Promise.reject(err);
    }

    const catalogMeta = ERROR_MESSAGES[normalized.code] || ERROR_MESSAGES.INTERNAL_ERROR;
    const presentation = catalogMeta.presentation;
    const isAuthCode = String(normalized.code || "").startsWith("AUTH_");

    // Plan/feature gates are handled by FeatureGate and nav — never a global modal.
    if (presentation === "silent") {
      return Promise.reject(err);
    }

    // Auth failures during login transition / on auth pages must not open System Error
    // beside a "Welcome back" toast.
    if (isAuthCode && !shouldEmitAuthErrorModal(normalized.code)) {
      return Promise.reject(err);
    }

    // A plain refusal on a read (a status check, a widget, a count) is not
    // something the person did: the feature that asked hides itself. Pop-ups
    // are for refused actions (save, send, delete). Suspension, maintenance,
    // impersonation and session codes keep their own handling.
    if (isPlainRefusal(normalized) && isReadRequest(config)) {
      return Promise.reject(err);
    }

    if (presentation === "modal" || normalized.status === 403 || normalized.status === 429 || normalized.status >= 500) {
      emitErrorEvent(normalized, { modal: true });
    } else if (presentation === "banner") {
      emitErrorEvent(normalized, { banner: true });
    } else if (presentation === "toast") {
      emitDedupedToast(normalized.code, normalized.message);
    }

    return Promise.reject(err);
  }
);

export default api;

/**
 * Stale deploy / missing hashed asset: old tab requests a chunk that 404s as HTML.
 * Includes Chrome/Safari MIME-type failures and Vite/Firefox dynamic-import variants.
 */
export function isChunkLoadError(error) {
  if (!error) return false;
  if (error.name === "ChunkLoadError") return true;
  const message = String(error.message || "");
  return (
    message.includes("Failed to fetch dynamically imported module")
    || message.includes("Importing a module script failed")
    || message.includes("error loading dynamically imported module")
    || message.includes("is not a valid JavaScript MIME type")
    || message.includes("Unable to preload CSS")
  );
}

const CHUNK_RELOAD_KEY = "forma:chunk-reload";
const CHUNK_RELOAD_GAP_MS = 60_000;

/** True when the page may auto-reload for a stale chunk: at most once a minute, so a broken asset cannot loop. */
export function claimChunkReload(now = Date.now()) {
  try {
    if (navigator.onLine === false) return false;
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0;
    if (now - last < CHUNK_RELOAD_GAP_MS) return false;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

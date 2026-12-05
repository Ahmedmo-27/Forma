/**
 * Stale deploy / missing hashed asset: old tab requests a chunk that 404s as HTML.
 * Includes Chrome/Safari MIME-type failures, Vite/Firefox dynamic-import variants,
 * and React.lazy reading `.default` from a failed module `_result` (FORMA-WEB-E).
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
    // Safari / React.lazy: failed chunk leaves `_result` undefined → `.default` throw
    || message.includes("_result.default")
    || message.includes("reading 'default'")
  );
}

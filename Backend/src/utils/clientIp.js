/**
 * Standardized and safe client IP extraction.
 * Inspects proxy headers (Cloudflare, X-Forwarded-For, X-Real-IP) and falls back to socket IP.
 * Preserves full IPv6 addresses while normalizing IPv4-mapped IPv6 (::ffff:x.x.x.x) and ::1.
 */
function normalizeIp(raw = "") {
  const cleaned = String(raw || "").trim();
  if (!cleaned) return "127.0.0.1";
  if (cleaned === "::1") return "127.0.0.1";
  if (cleaned.toLowerCase().startsWith("::ffff:")) {
    return cleaned.slice(7);
  }
  return cleaned;
}

function getClientIp(req) {
  if (!req) return "127.0.0.1";

  const cfIp = req.headers?.["cf-connecting-ip"];
  if (cfIp && typeof cfIp === "string") return normalizeIp(cfIp);

  const forwarded = req.headers?.["x-forwarded-for"];
  if (forwarded && typeof forwarded === "string") {
    const first = forwarded.split(",")[0].trim();
    if (first) return normalizeIp(first);
  }

  const realIp = req.headers?.["x-real-ip"];
  if (realIp && typeof realIp === "string") return normalizeIp(realIp);

  const raw = req.ip || req.socket?.remoteAddress || "";
  return normalizeIp(raw);
}

module.exports = { getClientIp, normalizeIp };

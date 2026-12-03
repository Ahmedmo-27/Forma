/**
 * Egypt-oriented phone normalization, matching Frontend/src/utils/whatsapp.jsx.
 * Stored numbers are often local (010…) and messages go out as 20…
 */
function toWhatsAppDigits(phone, defaultCountryCode = "20") {
    if (!phone || phone === "hidden") return null;
    let digits = String(phone).replace(/\D/g, "");
    if (!digits) return null;
    if (digits.startsWith("00")) digits = digits.slice(2);
    if (digits.startsWith("0")) digits = digits.slice(1);
    if (!digits) return null;
    const cc = String(defaultCountryCode || "20").replace(/\D/g, "");
    if (cc && !digits.startsWith(cc) && digits.length <= 11) digits = `${cc}${digits}`;
    if (digits.length < 8 || digits.length > 15) return null;
    return digits;
}

function toWhatsAppJid(phone, defaultCountryCode = "20") {
    const digits = toWhatsAppDigits(phone, defaultCountryCode);
    if (!digits) return null;
    return `${digits}@s.whatsapp.net`;
}

/**
 * Extract a real phone from a WhatsApp JID.
 * Must NOT treat `@lid` user ids as phones — LID local parts are long digit
 * strings and would otherwise be stored as fake numbers, so inbox replies go
 * to `digits@s.whatsapp.net` and appear "sent" while WhatsApp never delivers.
 */
function phoneFromJid(jid) {
    if (!jid) return null;
    const raw = String(jid);
    const at = raw.indexOf("@");
    if (at < 0) return null;
    const server = raw.slice(at + 1).toLowerCase();
    // Only PN servers carry a dialable number. LID / hosted LID are opaque ids.
    if (server !== "s.whatsapp.net" && server !== "c.us") return null;
    const user = raw.slice(0, at).split(":")[0];
    return /^\d{8,15}$/.test(user) ? user : null;
}

/**
 * Build the JID used for an inbox reply.
 * Prefer a stored full JID. Digit-only values that are long enough to be
 * mis-stored LID local-parts are addressed as `@lid`, not `@s.whatsapp.net`.
 * Does not call onWhatsApp — that USync check false-negatives real contacts.
 */
function resolveInboxSendJid(to) {
    const raw = String(to || "").trim();
    if (!raw) return null;
    if (raw.includes("@")) return raw;
    const digits = raw.replace(/\D/g, "");
    if (!digits) return null;
    // Bare LID local-parts are commonly 14–15+ digits and are not E.164 phones.
    if (digits.length >= 14) return `${digits}@lid`;
    const normalized = toWhatsAppDigits(raw);
    if (!normalized) return null;
    return `${normalized}@s.whatsapp.net`;
}

module.exports = {
    toWhatsAppDigits,
    toWhatsAppJid,
    phoneFromJid,
    resolveInboxSendJid,
};

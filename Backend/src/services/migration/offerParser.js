const { formatPackageDuration } = require("../../utils/packageDuration");

const DROPIN_RE = /\bdrop[\s-]?ins?\b/i;
const SHARE_RE = /\bshar(e|ing|ed)\b/i;
const FREEZE_RE = /(\d+)\s*(month|months|m|week|weeks|w)\s*freeze|\+\s*(\d+)\s*(month|months|m|week|weeks|w)\s*(?:freeze)?|freeze\s*(?:for\s*)?(\d+)\s*(month|months|m|week|weeks|w)/i;
const MONTHS_RE = /(\d+)\s*months?(?:\s*\+\s*(\d+)\s*weeks?)?/i;
const MONTH_SINGULAR_RE = /(\d+)\s*month(?:\s*\+\s*(\d+)\s*weeks?)?/i;
const YEAR_RE = /\b(\d+)\s*years?\b|\b1\s*year\b/i;
const SESSIONS_RE = /(\d+)\s*sessions?\b/i;
const PT_RE = /(\d+)\s*pt(?:\s*sessions?)?\b|\bpt\s*sessions?\s*(\d+)/i;
const DEPOSIT_RE = /\bdeposi(?:t|te)s?\b/i;
const AMOUNT_IN_TEXT_RE = /(?:for\s*|paid\s*)?(\d{3,6}(?:[.,]\d{1,2})?)/gi;

function unitToDays(n, unit) {
    const u = String(unit || "").toLowerCase();
    const count = Number(n) || 0;
    if (u.startsWith("w")) return count * 7;
    return count * 30;
}

function parseFreezeDays(text) {
    const m = String(text).match(FREEZE_RE);
    if (!m) return 0;
    if (m[1] && m[2]) return unitToDays(m[1], m[2]);
    if (m[3] && m[4]) return unitToDays(m[3], m[4]);
    if (m[5] && m[6]) return unitToDays(m[5], m[6]);
    return 0;
}

function parseDuration(text) {
    const raw = String(text);
    const year = raw.match(YEAR_RE);
    if (year) {
        const years = year[1] ? Number(year[1]) : 1;
        return { durationMonths: years * 12, extraWeeks: 0 };
    }
    const m = raw.match(MONTHS_RE) || raw.match(MONTH_SINGULAR_RE);
    if (!m) return { durationMonths: 0, extraWeeks: 0 };
    return {
        durationMonths: Number(m[1]) || 0,
        extraWeeks: Number(m[2]) || 0,
    };
}

function parseAmountHints(text) {
    const amounts = [];
    const re = new RegExp(AMOUNT_IN_TEXT_RE.source, "gi");
    let match;
    while ((match = re.exec(String(text))) !== null) {
        const n = Number(String(match[1]).replace(/,/g, ""));
        if (Number.isFinite(n) && n >= 50) amounts.push(n);
    }
    return amounts;
}

function detectPaymentMethod(text) {
    const s = String(text).toLowerCase();
    if (/\bvisa\b|\bcard\b|\bmastercard\b/.test(s)) return "card";
    if (/\binstapay\b|\bwallet\b|\bvodafone\b/.test(s)) return "wallet";
    if (/\bcash\b/.test(s)) return "cash";
    return null;
}

/**
 * Parse free-text offer cells from sales sheets into structured intents.
 */
function parseOfferText(rawOffer, amountColumn) {
    const text = String(rawOffer ?? "").trim();
    const amountFromCol = amountColumn != null && amountColumn !== ""
        ? Number(amountColumn)
        : null;
    const amountHint = Number.isFinite(amountFromCol) ? amountFromCol : null;

    if (!text) {
        return {
            kind: "unknown",
            confidence: "low",
            durationMonths: 0,
            extraWeeks: 0,
            freezeDays: 0,
            shared: false,
            sessionLimit: 0,
            ptSessions: 0,
            amountHint,
            paymentMethod: null,
            packageDuration: null,
            notes: "",
            raw: "",
        };
    }

    const lower = text.toLowerCase();
    const isDropin = DROPIN_RE.test(text);
    const isShare = SHARE_RE.test(text);
    const isDeposit = DEPOSIT_RE.test(text);
    const freezeDays = parseFreezeDays(text);
    const { durationMonths, extraWeeks } = parseDuration(text);
    const sessionMatch = text.match(SESSIONS_RE);
    const sessionLimit = sessionMatch ? Number(sessionMatch[1]) || 0 : 0;
    const ptMatch = text.match(PT_RE);
    const ptSessions = ptMatch ? Number(ptMatch[1] || ptMatch[2]) || 0 : 0;
    const paymentMethod = detectPaymentMethod(text);
    const inlineAmounts = parseAmountHints(text);
    const resolvedAmount = amountHint != null
        ? amountHint
        : (inlineAmounts.length ? inlineAmounts[inlineAmounts.length - 1] : null);

    let kind = "unknown";
    let confidence = "medium";

    // Pure / primary drop-in
    if (isDropin && !durationMonths && !sessionLimit) {
        kind = "dropin";
        confidence = "high";
    } else if (isDropin && (durationMonths || sessionLimit)) {
        // Combo: membership/session + dropin — prefer membership and note drop-in
        kind = durationMonths ? "membership" : (sessionLimit ? "session_pack" : "dropin");
        confidence = "medium";
    } else if (sessionLimit && !durationMonths) {
        kind = "session_pack";
        confidence = "high";
    } else if (durationMonths > 0) {
        kind = "membership";
        confidence = freezeDays || isShare || extraWeeks ? "high" : "high";
    } else if (isDeposit && !durationMonths) {
        kind = "deposit";
        confidence = "medium";
    } else if (resolvedAmount != null && resolvedAmount > 0 && text.length < 40) {
        // Ambiguous paid note
        kind = "unknown";
        confidence = "low";
    } else {
        kind = "unknown";
        confidence = "low";
    }

    const totalMonthsApprox = durationMonths + (extraWeeks ? Math.ceil(extraWeeks / 4) : 0);
    const packageDuration = totalMonthsApprox > 0
        ? formatPackageDuration(totalMonthsApprox)
        : (sessionLimit ? formatPackageDuration(Math.max(1, Math.ceil(sessionLimit / 12))) : null);

    return {
        kind,
        confidence,
        durationMonths: totalMonthsApprox || durationMonths,
        extraWeeks,
        freezeDays,
        shared: isShare,
        sessionLimit,
        ptSessions,
        amountHint: resolvedAmount,
        paymentMethod,
        packageDuration,
        hasDropInAddon: isDropin && kind !== "dropin",
        isDeposit,
        notes: text,
        raw: text,
        inlineAmounts,
    };
}

function packageKeyFromParsed(parsed) {
    if (!parsed || parsed.kind === "dropin" || parsed.kind === "unknown" || parsed.kind === "deposit") {
        return null;
    }
    const parts = [
        parsed.kind,
        parsed.packageDuration || `${parsed.durationMonths}m`,
        `freeze${parsed.freezeDays || 0}`,
        parsed.shared ? "share" : "solo",
        parsed.sessionLimit ? `sess${parsed.sessionLimit}` : "unlim",
        parsed.ptSessions ? `pt${parsed.ptSessions}` : "pt0",
        parsed.amountHint != null ? `p${parsed.amountHint}` : "p?",
    ];
    return parts.join("|");
}

function suggestPackageName(parsed) {
    if (!parsed) return "Imported package";
    if (parsed.kind === "session_pack" && parsed.sessionLimit) {
        return `${parsed.sessionLimit} sessions`;
    }
    const bits = [];
    if (parsed.packageDuration) bits.push(parsed.packageDuration);
    if (parsed.freezeDays) {
        const months = Math.round(parsed.freezeDays / 30);
        if (months >= 1) bits.push(`+ ${months} month freeze`);
        else bits.push(`+ ${parsed.freezeDays} day freeze`);
    }
    if (parsed.shared) bits.push("(share)");
    if (parsed.ptSessions) bits.push(`+ ${parsed.ptSessions} PT`);
    return bits.join(" ") || parsed.raw.slice(0, 60) || "Imported package";
}

module.exports = {
    parseOfferText,
    packageKeyFromParsed,
    suggestPackageName,
    parseFreezeDays,
    parseDuration,
};

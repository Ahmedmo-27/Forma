const { normalizePhone } = require("../../utils/identityUniqueness");

/**
 * Excel often stores Egyptian mobiles as numbers (1066604453) without the
 * leading 0. Recover a usable local form before canonicalizing.
 */
function recoverEgyptPhone(raw) {
    if (raw == null || raw === "") return "";
    if (raw instanceof Date) return "";

    let text = String(raw).trim();
    if (!text || text === "hidden") return "";

    // Scientific / float from Excel (e.g. 1.096638e+9)
    if (/^\d+(\.\d+)?e\+\d+$/i.test(text)) {
        const n = Number(text);
        if (Number.isFinite(n)) text = String(Math.round(n));
    }

    // Strip non-digits except leading +
    const hasPlus = text.startsWith("+");
    let digits = text.replace(/\D/g, "");
    if (!digits) return "";

    // 10-digit local starting with 1 → add leading 0 (01xxxxxxxxx)
    if (digits.length === 10 && digits.startsWith("1")) {
        digits = `0${digits}`;
    }

    // 11-digit starting with 1 without 0 → leave; 11 with 01 is fine
    if (digits.length === 11 && digits.startsWith("1") && !digits.startsWith("01")) {
        // unlikely EG; keep as-is
    }

    return hasPlus ? `+${digits}` : digits;
}

function normalizeMigrationPhone(raw) {
    const recovered = recoverEgyptPhone(raw);
    if (!recovered) return { raw: "", phoneKey: "", display: "" };
    const phoneKey = normalizePhone(recovered);
    return {
        raw: String(raw ?? "").trim(),
        phoneKey: phoneKey || "",
        display: recovered,
    };
}

function looksLikePhone(value) {
    const { phoneKey, display } = normalizeMigrationPhone(value);
    if (!phoneKey && !display) return false;
    const digits = String(display || phoneKey).replace(/\D/g, "");
    return digits.length >= 10 && digits.length <= 15;
}

module.exports = {
    recoverEgyptPhone,
    normalizeMigrationPhone,
    looksLikePhone,
};

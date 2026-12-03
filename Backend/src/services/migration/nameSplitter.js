/**
 * Shared-package rows often list multiple people with "-" or "/".
 * Avoid splitting ordinary compound Arabic/English names when there is no
 * clear multi-person cue (spaces on both sides of the delimiter, or "/").
 */
function splitSharedNames(rawName) {
    const text = String(rawName ?? "").trim().replace(/\s+/g, " ");
    if (!text) return { primary: "", others: [], all: [] };

    // Slash almost always means two people in these sheets (Mohamed/monzer)
    if (text.includes("/")) {
        const parts = text.split("/").map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
            return { primary: parts[0], others: parts.slice(1), all: parts };
        }
    }

    // "A - B" or "A - B - C" with spaces around dashes
    if (/\s[-–—]\s/.test(text)) {
        const parts = text.split(/\s[-–—]\s/).map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
            return { primary: parts[0], others: parts.slice(1), all: parts };
        }
    }

    // "Kinda -Morad" (space before dash only)
    if (/\s[-–—]/.test(text)) {
        const parts = text.split(/\s[-–—]/).map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2 && parts.every((p) => p.split(/\s+/).length >= 1)) {
            return { primary: parts[0], others: parts.slice(1), all: parts };
        }
    }

    return { primary: text, others: [], all: [text] };
}

module.exports = {
    splitSharedNames,
};

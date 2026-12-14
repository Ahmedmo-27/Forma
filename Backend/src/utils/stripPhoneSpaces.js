/**
 * Drop spaces inside a phone number: "0100 123 1258" -> "01001231258".
 * Only whitespace between two digits goes, so "0100 / 0111" separators stay.
 */
function stripPhoneSpaces(value) {
    if (typeof value !== "string") return value;
    return value.trim().replace(/(\d)\s+(?=\d)/g, "$1");
}

module.exports = { stripPhoneSpaces };

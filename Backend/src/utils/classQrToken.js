/**
 * Signed class check-in codes. Staff show one on a screen; a member scans it
 * with the app or the phone camera to check into that class. The code expires
 * quickly so a photo of it can't be used from home.
 */
const jwt = require("jsonwebtoken");

const CLASS_QR_TTL_SECONDS = 90;
const AUDIENCE = "forma-class-qr";

function secret() {
    if (!process.env.JWT_SECRET) throw new Error("Server misconfigured: JWT_SECRET is missing");
    return process.env.JWT_SECRET;
}

function signClassQrToken({ slotId, tenantId }) {
    return jwt.sign(
        { typ: "class-qr", slotId: String(slotId), tenantId: String(tenantId) },
        secret(),
        { audience: AUDIENCE, expiresIn: CLASS_QR_TTL_SECONDS }
    );
}

/** The class a code points at, or { error } when it's bad, expired or for another gym. */
function verifyClassQrToken(raw, tenantId) {
    // Accept the bare token or the URL the QR encodes (…/member?classCheckIn=<token>).
    let token = String(raw || "").trim();
    const match = token.match(/[?&](?:classCheckIn|t)=([^&#\s]+)/);
    if (match) token = decodeURIComponent(match[1]);
    if (!token) return { error: { status: 400, code: "CLASS_QR_INVALID", message: "This isn't a class check-in code" } };
    try {
        const decoded = jwt.verify(token, secret(), { audience: AUDIENCE });
        if (decoded.typ !== "class-qr" || !decoded.slotId) throw new Error("wrong type");
        if (String(decoded.tenantId) !== String(tenantId)) {
            return { error: { status: 400, code: "CLASS_QR_OTHER_GYM", message: "This code is for another gym" } };
        }
        return { slotId: String(decoded.slotId) };
    } catch (err) {
        if (err.name === "TokenExpiredError") {
            return { error: { status: 400, code: "CLASS_QR_EXPIRED", message: "This code has expired. Scan the code on the screen again." } };
        }
        return { error: { status: 400, code: "CLASS_QR_INVALID", message: "This isn't a class check-in code" } };
    }
}

module.exports = { CLASS_QR_TTL_SECONDS, signClassQrToken, verifyClassQrToken };

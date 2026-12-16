/**
 * Signed class check-in code: one permanent code per class (Session), whatever
 * days it runs. A member scans it with the app or the phone camera and the
 * server works out which scheduled class they mean. It never expires, so the
 * check-in window around each class is what limits it (see memberClassCheckIn).
 */
const jwt = require("jsonwebtoken");

const AUDIENCE = "forma-class-qr";

function secret() {
    if (!process.env.JWT_SECRET) throw new Error("Server misconfigured: JWT_SECRET is missing");
    return process.env.JWT_SECRET;
}

/** No timestamp in it, so a class always gets the very same code. */
function signClassQrToken({ sessionId, tenantId }) {
    return jwt.sign(
        { typ: "class-qr", sessionId: String(sessionId), tenantId: String(tenantId) },
        secret(),
        { audience: AUDIENCE, noTimestamp: true }
    );
}

/** The class a code points at, or { error } when it's bad or for another gym. */
function verifyClassQrToken(raw, tenantId) {
    // Accept the bare token or the URL the QR encodes (…/member?classCheckIn=<token>).
    let token = String(raw || "").trim();
    const match = token.match(/[?&](?:classCheckIn|t)=([^&#\s]+)/);
    if (match) token = decodeURIComponent(match[1]);
    if (!token) return { error: { status: 400, code: "CLASS_QR_INVALID", message: "This isn't a class check-in code" } };
    try {
        const decoded = jwt.verify(token, secret(), { audience: AUDIENCE });
        if (decoded.typ !== "class-qr" || !decoded.sessionId) throw new Error("wrong type");
        if (String(decoded.tenantId) !== String(tenantId)) {
            return { error: { status: 400, code: "CLASS_QR_OTHER_GYM", message: "This code is for another gym" } };
        }
        return { sessionId: String(decoded.sessionId) };
    } catch {
        return { error: { status: 400, code: "CLASS_QR_INVALID", message: "This isn't a class check-in code" } };
    }
}

module.exports = { signClassQrToken, verifyClassQrToken };

import { describe, it, expect, beforeAll } from "vitest";
import jwt from "jsonwebtoken";
import { signClassQrToken, verifyClassQrToken } from "../utils/classQrToken";

beforeAll(() => { process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret"; });

describe("class QR token", () => {
    it("round-trips the class for the same gym, bare or inside the QR URL", () => {
        const token = signClassQrToken({ sessionId: "class1", tenantId: "gymA" });
        expect(verifyClassQrToken(token, "gymA")).toEqual({ sessionId: "class1" });
        const url = `https://app.example.com/member?classCheckIn=${encodeURIComponent(token)}`;
        expect(verifyClassQrToken(url, "gymA")).toEqual({ sessionId: "class1" });
    });

    it("refuses a code from another gym", () => {
        const token = signClassQrToken({ sessionId: "class1", tenantId: "gymA" });
        expect(verifyClassQrToken(token, "gymB").error.code).toBe("CLASS_QR_OTHER_GYM");
    });

    it("gives a class the same code every time, and other classes a different one", async () => {
        const token = signClassQrToken({ sessionId: "class1", tenantId: "gymA" });
        await new Promise((r) => setTimeout(r, 1100));
        expect(signClassQrToken({ sessionId: "class1", tenantId: "gymA" })).toBe(token);
        expect(signClassQrToken({ sessionId: "class2", tenantId: "gymA" })).not.toBe(token);
    });

    it("refuses member IDs, other JWTs and forged codes", () => {
        expect(verifyClassQrToken("M123", "gymA").error.code).toBe("CLASS_QR_INVALID");
        expect(verifyClassQrToken("", "gymA").error.code).toBe("CLASS_QR_INVALID");
        const login = jwt.sign({ id: "m1", tenantId: "gymA" }, process.env.JWT_SECRET);
        expect(verifyClassQrToken(login, "gymA").error.code).toBe("CLASS_QR_INVALID");
        const forged = jwt.sign({ typ: "class-qr", sessionId: "s", tenantId: "gymA" }, "wrong", { audience: "forma-class-qr" });
        expect(verifyClassQrToken(forged, "gymA").error.code).toBe("CLASS_QR_INVALID");
    });
});

import { describe, it, expect, beforeAll, vi, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import { signClassQrToken, verifyClassQrToken, CLASS_QR_TTL_SECONDS } from "../utils/classQrToken";

beforeAll(() => { process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret"; });
afterEach(() => vi.useRealTimers());

describe("class QR token", () => {
    it("round-trips the slot for the same gym, bare or inside the QR URL", () => {
        const token = signClassQrToken({ slotId: "slot1", tenantId: "gymA" });
        expect(verifyClassQrToken(token, "gymA")).toEqual({ slotId: "slot1" });
        const url = `https://app.example.com/member?classCheckIn=${encodeURIComponent(token)}`;
        expect(verifyClassQrToken(url, "gymA")).toEqual({ slotId: "slot1" });
    });

    it("refuses a code from another gym", () => {
        const token = signClassQrToken({ slotId: "slot1", tenantId: "gymA" });
        expect(verifyClassQrToken(token, "gymB").error.code).toBe("CLASS_QR_OTHER_GYM");
    });

    it("refuses an expired code", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));
        const token = signClassQrToken({ slotId: "slot1", tenantId: "gymA" });
        vi.setSystemTime(new Date(Date.now() + (CLASS_QR_TTL_SECONDS + 5) * 1000));
        expect(verifyClassQrToken(token, "gymA").error.code).toBe("CLASS_QR_EXPIRED");
    });

    it("refuses member IDs, other JWTs and forged codes", () => {
        expect(verifyClassQrToken("M123", "gymA").error.code).toBe("CLASS_QR_INVALID");
        expect(verifyClassQrToken("", "gymA").error.code).toBe("CLASS_QR_INVALID");
        const login = jwt.sign({ id: "m1", tenantId: "gymA" }, process.env.JWT_SECRET);
        expect(verifyClassQrToken(login, "gymA").error.code).toBe("CLASS_QR_INVALID");
        const forged = jwt.sign({ typ: "class-qr", slotId: "s", tenantId: "gymA" }, "wrong", { audience: "forma-class-qr" });
        expect(verifyClassQrToken(forged, "gymA").error.code).toBe("CLASS_QR_INVALID");
    });
});

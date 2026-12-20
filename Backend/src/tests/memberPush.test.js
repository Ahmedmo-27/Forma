import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import mongoose from "mongoose";
import { createRequire } from "node:module";

// Same CommonJS instances the service uses, so the fake FCM client reaches it.
const require = createRequire(import.meta.url);
const MemberDevice = require("../models/MemberDevice");
const MemberPortalAccount = require("../models/MemberPortalAccount");
const { runWithTenant } = require("../context/tenantContext");
const { _setMessagingForTests, readServiceAccount } = require("../services/push/fcm");
const {
    MESSAGES,
    buildMessages,
    notifyMember,
    notifyMembers,
    registerMemberDevice,
    removeMemberDevice,
    orderParams,
    requestTypeLabel,
    DeviceError,
} = require("../services/push/memberPush");

const chain = (value) => {
    const q = { select: () => q, lean: () => q, exec: async () => value };
    return q;
};

// Nobody here has an app login, so nothing goes to News (memberNews.test.js covers it).
beforeEach(() => { vi.spyOn(MemberPortalAccount, "find").mockReturnValue(chain([])); });

afterEach(() => {
    vi.restoreAllMocks();
    _setMessagingForTests(undefined);
});

describe("push messages", () => {
    it("writes every event in English and Arabic with a section to open", () => {
        const params = {
            item: "Monthly",
            orderNo: "AO-00012",
            reason: "Amount is wrong.",
            requestType: requestTypeLabel("freeze"),
            note: "",
            minutes: 30,
        };
        for (const [kind, spec] of Object.entries(MESSAGES)) {
            expect(["orders", "bookings", "requests", "packages", "checkin", "schedule"]).toContain(spec.section);
            for (const locale of ["en", "ar"]) {
                const [title, body] = spec[locale](params);
                expect(title, `${kind}/${locale}`).toBeTruthy();
                expect(body, `${kind}/${locale}`).toBeTruthy();
                expect(body).not.toContain("undefined");
            }
        }
    });

    it("targets each device by FID in its own language", () => {
        const messages = buildMessages(
            "package_active",
            orderParams({ _id: "o1", orderNo: "AO-1", item: { name: "Gold" } }),
            [{ fid: "fid-en-1234567", locale: "en" }, { fid: "fid-ar-1234567", locale: "ar" }]
        );
        expect(messages[0]).toMatchObject({
            fid: "fid-en-1234567",
            notification: { title: "Your package is active", body: "Gold has been added to your account." },
            data: { kind: "package_active", section: "packages", orderId: "o1" },
            android: { notification: { channelId: "forma_updates" } },
        });
        expect(messages[1].notification.title).toBe("باقتك مفعّلة");
        // FCM data values must be strings.
        for (const v of Object.values(messages[0].data)) expect(typeof v).toBe("string");
    });

    it("falls back to English for an unknown locale", () => {
        const [m] = buildMessages("order_expired", { orderNo: "AO-9" }, [{ fid: "x".repeat(20), locale: "fr" }]);
        expect(m.notification.title).toBe("Order expired");
    });
});

describe("sending", () => {
    it("sends nothing when FCM is not configured", async () => {
        _setMessagingForTests(null);
        const find = vi.spyOn(MemberDevice, "find");
        const res = await notifyMember("m1", "order_expired", { orderNo: "AO-1" });
        expect(res).toEqual({ sent: 0, failed: 0, pruned: 0, devices: 0 });
        expect(find).not.toHaveBeenCalled();
    });

    it("sends to all of a member's phones and drops dead FIDs", async () => {
        const sendEach = vi.fn(async (batch) => ({
            responses: batch.map((m) =>
                m.fid === "dead-fid-123456"
                    ? { success: false, error: { code: "messaging/installation-id-not-registered" } }
                    : { success: true }
            ),
        }));
        _setMessagingForTests({ sendEach });
        vi.spyOn(MemberDevice, "find").mockReturnValue(
            chain([{ fid: "live-fid-123456", locale: "en" }, { fid: "dead-fid-123456", locale: "ar" }])
        );
        const deleteMany = vi.spyOn(MemberDevice, "deleteMany").mockReturnValue(chain({ deletedCount: 1 }));

        const res = await notifyMembers(["m1", "m1", null], "class_paid", { item: "Yoga", orderNo: "AO-2" });

        expect(res).toEqual({ sent: 1, failed: 1, pruned: 1, devices: 2 });
        expect(MemberDevice.find).toHaveBeenCalledWith({ member: { $in: ["m1"] } });
        expect(sendEach.mock.calls[0][0]).toHaveLength(2);
        expect(deleteMany).toHaveBeenCalledWith({ fid: { $in: ["dead-fid-123456"] } });
    });

    it("never throws when FCM fails", async () => {
        _setMessagingForTests({ sendEach: vi.fn(async () => { throw new Error("network down"); }) });
        vi.spyOn(MemberDevice, "find").mockReturnValue(chain([{ fid: "live-fid-123456", locale: "en" }]));
        await expect(notifyMember("m1", "order_cancelled", { orderNo: "AO-3" })).resolves.toMatchObject({ sent: 0 });
    });
});

describe("device registration", () => {
    it("upserts the phone for the member and removes it from other gyms", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        const upsert = vi.spyOn(MemberDevice, "findOneAndUpdate").mockReturnValue(chain({ _id: "d1" }));
        const deleteMany = vi.spyOn(MemberDevice, "deleteMany").mockReturnValue(chain({ deletedCount: 0 }));

        await runWithTenant({ tenantId: String(tenantId), tenantSlug: "gym" }, () =>
            registerMemberDevice({ memberId: "m1", fid: "abcdefghijklmnop", platform: "android", locale: "ar-EG" })
        );

        expect(upsert).toHaveBeenCalledWith(
            { fid: "abcdefghijklmnop" },
            { $set: expect.objectContaining({ member: "m1", platform: "android", locale: "ar" }) },
            expect.objectContaining({ upsert: true })
        );
        expect(deleteMany).toHaveBeenCalledWith({ fid: "abcdefghijklmnop", tenantId: { $ne: tenantId } });
    });

    it("rejects a missing FID or unknown platform", async () => {
        await expect(registerMemberDevice({ memberId: "m1", fid: "", platform: "android" })).rejects.toBeInstanceOf(DeviceError);
        await expect(registerMemberDevice({ memberId: "m1", fid: "abcdefghijklmnop", platform: "web" })).rejects.toBeInstanceOf(DeviceError);
    });

    it("removes only the signed-in member's phone", async () => {
        const del = vi.spyOn(MemberDevice, "deleteOne").mockReturnValue(chain({ deletedCount: 1 }));
        await removeMemberDevice({ memberId: "m1", fid: "abcdefghijklmnop" });
        expect(del).toHaveBeenCalledWith({ fid: "abcdefghijklmnop", member: "m1" });
    });
});

describe("service account", () => {
    const account = { project_id: "forma-app-member", client_email: "x@y.iam.gserviceaccount.com", private_key: "k" };

    it("reads raw JSON or base64", () => {
        expect(readServiceAccount(JSON.stringify(account)).project_id).toBe("forma-app-member");
        expect(readServiceAccount(Buffer.from(JSON.stringify(account)).toString("base64")).client_email).toBe(account.client_email);
        expect(readServiceAccount("")).toBeNull();
    });

    it("rejects an incomplete key", () => {
        expect(() => readServiceAccount(JSON.stringify({ project_id: "p" }))).toThrow(/client_email/);
        // Only the private key pasted in.
        expect(() => readServiceAccount("MIIEvAIBADANBgkqhkiG9w0BAQEFAASC")).toThrow(/whole service-account JSON/);
    });
});

import { describe, it, expect, vi, afterEach } from "vitest";
import mongoose from "mongoose";
import MemberOrder from "../models/MemberOrder";
import {
    submitPaymentProof,
    verifyPaymentProof,
    assertPaymentMode,
    orderView,
    OrderError,
} from "../services/memberApp/orders";
import { resolveMemberAppConfig, unentitledSwitches, memberAppEntitlements, instapayHasDestination } from "../services/memberApp/config";
import { memberAppSettingsSchema } from "../validation/schemas";

const oid = () => new mongoose.Types.ObjectId();
const HOUR = 60 * 60 * 1000;

function query(value) {
    const q = {
        select: vi.fn(() => q),
        lean: vi.fn(() => q),
        exec: vi.fn(() => Promise.resolve(value)),
        then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    };
    return q;
}

afterEach(() => vi.restoreAllMocks());

const KEYS = ["mobile_app", "app_purchases", "app_pay_at_gym", "app_pay_instapay"];
const tenantWith = (memberApp) => ({ settings: { memberApp }, tenantTypeId: { behavior: {} } });

describe("InstaPay switch", () => {
    const instapay = { enabled: true, ipa: "gym@instapay", accountName: "Gym LLC", proofWithinHours: 12 };

    it("offers InstaPay only when granted, switched on and given somewhere to send money", () => {
        const on = resolveMemberAppConfig(
            tenantWith({ modules: { purchases: true }, payments: { instapay } }),
            { features: KEYS }
        );
        expect(on.paymentModes).toEqual(["instapay"]);
        expect(on.modules.purchases).toBe(true);
        expect(on.instapay).toMatchObject({ ipa: "gym@instapay", accountName: "Gym LLC", mobile: null, proofWithinHours: 12 });

        const notGranted = resolveMemberAppConfig(
            tenantWith({ modules: { purchases: true }, payments: { instapay } }),
            { features: KEYS.filter((k) => k !== "app_pay_instapay") }
        );
        expect(notGranted.paymentModes).toEqual([]);
        expect(notGranted.instapay).toBeNull();

        const noDestination = resolveMemberAppConfig(
            tenantWith({ modules: { purchases: true }, payments: { instapay: { enabled: true } } }),
            { features: KEYS }
        );
        expect(noDestination.paymentModes).toEqual([]);
        expect(noDestination.modules.purchases).toBe(false);
    });

    it("lists both modes when the gym takes both", () => {
        const cfg = resolveMemberAppConfig(
            tenantWith({ modules: { purchases: true }, payments: { atGym: { enabled: true }, instapay } }),
            { features: KEYS }
        );
        expect(cfg.paymentModes).toEqual(["at_gym", "instapay"]);
    });

    it("knows what counts as a destination", () => {
        expect(instapayHasDestination({ ipa: " " })).toBe(false);
        expect(instapayHasDestination({ mobile: "01000000000" })).toBe(true);
        expect(instapayHasDestination({ paymentLink: "https://ipn.eg/S/gym" })).toBe(true);
    });

    it("refuses switching InstaPay on without the grant", () => {
        const ent = memberAppEntitlements(null, ["mobile_app"]);
        expect(unentitledSwitches({}, ent, { instapay: { enabled: true } })).toEqual(["app_pay_instapay"]);
    });

    it("validates the owner payload", () => {
        const ok = memberAppSettingsSchema.safeParse({
            payments: { instapay: { enabled: true, ipa: " gym@instapay ", mobile: "+20 100 000 0000", paymentLink: "https://ipn.eg/S/gym", proofWithinHours: 24 } },
        });
        expect(ok.success).toBe(true);
        expect(ok.data.payments.instapay.ipa).toBe("gym@instapay");
        expect(memberAppSettingsSchema.safeParse({ payments: { instapay: { paymentLink: "http://ipn.eg/x" } } }).success).toBe(false);
        expect(memberAppSettingsSchema.safeParse({ payments: { instapay: { mobile: "call me" } } }).success).toBe(false);
        expect(memberAppSettingsSchema.safeParse({ payments: { instapay: { proofWithinHours: 0 } } }).success).toBe(false);
        expect(memberAppSettingsSchema.safeParse({ payments: { instapay: { qr: "x" } } }).success).toBe(false);
    });

    it("refuses an order by a mode the gym does not take", () => {
        expect(() => assertPaymentMode({ modules: { purchases: true }, paymentModes: ["at_gym"] }, "instapay"))
            .toThrow(OrderError);
    });
});

describe("transfer screenshot", () => {
    const memberId = oid();
    const order = (over = {}) => ({
        _id: oid(),
        memberId,
        paymentMode: "instapay",
        status: "pending_payment",
        proof: { storageKey: null, uploads: 0 },
        ...over,
    });

    it("stores the file and waits for staff, with no expiry", async () => {
        const current = order();
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(current));
        const update = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...current, status: "awaiting_verification" }));
        const storeProof = vi.fn(async () => "pay-abc.png");

        const { order: saved, replacedKey } = await submitPaymentProof({ orderId: current._id, memberId, storeProof });

        expect(storeProof).toHaveBeenCalledOnce();
        expect(saved.status).toBe("awaiting_verification");
        expect(replacedKey).toBeNull();
        const [filter, change] = update.mock.calls[0];
        expect(filter).toMatchObject({ status: "pending_payment", memberId });
        expect(change.$set).toMatchObject({ status: "awaiting_verification", expiresAt: null, "proof.storageKey": "pay-abc.png" });
        expect(change.$inc).toEqual({ "proof.uploads": 1 });
    });

    it("hands back the old screenshot after a re-upload", async () => {
        const current = order({ proof: { storageKey: "pay-old.png", uploads: 1 }, rejectionReason: "Blurry" });
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(current));
        vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...current, status: "awaiting_verification" }));
        const { replacedKey } = await submitPaymentProof({ orderId: current._id, memberId, storeProof: async () => "pay-new.png" });
        expect(replacedKey).toBe("pay-old.png");
    });

    it("refuses before storing anything when the order takes no screenshot", async () => {
        const storeProof = vi.fn();
        for (const [over, code] of [
            [{ paymentMode: "at_gym" }, "PROOF_NOT_NEEDED"],
            [{ status: "awaiting_verification" }, "ORDER_NOT_AWAITING_PROOF"],
            [{ status: "paid" }, "ORDER_NOT_AWAITING_PROOF"],
            [{ proof: { storageKey: "pay-x.png", uploads: 5 } }, "PROOF_LIMIT_REACHED"],
        ]) {
            const current = order(over);
            vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(current));
            await expect(submitPaymentProof({ orderId: current._id, memberId, storeProof })).rejects.toMatchObject({ code });
        }
        expect(storeProof).not.toHaveBeenCalled();
    });

    it("returns the new file for clean-up when the order closed mid-upload", async () => {
        const current = order();
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(current));
        vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query(null));
        const res = await submitPaymentProof({ orderId: current._id, memberId, storeProof: async () => "pay-late.png" });
        expect(res).toEqual({ order: null, replacedKey: "pay-late.png" });
    });

    it("does not find another member's order", async () => {
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(null));
        await expect(submitPaymentProof({ orderId: oid(), memberId, storeProof: vi.fn() }))
            .rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    });
});

describe("staff check", () => {
    const now = new Date("2026-12-07T10:00:00Z");

    it("approving marks the order paid", async () => {
        const userId = oid();
        const update = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ status: "paid" }));
        await verifyPaymentProof({ orderId: oid(), decision: "approve", userId, now });
        const [filter, change] = update.mock.calls[0];
        expect(filter).toMatchObject({ paymentMode: "instapay", status: "awaiting_verification" });
        expect(change.$set).toMatchObject({ status: "paid", verifiedAt: now, verifiedBy: userId });
        expect(change.$push.history.status).toBe("paid");
    });

    it("rejecting needs a reason and reopens the upload with a new deadline", async () => {
        await expect(verifyPaymentProof({ orderId: oid(), decision: "reject", reason: " " }))
            .rejects.toMatchObject({ code: "REASON_REQUIRED" });

        const update = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ status: "pending_payment" }));
        await verifyPaymentProof({ orderId: oid(), decision: "reject", reason: "Amount does not match", proofWithinHours: 6, now });
        const change = update.mock.calls[0][1];
        expect(change.$set).toMatchObject({ status: "pending_payment", rejectionReason: "Amount does not match" });
        expect(change.$set.expiresAt.getTime()).toBe(now.getTime() + 6 * HOUR);
        expect(change.$push.history.status).toBe("rejected");
    });

    it("refuses an order that is no longer waiting for a check", async () => {
        vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query(null));
        await expect(verifyPaymentProof({ orderId: oid(), decision: "approve" }))
            .rejects.toMatchObject({ code: "ORDER_NOT_AWAITING_VERIFICATION", statusCode: 409 });
    });

    it("shows the member the reason and when the screenshot went in", () => {
        const at = new Date();
        const view = orderView({ _id: oid(), status: "pending_payment", amount: 900, rejectionReason: "Blurry", proof: { uploadedAt: at } });
        expect(view.rejectionReason).toBe("Blurry");
        expect(view.proofUploadedAt).toBe(at);
        expect(view).not.toHaveProperty("proof");
    });
});

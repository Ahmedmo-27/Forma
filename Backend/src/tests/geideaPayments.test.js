import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { createRequire } from "module";
import crypto from "crypto";

// Load through require so stubs reach the same module copies the services use.
const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const Tenant = require("../models/Tenant");
const MemberOrder = require("../models/MemberOrder");
const geidea = require("../services/memberApp/payments/geidea");
const enrol = require("../services/memberApp/enrolPackage");
const { runWithTenant } = require("../context/tenantContext");
const { encryptSecret, decryptSecret } = require("../utils/tenantCrypto");
const { onlineConfigured, providerCredentials, adapterFor, PaymentProviderError } = require("../services/memberApp/payments");
const { resolveMemberAppConfig } = require("../services/memberApp/config");
const { recordProviderEvent, refundOnlineOrder, referenceFor, startCheckout } = require("../services/memberApp/onlinePayments");
const { memberAppSettingsSchema } = require("../validation/schemas");
const { mergeOnline, settingsView } = require("../controllers/memberAppSettingsController");
const { receiveCallback, returnPage } = require("../controllers/paymentWebhookController");

const BASE = "https://geidea.mock";
const PUBLIC_KEY = "3448c010-87b1-41e7-9771-cac444268cfb";
const API_PASSWORD = "edfd5eee-fd1b-4932-9ee1-d6d9ba7599f0";
const credentials = { publicKey: PUBLIC_KEY, apiPassword: API_PASSWORD };
const KEYS = ["mobile_app", "app_purchases", "app_pay_at_gym", "app_pay_online"];

const oid = () => new mongoose.Types.ObjectId();
const inTenant = (fn) => runWithTenant({ tenantId: new mongoose.Types.ObjectId() }, fn);

function query(value) {
    const q = {
        select: vi.fn(() => q),
        lean: vi.fn(() => q),
        sort: vi.fn(() => q),
        exec: vi.fn(() => Promise.resolve(value)),
        then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    };
    return q;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let fetchMock;
beforeEach(() => {
    process.env.GEIDEA_BASE_URL = BASE;
    delete process.env.GEIDEA_HPP_URL;
    // No test may reach a real payment provider.
    fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in tests"));
});
afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.GEIDEA_BASE_URL;
});

const geideaKeys = (over = {}) => ({ publicKey: PUBLIC_KEY, apiPassword: encryptSecret(API_PASSWORD), ...over });
const tenantWith = (online) => ({
    _id: oid(),
    slug: "mind-space",
    ownerUserId: oid(),
    tenantTypeId: { behavior: {} },
    settings: { memberApp: { modules: { purchases: true }, payments: { online } } },
});

/** A paid Geidea order, as the callback and the order fetch carry it. */
function paidOrder(over = {}) {
    return {
        orderId: "a1b2c3d4-0000-4000-8000-000000000001",
        amount: 900,
        currency: "EGP",
        status: "Success",
        detailedStatus: "Paid",
        merchantReferenceId: `${oid()}-abc`,
        totalRefundedAmount: 0,
        paymentMethod: { maskedCardNumber: "512345******2346" },
        transactions: [
            { transactionId: "tx-auth", type: "Authentication", status: "Success" },
            {
                transactionId: "tx-pay-1",
                type: "Pay",
                status: "Success",
                paymentMethod: { maskedCardNumber: "512345******2346" },
                codes: { responseCode: "000", detailedResponseMessage: "The operation was successful" },
            },
        ],
        ...over,
    };
}

function signedCallback(order, timeStamp = "12/11/2026 10:00:00 AM", password = API_PASSWORD) {
    return { order, timeStamp, signature: geidea.signCallback({ publicKey: PUBLIC_KEY, order, timeStamp, apiPassword: password }) };
}

function resMock() {
    const res = { statusCode: 200, body: null, headers: {} };
    res.status = vi.fn((s) => { res.statusCode = s; return res; });
    res.json = vi.fn((b) => { res.body = b; return res; });
    res.set = vi.fn((k, v) => { res.headers[k] = v; return res; });
    res.type = vi.fn(() => res);
    res.send = vi.fn((b) => { res.body = b; return res; });
    return res;
}

describe("Geidea signatures", () => {
    it("signs a session as Geidea's samples do: HMAC-SHA256 of key, 2dp amount, currency, reference, time", () => {
        const sig = geidea.signSession({ publicKey: PUBLIC_KEY, amount: 1850, currency: "EGP", merchantReferenceId: "ref-1", timestamp: "2026/12/11 10:00:00", apiPassword: API_PASSWORD });
        const expected = crypto.createHmac("sha256", API_PASSWORD).update(`${PUBLIC_KEY}1850.00EGPref-12026/12/11 10:00:00`).digest("base64");
        expect(sig).toBe(expected);
    });

    it("signs a callback over amount, currency, order id, status, reference and time", () => {
        const order = paidOrder();
        const expected = crypto.createHmac("sha256", API_PASSWORD)
            .update(`${PUBLIC_KEY}900.00EGP${order.orderId}Success${order.merchantReferenceId}T1`)
            .digest("base64");
        expect(geidea.signCallback({ publicKey: PUBLIC_KEY, order, timeStamp: "T1", apiPassword: API_PASSWORD })).toBe(expected);
    });

    it("formats amounts and timestamps", () => {
        expect(geidea.amountText(19.9)).toBe("19.90");
        expect(geidea.timestampText(new Date("2026-02-03T04:05:06Z"))).toBe("2026/02/03 04:05:06");
    });
});

describe("Geidea checkout", () => {
    it("opens a v2 session with Basic auth and returns the hosted page", async () => {
        fetchMock.mockResolvedValue(json({ session: { id: "sess-123", orderId: null }, responseCode: "000", detailedResponseCode: "000" }));
        const reference = "675a0c0c0c0c0c0c0c0c0c0c-abc";
        const now = new Date("2026-12-11T10:00:00Z");

        const out = await geidea.createCheckout({
            credentials, amountCents: 90000, currency: "EGP", reference, itemName: "Gold",
            customer: { name: "Nour Hassan", phone: "01000000000", email: "n@example.com" },
            notificationUrl: "https://api.forma.test/api/webhooks/geidea/mind-space",
            redirectionUrl: "https://api.forma.test/api/webhooks/geidea/mind-space/return",
            now,
        });

        expect(out).toEqual({ checkoutId: "sess-123", checkoutUrl: "https://www.merchant.geidea.net/hpp/checkout/?sess-123", providerOrderId: null, reference });
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe(`${BASE}/payment-intent/api/v2/direct/session`);
        expect(init.headers.Authorization).toBe(`Basic ${Buffer.from(`${PUBLIC_KEY}:${API_PASSWORD}`).toString("base64")}`);
        const body = JSON.parse(init.body);
        expect(body).toMatchObject({
            amount: 900,
            currency: "EGP",
            merchantReferenceId: reference,
            timestamp: "2026/12/11 10:00:00",
            callbackUrl: "https://api.forma.test/api/webhooks/geidea/mind-space",
            returnUrl: "https://api.forma.test/api/webhooks/geidea/mind-space/return",
            paymentOperation: "Pay",
            customer: { firstName: "Nour", lastName: "Hassan", email: "n@example.com", phoneNumber: "01000000000" },
        });
        expect(body.signature).toBe(geidea.signSession({ publicKey: PUBLIC_KEY, amount: 900, currency: "EGP", merchantReferenceId: reference, timestamp: body.timestamp, apiPassword: API_PASSWORD }));
    });

    it("uses GEIDEA_HPP_URL when set", async () => {
        process.env.GEIDEA_HPP_URL = "https://hpp.sandbox.test/checkout/?";
        fetchMock.mockResolvedValue(json({ session: { id: "s1" }, responseCode: "000" }));
        const out = await geidea.createCheckout({ credentials, amountCents: 100, reference: "r", notificationUrl: "n", redirectionUrl: "r" });
        expect(out.checkoutUrl).toBe("https://hpp.sandbox.test/checkout/?s1");
    });

    it("explains refused keys and refused sessions", async () => {
        fetchMock.mockResolvedValueOnce(json({}, 401));
        await expect(geidea.createCheckout({ credentials, amountCents: 100, reference: "r" })).rejects.toMatchObject({ code: "GEIDEA_BAD_KEYS", statusCode: 400 });
        fetchMock.mockResolvedValueOnce(json({ responseCode: "100", responseMessage: "Invalid signature" }));
        const err = await geidea.createCheckout({ credentials, amountCents: 100, reference: "r" }).catch((e) => e);
        expect(err).toBeInstanceOf(PaymentProviderError);
        expect(err.message).toBe("Invalid signature");
        fetchMock.mockRejectedValueOnce(new Error("ECONNRESET"));
        await expect(geidea.createCheckout({ credentials, amountCents: 100, reference: "r" })).rejects.toMatchObject({ code: "GEIDEA_UNREACHABLE" });
    });

    it("starts the member's checkout through the gym's Geidea account", async () => {
        const tenant = tenantWith({ enabled: true, provider: "geidea", geidea: geideaKeys() });
        const member = { _id: oid(), name: "Nour Hassan", phones: "01000000000" };
        const order = { _id: oid(), memberId: member._id, paymentMode: "online", status: "pending_payment", kind: "package", amount: 900, orderNo: "AO-AAAAA", item: { name: "Gold" } };
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const update = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order }));
        fetchMock.mockResolvedValue(json({ session: { id: "sess-9" }, responseCode: "000" }));

        const result = await inTenant(() => startCheckout({ tenant, member, orderId: order._id, apiBase: "https://api.forma.test" }));

        expect(result.checkoutUrl).toContain("sess-9");
        expect(result.returnUrl).toBe("https://api.forma.test/api/webhooks/geidea/mind-space/return");
        expect(update.mock.calls[0][1].$set).toMatchObject({ "online.provider": "geidea", "online.checkoutId": "sess-9" });
    });
});

describe("Geidea callback", () => {
    it("accepts a correctly signed POST and reads it", async () => {
        const order = paidOrder();
        const parsed = await geidea.parseCallback({ method: "POST", body: signedCallback(order), query: {}, credentials });
        expect(parsed.valid).toBe(true);
        expect(parsed.event).toEqual({
            provider: "geidea",
            reference: order.merchantReferenceId,
            transactionId: "tx-pay-1",
            providerOrderId: order.orderId,
            success: true,
            pending: false,
            refunded: false,
            voided: false,
            isRefundTransaction: false,
            amountCents: 90000,
            currency: "EGP",
            cardLast4: "2346",
            message: "The operation was successful",
        });
    });

    it("refuses a changed amount, a wrong password or no signature", async () => {
        const body = signedCallback(paidOrder());
        const tampered = { ...body, order: { ...body.order, amount: 1 } };
        expect((await geidea.parseCallback({ method: "POST", body: tampered, credentials })).valid).toBe(false);
        expect((await geidea.parseCallback({ method: "POST", body: signedCallback(paidOrder(), "T", "wrong"), credentials })).valid).toBe(false);
        expect((await geidea.parseCallback({ method: "POST", body: { ...body, signature: undefined }, credentials })).valid).toBe(false);
        expect((await geidea.parseCallback({ method: "POST", body, credentials: { publicKey: PUBLIC_KEY } })).valid).toBe(false);
    });

    it("ignores a POST with no order in it", async () => {
        expect(await geidea.parseCallback({ method: "POST", body: { hello: 1 }, credentials })).toEqual({ valid: false, ignored: true });
    });

    it("reads declined, refunded and in-progress orders", () => {
        const declined = geidea.eventFromOrder(paidOrder({ status: "Failed", detailedStatus: "OrderFailed", transactions: [{ transactionId: "t", type: "Pay", status: "Failed", codes: { detailedResponseMessage: "Insufficient funds" } }] }));
        expect(declined).toMatchObject({ success: false, pending: false, message: "Insufficient funds" });
        const refunded = geidea.eventFromOrder(paidOrder({ detailedStatus: "Refunded", totalRefundedAmount: 900, transactions: [...paidOrder().transactions, { transactionId: "r1", type: "Refund", status: "Success" }] }));
        expect(refunded).toMatchObject({ success: false, refunded: true, isRefundTransaction: true });
        expect(geidea.eventFromOrder(paidOrder({ status: "InProgress", detailedStatus: "" }))).toMatchObject({ success: false, pending: true });
    });

    it("checks the browser return by reading the order back from Geidea", async () => {
        const order = paidOrder();
        fetchMock.mockResolvedValue(json({ order, responseCode: "000" }));
        const parsed = await geidea.parseCallback({ method: "GET", query: { orderId: order.orderId, responseCode: "000" }, credentials });
        expect(parsed.valid).toBe(true);
        expect(parsed.event).toMatchObject({ success: true, reference: order.merchantReferenceId, transactionId: "tx-pay-1" });
        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/pgw/api/v1/direct/order/${order.orderId}`);
        expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    });

    it("never trusts the return's own query and refuses odd order ids", async () => {
        expect(await geidea.parseCallback({ method: "GET", query: { responseCode: "000" }, credentials })).toEqual({ valid: false, ignored: true });
        expect(await geidea.parseCallback({ method: "GET", query: { orderId: "../../admin" }, credentials })).toEqual({ valid: false, ignored: true });
        expect(fetchMock).not.toHaveBeenCalled();
        fetchMock.mockResolvedValue(json({ responseCode: "404" }));
        expect((await geidea.parseCallback({ method: "GET", query: { orderId: "abc" }, credentials })).valid).toBe(false);
    });
});

describe("Geidea refund and connection test", () => {
    it("refunds by Geidea order id with Basic auth", async () => {
        fetchMock.mockResolvedValue(json({ responseCode: "000", order: { orderId: "o-1", transactions: [{ transactionId: "tx-pay-1", type: "Pay" }, { transactionId: "tx-ref-1", type: "Refund" }] } }));
        const out = await geidea.refund({ credentials, transactionId: "tx-pay-1", providerOrderId: "o-1", amountCents: 90000, currency: "EGP" });
        expect(out).toEqual({ refundTransactionId: "tx-ref-1" });
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe(`${BASE}/pgw/api/v1/direct/refund`);
        expect(JSON.parse(init.body)).toEqual({ orderId: "o-1", refundAmount: 900 });
        expect(init.headers.Authorization).toMatch(/^Basic /);
    });

    it("reports a refused refund", async () => {
        fetchMock.mockResolvedValue(json({ responseCode: "800", detailedResponseCode: "002", responseMessage: "Refund failed" }));
        await expect(geidea.refund({ credentials, providerOrderId: "o-1", amountCents: 100 })).rejects.toMatchObject({ code: "REFUND_REFUSED", statusCode: 409, message: "Refund failed" });
    });

    it("tests the keys with a 1 EGP session nobody pays", async () => {
        fetchMock.mockResolvedValue(json({ session: { id: "s" }, responseCode: "000" }));
        expect(await geidea.testConnection({ credentials, notificationUrl: "https://x/n", redirectionUrl: "https://x/r" })).toEqual({ mode: null });
        expect(JSON.parse(fetchMock.mock.calls[0][1].body).amount).toBe(1);
    });

    it("needs the public key and API password", () => {
        expect(geidea.credentialsReady(credentials)).toBe(true);
        expect(geidea.credentialsReady({ publicKey: PUBLIC_KEY })).toBe(false);
        expect(geidea.credentialsReady(null)).toBe(false);
    });
});

describe("Geidea settings", () => {
    it("is registered and resolves decrypted keys without Paymob fields", () => {
        expect(adapterFor("geidea")).toBe(geidea);
        const tenant = tenantWith({ enabled: true, provider: "geidea", geidea: geideaKeys() });
        const resolved = providerCredentials(tenant);
        expect(resolved.provider).toBe("geidea");
        expect(resolved.credentials).toEqual({ publicKey: PUBLIC_KEY, apiPassword: API_PASSWORD });
        expect(onlineConfigured(tenant)).toBe(true);
        expect(onlineConfigured(tenantWith({ enabled: true, provider: "geidea", geidea: geideaKeys({ apiPassword: "" }) }))).toBe(false);
        const config = resolveMemberAppConfig(tenant, { features: KEYS });
        expect(config.online).toEqual({ provider: "geidea" });
    });

    it("validates the owner payload", () => {
        expect(memberAppSettingsSchema.safeParse({ payments: { online: { enabled: true, provider: "geidea", geidea: { publicKey: PUBLIC_KEY, apiPassword: API_PASSWORD } } } }).success).toBe(true);
        expect(memberAppSettingsSchema.safeParse({ payments: { online: { geidea: { apiPassword: "has space" } } } }).success).toBe(false);
        expect(memberAppSettingsSchema.safeParse({ payments: { online: { geidea: { merchantKey: "x" } } } }).success).toBe(false);
    });

    it("encrypts the API password, keeps Paymob's keys and resets the check when switching", () => {
        const stored = {
            enabled: true,
            provider: "paymob",
            paymob: { secretKey: encryptSecret("egy_sk_test_1"), publicKey: "egy_pk_test_1", hmacSecret: encryptSecret("h"), integrationIds: [1] },
            verifiedAt: new Date(),
            verifiedMode: "test",
        };
        const merged = mergeOnline(stored, { provider: "geidea", geidea: { publicKey: PUBLIC_KEY, apiPassword: API_PASSWORD } });
        expect(merged.provider).toBe("geidea");
        expect(merged.geidea.publicKey).toBe(PUBLIC_KEY);
        expect(merged.geidea.apiPassword).not.toBe(API_PASSWORD);
        expect(decryptSecret(merged.geidea.apiPassword)).toBe(API_PASSWORD);
        expect(merged.paymob).toEqual(stored.paymob);
        expect(merged.verifiedAt).toBeNull();

        // An empty password keeps the saved one.
        const again = mergeOnline(merged, { geidea: { apiPassword: "" } });
        expect(again.geidea.apiPassword).toBe(merged.geidea.apiPassword);
    });

    it("never sends the API password back", () => {
        const view = settingsView(tenantWith({ enabled: true, provider: "geidea", geidea: geideaKeys() }));
        expect(view.payments.online.provider).toBe("geidea");
        expect(view.payments.online.geidea).toEqual({ publicKey: PUBLIC_KEY, apiPasswordSet: true, apiPasswordHint: `…${API_PASSWORD.slice(-4)}` });
        expect(JSON.stringify(view)).not.toContain(API_PASSWORD);
    });
});

describe("Geidea end to end through the webhook", () => {
    const tenant = tenantWith({ enabled: true, provider: "geidea", geidea: geideaKeys() });
    const pkgOrder = (over = {}) => ({
        _id: oid(), memberId: oid(), memberName: "Nour", orderNo: "AO-7K2Q9", kind: "package",
        paymentMode: "online", status: "pending_payment", amount: 900, item: { refId: oid(), name: "Gold" }, online: {}, ...over,
    });

    it("applies a signed callback: paid once, package on, Geidea order id kept for refunds", async () => {
        const order = pkgOrder();
        vi.spyOn(Tenant, "findOne").mockReturnValue(query(tenant));
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const claim = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order, status: "paid" }));
        vi.spyOn(enrol, "activatePaidPackageOrder").mockResolvedValue({ activated: true, order: { ...order, status: "fulfilled" }, member: { name: "Nour", status: "active" } });
        const geideaOrder = paidOrder({ merchantReferenceId: referenceFor(order) });

        const res = resMock();
        await receiveCallback({ params: { provider: "geidea", tenantSlug: "mind-space" }, body: signedCallback(geideaOrder), query: {}, ip: "1.2.3.4" }, res);

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({ received: true, outcome: "activated" });
        expect(claim.mock.calls[0][1].$set).toMatchObject({
            status: "paid",
            "online.provider": "geidea",
            "online.transactionId": "tx-pay-1",
            "online.providerOrderId": geideaOrder.orderId,
            "online.cardLast4": "2346",
        });
    });

    it("rejects a forged callback", async () => {
        vi.spyOn(Tenant, "findOne").mockReturnValue(query(tenant));
        const findOrder = vi.spyOn(MemberOrder, "findOne");
        const res = resMock();
        await receiveCallback({ params: { provider: "geidea", tenantSlug: "mind-space" }, body: signedCallback(paidOrder(), "T", "guess"), query: {} }, res);
        expect(res.statusCode).toBe(401);
        expect(findOrder).not.toHaveBeenCalled();
    });

    it("refuses Geidea callbacks for a gym that uses Paymob", async () => {
        vi.spyOn(Tenant, "findOne").mockReturnValue(query(tenantWith({ enabled: true, provider: "paymob", paymob: {} })));
        const res = resMock();
        await receiveCallback({ params: { provider: "geidea", tenantSlug: "mind-space" }, body: signedCallback(paidOrder()), query: {} }, res);
        expect(res.statusCode).toBe(404);
    });

    it("shows the member a success page after confirming the order with Geidea", async () => {
        const order = pkgOrder();
        const geideaOrder = paidOrder({ merchantReferenceId: referenceFor(order) });
        vi.spyOn(Tenant, "findOne").mockReturnValue(query(tenant));
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query(null));
        vi.spyOn(MemberOrder, "findById").mockReturnValue(query({ ...order, status: "fulfilled", online: { transactionId: "tx-pay-1" } }));
        fetchMock.mockResolvedValue(json({ order: geideaOrder, responseCode: "000" }));

        const res = resMock();
        await returnPage({ params: { provider: "geidea", tenantSlug: "mind-space" }, body: {}, query: { orderId: geideaOrder.orderId } }, res);

        expect(res.body).toContain("Payment received");
        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/pgw/api/v1/direct/order/${geideaOrder.orderId}`);
    });

    it("shows 'not completed' when Geidea cannot be reached", async () => {
        vi.spyOn(Tenant, "findOne").mockReturnValue(query(tenant));
        const res = resMock();
        await returnPage({ params: { provider: "geidea", tenantSlug: "mind-space" }, body: {}, query: { orderId: "abc" } }, res);
        expect(res.body).toContain("Payment not completed");
    });

    it("records the paid event and refunds through Geidea by order id", async () => {
        const order = pkgOrder({ status: "fulfilled", online: { provider: "geidea", transactionId: "tx-pay-1", providerOrderId: "o-77", amountCents: 90000 } });
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const updates = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order, status: "refunded" }));
        vi.spyOn(require("../models/Member"), "findById").mockResolvedValue(null);
        fetchMock.mockResolvedValue(json({ responseCode: "000", order: { orderId: "o-77", transactions: [{ transactionId: "tx-ref-9", type: "Refund" }] } }));

        const result = await inTenant(() => refundOnlineOrder({ tenant, orderId: order._id, userId: oid(), reason: "Moved" }));

        expect(result.status).toBe("refunded");
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ orderId: "o-77", refundAmount: 900 });
        expect(updates.mock.calls[1][1].$set).toMatchObject({ status: "refunded", "online.refundTransactionId": "tx-ref-9" });
    });

    it("names Geidea when a paid amount does not match", async () => {
        const order = pkgOrder();
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const claim = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order, status: "paid" }));
        const event = geidea.eventFromOrder(paidOrder({ amount: 10, merchantReferenceId: referenceFor(order) }));
        const result = await inTenant(() => recordProviderEvent({ tenant, event }));
        expect(result.outcome).toBe("paid_needs_check");
        expect(claim.mock.calls[0][1].$set.activationProblem).toContain("Check it in Geidea");
    });
});

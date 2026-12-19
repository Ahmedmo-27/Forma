import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { createRequire } from "module";

// Load through require so stubs reach the same module copies the services use.
const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const MemberOrder = require("../models/MemberOrder");
const Member = require("../models/Member");
const Package = require("../models/Package");
const SlotBooking = require("../models/SlotBooking");
const DropIn = require("../models/DropIn");
const PackageExceptionRequest = require("../models/PackageExceptionRequest");
const sequence = require("../utils/sequence");
const paymob = require("../services/memberApp/payments/paymob");
const enrol = require("../services/memberApp/enrolPackage");
const { runWithTenant } = require("../context/tenantContext");
const { encryptSecret } = require("../utils/tenantCrypto");
const { onlineConfigured, providerCredentials } = require("../services/memberApp/payments");
const { resolveMemberAppConfig, unentitledSwitches, memberAppEntitlements } = require("../services/memberApp/config");
const { recordProviderEvent, refundOnlineOrder, orderIdFromReference, referenceFor, startCheckout } = require("../services/memberApp/onlinePayments");
const { orderView } = require("../services/memberApp/orders");
const { dropInPaymentModes } = require("../services/memberApp/booking");
const { memberAppSettingsSchema } = require("../validation/schemas");

const inTenant = (fn) => runWithTenant({ tenantId: new mongoose.Types.ObjectId() }, fn);

// No test may reach a real payment provider.
beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in tests"));
});

const oid = () => new mongoose.Types.ObjectId();
const HMAC = "hmac-secret-123";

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

afterEach(() => vi.restoreAllMocks());

const KEYS = ["mobile_app", "app_purchases", "app_pay_at_gym", "app_pay_online"];
const paymobKeys = (over = {}) => ({
    secretKey: encryptSecret("egy_sk_test_abc123"),
    publicKey: "egy_pk_test_xyz",
    hmacSecret: encryptSecret(HMAC),
    integrationIds: [4567],
    ...over,
});
const tenantWith = (online, extra = {}) => ({
    _id: oid(),
    slug: "mind-space",
    ownerUserId: oid(),
    tenantTypeId: { behavior: {} },
    settings: { memberApp: { modules: { purchases: true }, payments: { online, ...extra } } },
});

/** A Paymob transaction object as the POST callback sends it. */
function transaction(over = {}) {
    return {
        id: 991122,
        amount_cents: 90000,
        created_at: "2026-12-07T10:00:00.000000",
        currency: "EGP",
        error_occured: false,
        has_parent_transaction: false,
        integration_id: 4567,
        is_3d_secure: true,
        is_auth: false,
        is_capture: false,
        is_refunded: false,
        is_standalone_payment: true,
        is_voided: false,
        order: { id: 5551, merchant_order_id: `${oid()}-abc` },
        owner: 77,
        pending: false,
        source_data: { pan: "512345xxxxxx2346", sub_type: "MasterCard", type: "card" },
        success: true,
        data: { message: "Approved" },
        ...over,
    };
}

describe("card payment settings", () => {
    it("offers card payments only when granted, switched on and fully keyed", () => {
        const on = resolveMemberAppConfig(tenantWith({ enabled: true, provider: "paymob", paymob: paymobKeys() }), { features: KEYS });
        expect(on.paymentModes).toEqual(["online"]);
        expect(on.online).toEqual({ provider: "paymob" });

        const noHmac = resolveMemberAppConfig(tenantWith({ enabled: true, paymob: paymobKeys({ hmacSecret: "" }) }), { features: KEYS });
        expect(noHmac.paymentModes).toEqual([]);
        expect(noHmac.online).toBeNull();

        const notGranted = resolveMemberAppConfig(
            tenantWith({ enabled: true, paymob: paymobKeys() }),
            { features: KEYS.filter((k) => k !== "app_pay_online") }
        );
        expect(notGranted.paymentModes).toEqual([]);
    });

    it("decrypts the gym's keys only on the server", () => {
        const tenant = tenantWith({ enabled: true, paymob: paymobKeys() });
        expect(onlineConfigured(tenant)).toBe(true);
        const { provider, credentials } = providerCredentials(tenant);
        expect(provider).toBe("paymob");
        expect(credentials).toMatchObject({ secretKey: "egy_sk_test_abc123", hmacSecret: HMAC, integrationIds: [4567] });
        // Stored values are not the plain keys.
        expect(tenant.settings.memberApp.payments.online.paymob.secretKey).not.toContain("egy_sk");
    });

    it("refuses switching card payments on without the grant", () => {
        const ent = memberAppEntitlements(null, ["mobile_app"]);
        expect(unentitledSwitches({}, ent, { online: { enabled: true } })).toEqual(["app_pay_online"]);
    });

    it("validates the owner payload and reads integration IDs typed with commas", () => {
        const ok = memberAppSettingsSchema.safeParse({
            payments: { online: { enabled: true, provider: "paymob", paymob: { secretKey: "egy_sk_test_1", publicKey: "egy_pk_test_1", hmacSecret: "ABC", integrationIds: "4567, 8910" } } },
        });
        expect(ok.success).toBe(true);
        expect(ok.data.payments.online.paymob.integrationIds).toEqual([4567, 8910]);
        expect(memberAppSettingsSchema.safeParse({ payments: { online: { provider: "stripe" } } }).success).toBe(false);
        expect(memberAppSettingsSchema.safeParse({ payments: { online: { paymob: { secretKey: "has space" } } } }).success).toBe(false);
        expect(memberAppSettingsSchema.safeParse({ payments: { online: { paymob: { integrationIds: "abc" } } } }).success).toBe(false);
    });

    it("lets class drop-ins be paid at the gym or by card, never by InstaPay", () => {
        expect(dropInPaymentModes({ modules: { purchases: true }, paymentModes: ["instapay", "online"] })).toEqual(["online"]);
        expect(dropInPaymentModes({ modules: { purchases: false }, paymentModes: ["online"] })).toEqual([]);
    });
});

describe("Paymob callback signature", () => {
    const credentials = { hmacSecret: HMAC };

    it("accepts a correctly signed transaction and reads it", () => {
        const obj = transaction();
        const hmac = paymob.signTransaction(obj, HMAC);
        const parsed = paymob.parseCallback({ method: "POST", body: { type: "TRANSACTION", obj }, query: { hmac }, credentials });
        expect(parsed.valid).toBe(true);
        expect(parsed.event).toMatchObject({
            provider: "paymob",
            reference: obj.order.merchant_order_id,
            transactionId: "991122",
            success: true,
            amountCents: 90000,
            currency: "EGP",
            cardLast4: "2346",
        });
    });

    it("refuses a changed amount or a wrong secret", () => {
        const obj = transaction();
        const hmac = paymob.signTransaction(obj, HMAC);
        const tampered = { ...obj, amount_cents: 100 };
        expect(paymob.parseCallback({ method: "POST", body: { obj: tampered }, query: { hmac }, credentials }).valid).toBe(false);
        expect(paymob.parseCallback({ method: "POST", body: { obj }, query: { hmac }, credentials: { hmacSecret: "other" } }).valid).toBe(false);
        expect(paymob.parseCallback({ method: "POST", body: { obj }, query: {}, credentials }).valid).toBe(false);
    });

    it("ignores callbacks that are not transactions", () => {
        expect(paymob.parseCallback({ method: "POST", body: { type: "TOKEN", obj: {} }, query: {}, credentials }).ignored).toBe(true);
    });

    it("verifies the browser return, whose dotted keys the sanitizer rewrote", () => {
        const obj = transaction();
        const hmac = paymob.signTransaction(obj, HMAC);
        const q = {
            id: "991122", amount_cents: "90000", created_at: obj.created_at, currency: "EGP",
            error_occured: "false", has_parent_transaction: "false", integration_id: "4567",
            is_3d_secure: "true", is_auth: "false", is_capture: "false", is_refunded: "false",
            is_standalone_payment: "true", is_voided: "false", order: "5551",
            merchant_order_id: obj.order.merchant_order_id, owner: "77", pending: "false",
            source_data_pan: "512345xxxxxx2346", source_data_sub_type: "MasterCard", source_data_type: "card",
            success: "true", hmac,
        };
        const parsed = paymob.parseCallback({ method: "GET", query: q, credentials });
        expect(parsed.valid).toBe(true);
        expect(parsed.event.success).toBe(true);
        expect(parsed.event.cardLast4).toBe("2346");
    });

    it("tells test and live keys apart", () => {
        expect(paymob.keyMode("egy_sk_test_123")).toBe("test");
        expect(paymob.keyMode("egy_pk_live_123")).toBe("live");
        expect(paymob.keyMode("nonsense")).toBeNull();
    });

    it("round-trips the order reference", () => {
        const order = { _id: oid() };
        expect(orderIdFromReference(referenceFor(order))).toBe(String(order._id));
        expect(orderIdFromReference("forma-test-123")).toBeNull();
    });
});

describe("checkout", () => {
    it("opens the gym's Paymob page and holds the order 30 minutes", async () => {
        const tenant = tenantWith({ enabled: true, paymob: paymobKeys() });
        const member = { _id: oid(), name: "Nour Hassan", phones: "01000000000" };
        const order = { _id: oid(), memberId: member._id, paymentMode: "online", status: "pending_payment", kind: "package", amount: 900, orderNo: "AO-AAAAA", item: { name: "Gold" } };
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const create = vi.spyOn(paymob, "createCheckout").mockResolvedValue({ checkoutId: "pi_1", checkoutUrl: "https://accept.paymob.com/unifiedcheckout/?x" });
        const update = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order }));
        const now = new Date("2026-12-07T10:00:00Z");

        const result = await inTenant(() => startCheckout({ tenant, member, orderId: order._id, apiBase: "https://api.forma.test", now }));

        expect(result.checkoutUrl).toContain("unifiedcheckout");
        expect(result.returnUrl).toBe("https://api.forma.test/api/webhooks/paymob/mind-space/return");
        const args = create.mock.calls[0][0];
        expect(args.amountCents).toBe(90000);
        expect(args.credentials.secretKey).toBe("egy_sk_test_abc123");
        expect(args.notificationUrl).toBe("https://api.forma.test/api/webhooks/paymob/mind-space");
        expect(orderIdFromReference(args.reference)).toBe(String(order._id));
        expect(update.mock.calls[0][1].$set.expiresAt).toEqual(new Date(now.getTime() + 30 * 60 * 1000));
    });

    it("refuses an order that is already paid", async () => {
        const tenant = tenantWith({ enabled: true, paymob: paymobKeys() });
        const member = { _id: oid() };
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query({ _id: oid(), paymentMode: "online", status: "fulfilled" }));
        await expect(startCheckout({ tenant, member, orderId: oid(), apiBase: "x" })).rejects.toMatchObject({ code: "ORDER_NOT_OPEN" });
    });
});

describe("payment callback", () => {
    const tenant = tenantWith({ enabled: true, paymob: paymobKeys() });
    const pkgOrder = (over = {}) => ({
        _id: oid(),
        memberId: oid(),
        memberName: "Nour",
        orderNo: "AO-7K2Q9",
        kind: "package",
        paymentMode: "online",
        status: "pending_payment",
        amount: 900,
        item: { refId: oid(), name: "Gold" },
        online: {},
        ...over,
    });
    const event = (order, over = {}) => ({
        provider: "paymob",
        reference: referenceFor(order),
        transactionId: "991122",
        success: true,
        pending: false,
        refunded: false,
        voided: false,
        isRefundTransaction: false,
        amountCents: 90000,
        currency: "EGP",
        cardLast4: "2346",
        ...over,
    });

    it("marks the order paid once and puts the package on", async () => {
        const order = pkgOrder();
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const claim = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order, status: "paid" }));
        const activate = vi.spyOn(enrol, "activatePaidPackageOrder").mockResolvedValue({
            activated: true,
            order: { ...order, status: "fulfilled" },
            member: { name: "Nour", status: "active" },
        });

        const result = await inTenant(() => recordProviderEvent({ tenant, event: event(order) }));

        expect(result.outcome).toBe("activated");
        const [filter, change] = claim.mock.calls[0];
        expect(filter).toMatchObject({ "online.transactionId": null });
        expect(filter.status.$in).toContain("pending_payment");
        expect(change.$set).toMatchObject({ status: "paid", "online.transactionId": "991122", "online.cardLast4": "2346", activationProblem: null });
        expect(activate.mock.calls[0][0].actorId).toBe(tenant.ownerUserId);
    });

    it("does nothing the second time the same payment is reported", async () => {
        const order = pkgOrder();
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query(null));
        vi.spyOn(MemberOrder, "findById").mockReturnValue(query({ ...order, status: "fulfilled", online: { transactionId: "991122" } }));
        const activate = vi.spyOn(enrol, "activatePaidPackageOrder");

        const result = await inTenant(() => recordProviderEvent({ tenant, event: event(order) }));

        expect(result.outcome).toBe("duplicate");
        expect(activate).not.toHaveBeenCalled();
    });

    it("keeps an underpaid order for reception instead of activating", async () => {
        const order = pkgOrder();
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const claim = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order, status: "paid" }));
        const activate = vi.spyOn(enrol, "activatePaidPackageOrder");

        const result = await inTenant(() => recordProviderEvent({ tenant, event: event(order, { amountCents: 100 }) }));

        expect(result.outcome).toBe("paid_needs_check");
        expect(claim.mock.calls[0][1].$set.activationProblem).toMatch(/Paid 1 EGP but the order is 900 EGP/);
        expect(activate).not.toHaveBeenCalled();
    });

    it("flags the order when the package cannot go on by itself", async () => {
        const order = pkgOrder();
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const update = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order, status: "paid" }));
        vi.spyOn(enrol, "activatePaidPackageOrder").mockResolvedValue({ activated: false, reason: "OVERLAP", message: "The member already has a package for these dates." });

        const result = await inTenant(() => recordProviderEvent({ tenant, event: event(order) }));

        expect(result.outcome).toBe("paid_needs_gym");
        expect(update.mock.calls[1][1].$set.activationProblem).toBe("The member already has a package for these dates.");
    });

    it("records a declined card so the member can try again", async () => {
        const order = pkgOrder();
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const update = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query(order));

        const result = await inTenant(() => recordProviderEvent({ tenant, event: event(order, { success: false, message: "Insufficient funds" }) }));

        expect(result.outcome).toBe("declined");
        expect(update.mock.calls[0][0]).toMatchObject({ status: "pending_payment" });
        expect(update.mock.calls[0][1].$set["online.lastFailure"]).toBe("Insufficient funds");
    });

    it("ignores an order that is not a card order", async () => {
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(null));
        expect((await inTenant(() => recordProviderEvent({ tenant, event: event({ _id: oid() }) }))).outcome).toBe("unknown_order");
    });

    it("confirms a class paid by card and records the drop-in sale", async () => {
        const bookingId = oid();
        const order = pkgOrder({ kind: "slot_drop_in", amount: 150, bookingId, item: { refId: oid(), slotId: oid(), locationId: oid(), name: "Yoga" } });
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order, status: "paid" }));
        vi.spyOn(SlotBooking, "findById").mockReturnValue(query({ _id: bookingId, active: true, locationId: oid(), slotId: order.item.slotId }));
        const confirm = vi.spyOn(SlotBooking, "updateOne").mockReturnValue(query({ modifiedCount: 1 }));
        const sale = vi.spyOn(DropIn, "create").mockResolvedValue({ _id: oid() });
        vi.spyOn(Member, "updateOne").mockReturnValue(query({}));
        const assignedSales = oid();
        vi.spyOn(Member, "findById").mockReturnValue(query({ assignedSales }));

        const result = await inTenant(() => recordProviderEvent({ tenant, event: event(order, { amountCents: 15000 }) }));

        expect(result.outcome).toBe("activated");
        expect(sale.mock.calls[0][0]).toMatchObject({ kind: "session", amount: 150, paymentMethod: "card", createdBy: tenant.ownerUserId, soldBy: assignedSales });
        expect(confirm.mock.calls[0][1]).toEqual({ $set: { status: "confirmed" } });
    });
});

describe("activating a package paid online", () => {
    function fakeMember(over = {}) {
        return {
            _id: oid(),
            name: "Nour",
            memberId: null,
            barcode: null,
            subscriptions: [],
            userlog: [],
            PT_sessions: 0,
            locationId: null,
            isBlocked: false,
            save: vi.fn(async function save() { return this; }),
            ...over,
        };
    }
    const basePkg = {
        _id: oid(),
        name: "Gold",
        price: 900,
        duration: "1 month",
        accessType: "unlimited",
        activityType: "gym",
        isActive: true,
        hasException: false,
        isShared: false,
        free_pt_sessions: 2,
        locationScope: "all",
        promotions: [],
    };

    it("sells the catalog package by card, starting now, with a member ID", async () => {
        const member = fakeMember();
        const actorId = oid();
        const order = { _id: oid(), memberId: member._id, orderNo: "AO-1", amount: 900, item: { refId: basePkg._id } };
        vi.spyOn(Member, "findById").mockResolvedValue(member);
        vi.spyOn(PackageExceptionRequest, "exists").mockResolvedValue(null);
        vi.spyOn(Package, "findById").mockResolvedValue(basePkg);
        vi.spyOn(sequence, "nextSubscriptionId").mockResolvedValue(501);
        vi.spyOn(sequence, "nextMemberId").mockResolvedValue(1234);
        const fulfil = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order, status: "fulfilled" }));
        const now = new Date("2026-12-07T10:00:00Z");

        const result = await inTenant(() => enrol.activatePaidPackageOrder({ order, actorId, now }));

        expect(result.activated).toBe(true);
        expect(member.memberId).toBe(1234);
        expect(member.barcode).toBeTruthy();
        expect(member.status).toBe("active");
        expect(member.PT_sessions).toBe(2);
        const sub = member.subscriptions[0];
        expect(sub).toMatchObject({ subscriptionId: 501, pricePaid: 900, createdBy: actorId, isRenewal: false });
        expect(sub.paymentPlan).toMatchObject({ mode: "full", status: "settled", amountPaidTotal: 900 });
        expect(sub.paymentPlan.payments[0].method).toBe("visa");
        expect(member.save).toHaveBeenCalledOnce();
        expect(fulfil.mock.calls[0][0]).toMatchObject({ status: "paid" });
        expect(fulfil.mock.calls[0][1].$set.status).toBe("fulfilled");
    });

    it("leaves a blocked member or a shared package to reception", async () => {
        const order = { _id: oid(), memberId: oid(), amount: 900, item: { refId: basePkg._id } };
        vi.spyOn(Member, "findById").mockResolvedValue(fakeMember({ isBlocked: true }));
        expect(await inTenant(() => enrol.activatePaidPackageOrder({ order, actorId: oid() }))).toMatchObject({ activated: false, reason: "MEMBER_BLOCKED" });

        vi.spyOn(Member, "findById").mockResolvedValue(fakeMember());
        vi.spyOn(PackageExceptionRequest, "exists").mockResolvedValue(null);
        vi.spyOn(Package, "findById").mockResolvedValue({ ...basePkg, isShared: true });
        expect(await inTenant(() => enrol.activatePaidPackageOrder({ order, actorId: oid() }))).toMatchObject({ activated: false, reason: "SHARED_PACKAGE" });
    });

    it("waits for a pending approval", async () => {
        const order = { _id: oid(), memberId: oid(), amount: 900, item: { refId: basePkg._id } };
        vi.spyOn(Member, "findById").mockResolvedValue(fakeMember());
        vi.spyOn(PackageExceptionRequest, "exists").mockResolvedValue({ _id: oid() });
        expect(await inTenant(() => enrol.activatePaidPackageOrder({ order, actorId: oid() }))).toMatchObject({ activated: false, reason: "PENDING_APPROVAL" });
    });
});

describe("refund", () => {
    const tenant = tenantWith({ enabled: true, paymob: paymobKeys() });
    const paidOrder = (over = {}) => ({
        _id: oid(),
        memberId: oid(),
        orderNo: "AO-9",
        kind: "package",
        paymentMode: "online",
        status: "fulfilled",
        amount: 900,
        fulfilledSubscriptionId: oid(),
        item: { name: "Gold" },
        online: { provider: "paymob", transactionId: "991122", amountCents: 90000 },
        ...over,
    });

    it("refunds in full through Paymob, then closes the package", async () => {
        const order = paidOrder();
        const userId = oid();
        const sub = { _id: order.fulfilledSubscriptionId, pricePaid: 900, endDate: new Date("2027-01-07"), packageSnapshot: { name: "Gold", free_pt_sessions: 2 } };
        const member = { _id: order.memberId, subscriptions: [sub], userlog: [], PT_sessions: 3, markModified: vi.fn(), save: vi.fn() };
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        const updates = vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query({ ...order, status: "refunded" }));
        const refund = vi.spyOn(paymob, "refund").mockResolvedValue({ refundTransactionId: "R-1" });
        vi.spyOn(Member, "findById").mockResolvedValue(member);
        const now = new Date("2026-12-08T10:00:00Z");

        const result = await inTenant(() => refundOnlineOrder({ tenant, orderId: order._id, userId, reason: "Moved away", now }));

        expect(result.status).toBe("refunded");
        expect(refund.mock.calls[0][0]).toMatchObject({ transactionId: "991122", amountCents: 90000 });
        expect(updates.mock.calls[0][0]).toMatchObject({ "online.refundStartedAt": null });
        expect(updates.mock.calls[1][1].$set).toMatchObject({ status: "refunded", "online.refundTransactionId": "R-1", "online.refundReason": "Moved away" });
        expect(sub).toMatchObject({ refunded: true, refundAmount: 900, subscriptionStatus: "cancelled", cancelled: true });
        expect(sub.endDate).toEqual(now);
        expect(member.PT_sessions).toBe(1);
        expect(member.save).toHaveBeenCalledOnce();
    });

    it("puts the claim back when Paymob refuses", async () => {
        const order = paidOrder();
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query(order));
        vi.spyOn(paymob, "refund").mockRejectedValue(new paymob.PaymobError("No", { status: 409, code: "REFUND_REFUSED" }));
        const release = vi.spyOn(MemberOrder, "updateOne").mockReturnValue(query({}));

        await expect(refundOnlineOrder({ tenant, orderId: order._id, userId: oid() })).rejects.toMatchObject({ code: "REFUND_REFUSED" });
        expect(release.mock.calls[0][1]).toEqual({ $set: { "online.refundStartedAt": null } });
    });

    it("never refunds twice", async () => {
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(paidOrder()));
        vi.spyOn(MemberOrder, "findOneAndUpdate").mockReturnValue(query(null));
        const refund = vi.spyOn(paymob, "refund");
        await expect(refundOnlineOrder({ tenant, orderId: oid(), userId: oid() })).rejects.toMatchObject({ code: "REFUND_IN_PROGRESS" });
        expect(refund).not.toHaveBeenCalled();
    });

    it("refuses a class the member already attended", async () => {
        const order = paidOrder({ kind: "slot_drop_in", bookingId: oid() });
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(order));
        vi.spyOn(SlotBooking, "findById").mockReturnValue(query({ status: "attended" }));
        await expect(refundOnlineOrder({ tenant, orderId: order._id, userId: oid() })).rejects.toMatchObject({ code: "ORDER_ALREADY_USED" });
    });

    it("refuses an unpaid order", async () => {
        vi.spyOn(MemberOrder, "findOne").mockReturnValue(query(paidOrder({ status: "pending_payment", online: {} })));
        await expect(refundOnlineOrder({ tenant, orderId: oid(), userId: oid() })).rejects.toMatchObject({ code: "ORDER_NOT_REFUNDABLE" });
    });
});

describe("member view of a card order", () => {
    it("shows the card, a failure and whether the gym must finish it", () => {
        const view = orderView({
            _id: oid(), orderNo: "AO-1", kind: "package", status: "paid", paymentMode: "online", amount: 900, item: { name: "Gold" },
            online: { paidAt: new Date(), cardLast4: "2346", lastFailure: null }, activationProblem: "Overlap",
        });
        expect(view.online).toMatchObject({ cardLast4: "2346", needsGym: true });
        expect(orderView({ _id: oid(), paymentMode: "at_gym", item: {} }).online).toBeNull();
    });
});

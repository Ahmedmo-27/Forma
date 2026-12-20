/**
 * Push notifications to member app phones (FCM).
 *
 * Registration: the app sends its Firebase Installation ID (FID) after sign-in
 * and on every launch (registerMemberDevice), and removes it before sign-out.
 *
 * Sending: memberApp services call notifyMember / notifyMembers after a change
 * the member should hear about. Sends are fire-and-forget: they never throw and
 * never hold up the request, the webhook or the job that triggered them. They
 * must run inside the gym's tenant context, like the service that calls them.
 *
 * Every notification is also kept in the member's News (memberNews.js), before it
 * is sent and whether or not they have a phone registered.
 *
 * Each message carries `data.section`, the app tab a tap opens: an inner
 * My activity tab ("orders", "bookings", "requests", "packages").
 */
const mongoose = require("mongoose");
const MemberDevice = require("../../models/MemberDevice");
const { getTenantId, runAsPlatform } = require("../../context/tenantContext");
const logger = require("../../utils/logger");
const { getMessaging } = require("./fcm");
const { saveNews } = require("./memberNews");

const LOCALES = ["en", "ar"];
const DEAD_FID_CODES = new Set([
    "messaging/installation-id-not-registered",
    "messaging/registration-token-not-registered",
    "messaging/invalid-argument",
]);

const REQUEST_TYPE = {
    freeze: { en: "freeze", ar: "التجميد" },
    pt_session: { en: "PT session", ar: "جلسة التدريب الشخصي" },
};

/**
 * What each event says, per language. `section` is where a tap lands.
 * Params: item (package or class name), orderNo, reason, requestType, note.
 */
const MESSAGES = {
    instapay_approved: {
        section: "orders",
        en: (p) => ["Payment confirmed", `Your InstaPay transfer for ${p.item} (${p.orderNo}) was confirmed.`],
        ar: (p) => ["تم تأكيد الدفع", `تم تأكيد تحويل إنستاباي لـ ${p.item} (${p.orderNo}).`],
    },
    instapay_rejected: {
        section: "orders",
        en: (p) => ["Transfer screenshot not accepted", `${p.reason} Upload a new screenshot for ${p.orderNo}.`],
        ar: (p) => ["لم يتم قبول صورة التحويل", `${p.reason} ارفع صورة جديدة للطلب ${p.orderNo}.`],
    },
    package_active: {
        section: "packages",
        en: (p) => ["Your package is active", `${p.item} has been added to your account.`],
        ar: (p) => ["باقتك مفعّلة", `تمت إضافة ${p.item} إلى حسابك.`],
    },
    class_paid: {
        section: "bookings",
        en: (p) => ["Class booked", `${p.item} is booked and paid.`],
        ar: (p) => ["تم حجز الحصة", `تم حجز ${p.item} ودفعها.`],
    },
    order_cancelled: {
        section: "orders",
        en: (p) => ["Order cancelled", `The gym cancelled order ${p.orderNo}.`],
        ar: (p) => ["تم إلغاء الطلب", `ألغت الصالة الطلب ${p.orderNo}.`],
    },
    order_expired: {
        section: "orders",
        en: (p) => ["Order expired", `Order ${p.orderNo} expired before it was paid.`],
        ar: (p) => ["انتهت صلاحية الطلب", `انتهت صلاحية الطلب ${p.orderNo} قبل الدفع.`],
    },
    order_refunded: {
        section: "orders",
        en: (p) => ["Refund sent", `${p.item} (${p.orderNo}) was refunded to your card.`],
        ar: (p) => ["تم استرداد المبلغ", `تم استرداد ${p.item} (${p.orderNo}) إلى بطاقتك.`],
    },
    request_approved: {
        section: "requests",
        en: (p) => ["Request approved", `Your ${p.requestType.en} request was approved.${p.note ? ` ${p.note}` : ""}`],
        ar: (p) => ["تمت الموافقة على الطلب", `تمت الموافقة على طلب ${p.requestType.ar}.${p.note ? ` ${p.note}` : ""}`],
    },
    request_denied: {
        section: "requests",
        en: (p) => ["Request declined", `Your ${p.requestType.en} request was declined.${p.note ? ` ${p.note}` : ""}`],
        ar: (p) => ["تم رفض الطلب", `تم رفض طلب ${p.requestType.ar}.${p.note ? ` ${p.note}` : ""}`],
    },
    // A card tap with more than one thing to check in for: the app asks which.
    // Not kept in News: the question is only good for a moment.
    checkin_choice: {
        keep: false,
        section: "checkin",
        en: (p) => ["What are you checking in for?", `You tapped your card${p.location ? ` at ${p.location}` : ""}. Choose a class, PT or open gym.`],
        ar: (p) => ["بتسجل دخول لإيه؟", `استخدمت كارتك${p.location ? ` في ${p.location}` : ""}. اختار حصة أو تدريب شخصي أو جيم مفتوح.`],
    },
    booking_cancelled_by_gym: {
        section: "bookings",
        en: (p) => ["Class cancelled", p.item ? `The gym cancelled your booking for ${p.item}.` : "The gym cancelled one of your class bookings."],
        ar: (p) => ["تم إلغاء الحصة", p.item ? `ألغت الصالة حجزك في ${p.item}.` : "ألغت الصالة أحد حجوزات الحصص."],
    },
    // A seat opened in a full class and is held for the member (params: item, minutes).
    waitlist_spot_available: {
        section: "schedule",
        en: (p) => ["A spot opened up", `A spot in ${p.item || "your class"} is held for you for ${p.minutes} minutes. Open the app to claim it.`],
        ar: (p) => ["فيه مكان فاضي", `مكان في ${p.item || "حصتك"} محجوز لك لمدة ${p.minutes} دقيقة. افتح التطبيق علشان تأكده.`],
    },
};

/**
 * Coaching plan events (docs/COACHING_PLANS_PLAN.md §C7). They open the app's Coaching tab (section "coaching"),
 * not a My activity tab, so they live apart from MESSAGES. Params: planKind ("workout" | "nutrition"), title, planId.
 */
const COACHING_MESSAGES = {
    coaching_plan_published: {
        section: "coaching",
        en: (p) => [p.planKind === "nutrition" ? "New nutrition plan" : "New workout plan", `Your coach shared "${p.title}" with you.`],
        ar: (p) => [p.planKind === "nutrition" ? "خطة تغذية جديدة" : "خطة تمرين جديدة", `الكوتش بعتلك "${p.title}".`],
    },
    coaching_plan_updated: {
        section: "coaching",
        en: (p) => [p.planKind === "nutrition" ? "Nutrition plan updated" : "Workout plan updated", `Your coach updated "${p.title}".`],
        ar: (p) => [p.planKind === "nutrition" ? "خطة التغذية اتحدّثت" : "خطة التمرين اتحدّثت", `الكوتش عدّل "${p.title}".`],
    },
    // The coach's note on a logged workout (params: coach). Plan workouts open Coaching → My coach (older apps: Home);
    // workouts logged alone open My training.
    coach_feedback_plan: {
        section: "coach",
        en: (p) => ["Your coach left a note", `${p.coach || "Your coach"} commented on your workout.`],
        ar: (p) => ["الكوتش كتبلك ملاحظة", `${p.coach || "الكوتش"} علّق على تمرينك.`],
    },
    pt_booking_added: {
        section: "coach",
        en: (p) => ["PT session booked", `Your coach booked you for ${p.when}.`],
        ar: (p) => ["تم حجز حصة تدريب شخصي", `الكوتش حجزلك يوم ${p.when}.`],
    },
    pt_booking_reminder: {
        section: "coach",
        en: (p) => ["PT session soon", `Your PT session is at ${p.when}. See you there.`],
        ar: (p) => ["حصة التدريب الشخصي قربت", `حصتك ${p.when}. مستنيينك.`],
    },
    pt_booking_cancelled: {
        section: "coach",
        en: (p) => ["PT session cancelled", `Your PT session on ${p.when} was cancelled. Book another time in the app.`],
        ar: (p) => ["اتلغت حصة التدريب الشخصي", `حصتك يوم ${p.when} اتلغت. احجز وقت تاني من التطبيق.`],
    },
    coach_feedback_checkin: {
        section: "coach",
        en: (p) => ["Your coach answered your check-in", `${p.coach || "Your coach"} left a note on your weekly check-in.`],
        ar: (p) => ["الكوتش رد على متابعتك", `${p.coach || "الكوتش"} كتبلك ملاحظة على المتابعة الأسبوعية.`],
    },
    coach_feedback_clip: {
        section: "coach",
        en: (p) => ["Your coach watched your clip", `${p.coach || "Your coach"} left a note on your form clip.`],
        ar: (p) => ["الكوتش شاف الفيديو بتاعك", `${p.coach || "الكوتش"} كتبلك ملاحظة على الفيديو.`],
    },
    coach_feedback_self: {
        section: "training",
        en: (p) => ["Your coach left a note", `${p.coach || "Your coach"} commented on your workout.`],
        ar: (p) => ["الكوتش كتبلك ملاحظة", `${p.coach || "الكوتش"} علّق على تمرينك.`],
    },
    // Replies to "I'm interested in PT". They open My training (params: coach, note).
    pt_coach_assigned: {
        section: "training",
        en: (p) => ["You have a coach", `${p.coach} will talk to you about personal training.`],
        ar: (p) => ["بقى عندك كوتش", `${p.coach} هيكلمك عن التدريب الشخصي.`],
    },
    pt_interest_declined: {
        section: "training",
        en: (p) => ["About your PT request", p.note || "The gym can't offer personal training right now. Ask reception for details."],
        ar: (p) => ["بخصوص طلب التدريب الشخصي", p.note || "التدريب الشخصي مش متاح في الجيم دلوقتي. اسأل الاستقبال عن التفاصيل."],
    },
};

class DeviceError extends Error {
    constructor(statusCode, code, message) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
    }
}

function cleanLocale(locale) {
    const code = String(locale || "").toLowerCase().slice(0, 2);
    return LOCALES.includes(code) ? code : "en";
}

/**
 * Save this phone for the signed-in member (inside their gym's tenant context).
 * A phone belongs to one member at a time, so the same FID at another gym is
 * dropped: after switching gyms the old gym can no longer push to this phone.
 */
async function registerMemberDevice({ memberId, fid, platform, locale, now = new Date() }) {
    const id = String(fid || "").trim();
    if (id.length < 10 || id.length > 512) throw new DeviceError(400, "VALIDATION_ERROR", "A valid installation ID is required.");
    if (!["android", "ios"].includes(platform)) throw new DeviceError(400, "VALIDATION_ERROR", "Platform must be android or ios.");

    const device = await MemberDevice.findOneAndUpdate(
        { fid: id },
        { $set: { member: memberId, platform, locale: cleanLocale(locale), lastSeenAt: now } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    ).exec();

    const tenantId = getTenantId();
    await runAsPlatform(
        () => MemberDevice.deleteMany({ fid: id, tenantId: { $ne: new mongoose.Types.ObjectId(tenantId) } }).exec(),
        { reason: "member_device_moved_gym" }
    );
    return device;
}

/** Sign-out: this phone stops getting this member's pushes. */
async function removeMemberDevice({ memberId, fid }) {
    const id = String(fid || "").trim();
    if (!id) return 0;
    const res = await MemberDevice.deleteOne({ fid: id, member: memberId }).exec();
    return res.deletedCount || 0;
}

function fcmMessage(fid, title, body, data) {
    return {
        fid,
        notification: { title, body },
        data,
        android: {
            priority: "high",
            notification: { channelId: "forma_updates", icon: "ic_stat_forma" },
        },
        apns: { payload: { aps: { sound: "default" } } },
    };
}

function specFor(kind) {
    const spec = MESSAGES[kind] || COACHING_MESSAGES[kind];
    if (!spec) throw new Error(`Unknown push kind: ${kind}`);
    return spec;
}

/** What a tap needs to open the right thing. FCM data values must be strings. */
function linkData(params) {
    return {
        ...(params.orderId ? { orderId: String(params.orderId) } : {}),
        ...(params.entryId ? { entryId: String(params.entryId) } : {}),
        ...(params.planId ? { planId: String(params.planId), planKind: String(params.planKind || "") } : {}),
        ...(params.slotId ? { slotId: String(params.slotId) } : {}),
    };
}

/** The member's saved news item, so the app can mark it read when the push is tapped. */
function newsData(newsIds, device) {
    const newsId = newsIds.get(String(device.member));
    return newsId ? { newsId } : {};
}

/** Builds the FCM messages for one event to a list of devices. Exported for tests. */
function buildMessages(kind, params, devices, newsIds = new Map()) {
    const spec = specFor(kind);
    return devices.map((d) => {
        const [title, body] = spec[cleanLocale(d.locale)](params);
        return fcmMessage(d.fid, title, body, {
            kind,
            section: spec.section,
            ...linkData(params),
            ...newsData(newsIds, d),
        });
    });
}

/**
 * Staff-written text: `texts.en` always, `texts.ar` (optional) for phones
 * using the app in Arabic. Exported for tests.
 */
function buildCustomMessages(texts, section, devices, newsIds = new Map()) {
    const hasArabic = Boolean(texts.ar?.title && texts.ar?.body);
    return devices.map((d) => {
        const t = hasArabic && cleanLocale(d.locale) === "ar" ? texts.ar : texts.en;
        return fcmMessage(d.fid, t.title, t.body, { kind: "custom", section, ...newsData(newsIds, d) });
    });
}

const newsText = ([title, body]) => ({ title, body });

async function sendToMembers(memberIds, kind, params) {
    if (!memberIds.length) return { sent: 0, failed: 0, pruned: 0 };
    const spec = specFor(kind);
    const newsIds = spec.keep === false
        ? new Map()
        : await saveNews(memberIds, { kind, section: spec.section, link: linkData(params), en: newsText(spec.en(params)), ar: newsText(spec.ar(params)) });
    return deliver(memberIds, (devices) => buildMessages(kind, params, devices, newsIds), kind);
}

/**
 * Loads the members' phones, sends, and drops dead FIDs.
 * `onProgress({ devices, sent, failed })` runs once the phones are known and after each batch.
 */
async function deliver(memberIds, build, kind, onProgress) {
    const messaging = getMessaging();
    if (!messaging) return { sent: 0, failed: 0, pruned: 0, devices: 0 };

    const devices = await MemberDevice.find({ member: { $in: memberIds } }).select("fid locale member").lean().exec();
    if (!devices.length) return { sent: 0, failed: 0, pruned: 0, devices: 0 };

    const messages = build(devices);
    let sent = 0;
    let failed = 0;
    const dead = [];
    const report = async () => {
        if (onProgress) await onProgress({ devices: devices.length, sent, failed });
    };
    await report();
    // sendEach takes at most 500 messages per call.
    for (let i = 0; i < messages.length; i += 500) {
        const batch = messages.slice(i, i + 500);
        let res;
        try {
            res = await messaging.sendEach(batch);
        } catch (error) {
            // Earlier batches already reached phones: count this one as failed and go on, so the result stays true.
            failed += batch.length;
            logger.warn("push", "a push batch failed", { kind, size: batch.length, error: error.message, tenantId: getTenantId() });
            await report();
            continue;
        }
        res.responses.forEach((r, j) => {
            if (r.success) {
                sent += 1;
                return;
            }
            failed += 1;
            if (DEAD_FID_CODES.has(r.error?.code)) dead.push(batch[j].fid);
        });
        await report();
    }
    if (dead.length) await MemberDevice.deleteMany({ fid: { $in: dead } }).exec();
    if (failed > dead.length) {
        logger.warn("push", "some pushes failed", { kind, failed, pruned: dead.length, tenantId: getTenantId() });
    }
    return { sent, failed, pruned: dead.length, devices: devices.length };
}

/**
 * Keeps a staff-written notification in News, sends it and waits for FCM's answers, so the
 * caller can record how many phones got it. Throws PUSH_NOT_CONFIGURED when
 * the server has no Firebase key.
 */
async function sendCustomToMembers(memberIds, texts, section, onProgress) {
    if (!getMessaging()) {
        throw new DeviceError(503, "PUSH_NOT_CONFIGURED", "Push notifications are not set up on this server yet.");
    }
    const ids = [...new Set((memberIds || []).filter(Boolean).map(String))];
    if (!ids.length) return { sent: 0, failed: 0, pruned: 0, devices: 0 };
    const newsIds = await saveNews(ids, { kind: "custom", section, en: texts.en, ar: texts.ar });
    return deliver(ids, (devices) => buildCustomMessages(texts, section, devices, newsIds), "custom", onProgress);
}

/**
 * Tell members about something that changed. Never throws, never awaited by
 * callers that must not wait (it returns the promise for tests).
 */
function notifyMembers(memberIds, kind, params = {}) {
    const ids = [...new Set((memberIds || []).filter(Boolean).map(String))];
    return sendToMembers(ids, kind, params).catch((error) => {
        logger.error("push", "push send failed", { kind, error: error?.message, tenantId: getTenantId() });
        return { sent: 0, failed: ids.length, pruned: 0 };
    });
}

function notifyMember(memberId, kind, params = {}) {
    return notifyMembers([memberId], kind, params);
}

/** Order → message params. */
function orderParams(order, extra = {}) {
    return {
        orderId: order?._id,
        orderNo: order?.orderNo || "",
        item: order?.item?.name || order?.orderNo || "",
        ...extra,
    };
}

function requestTypeLabel(type) {
    return REQUEST_TYPE[type] || { en: "", ar: "" };
}

module.exports = {
    MESSAGES,
    COACHING_MESSAGES,
    DeviceError,
    registerMemberDevice,
    removeMemberDevice,
    buildMessages,
    buildCustomMessages,
    sendCustomToMembers,
    notifyMember,
    notifyMembers,
    orderParams,
    requestTypeLabel,
};

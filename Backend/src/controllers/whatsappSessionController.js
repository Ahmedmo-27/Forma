const User = require("../models/User");
const WhatsAppSession = require("../models/WhatsAppSession");
const WhatsAppTemplate = require("../models/WhatsAppTemplate");
const { hasAccess, hasExplicitGrant, isRevoked } = require("../utils/accessControl");
const { roleAreaDecision } = require("../middleware/accessMiddleware");
const { defaultAreasFor } = require("../config/roleAccess");
const { getFeature } = require("../config/accessCatalog");
const { writeAudit } = require("../utils/audit");
const { AppError, ForbiddenError } = require("../utils/errors");
const { detectMimeFromBuffer, IMAGE_ONLY } = require("../utils/fileMagic");
const { WhatsAppSessionError } = require("../services/whatsapp/sessionManager");
const { findMemberByIdentifier } = require("../utils/memberLookup");
const { invalidateTenantCache } = require("../utils/cacheInvalidator");
const {
    assertMonthlyAllowance,
    assertDailySessionAllowance,
    getDailySessionStatus,
    incrementCachedAllowance,
} = require("../utils/whatsappTracking");
const {
    getSessionStatus,
    startSession,
    logoutSession,
    sendText,
    sendImage,
} = require("../services/whatsapp/sessionManager");

function actor(req) {
    const tenantId = req.user?.tenantId;
    const userId = req.user?.id;
    if (!tenantId || !userId) {
        throw new AppError("VALIDATION_FAILED", "No tenant context associated with this user");
    }
    return { tenantId, userId };
}

function hasDefaultWhatsAppArea(role) {
    return defaultAreasFor(role, (featureKey, roleName) => {
        const feature = getFeature(featureKey);
        return Boolean(feature && feature.defaultRoles.includes(roleName));
    }).includes("whatsapp");
}

function assertWhatsAppAreaNotDenied(req) {
    const user = req?.user;
    if (!user || user.role === "Owner") return;
    const remove = Array.isArray(user.accessOverrides?.remove) ? user.accessOverrides.remove : [];
    if (remove.includes("whatsapp")) {
        throw new ForbiddenError("AUTH_FORBIDDEN", "You do not have access to WhatsApp");
    }
    if (hasDefaultWhatsAppArea(user.role) && roleAreaDecision(req, "whatsapp_send") === "deny") {
        throw new ForbiddenError("AUTH_FORBIDDEN", "You do not have access to WhatsApp");
    }
}

function assertTemplateSendAllowed(req) {
    assertWhatsAppAreaNotDenied(req);
    const user = req?.user;
    if (!user) {
        throw new ForbiddenError("AUTH_FORBIDDEN", "You are not allowed to send WhatsApp template messages");
    }
    if (
        (user.role === "Sales" || hasExplicitGrant(user, "whatsapp_send") || isRevoked(user, "whatsapp_send"))
        && (!hasAccess(user, "whatsapp_send") || roleAreaDecision(req, "whatsapp_send") === "deny")
    ) {
        throw new ForbiddenError("AUTH_FORBIDDEN", "You are not allowed to send WhatsApp template messages");
    }
}

function forward(error, next) {
    if (error instanceof WhatsAppSessionError || error?.code === "WHATSAPP_NOT_CONNECTED" || error?.code === "WHATSAPP_NOT_ON_WHATSAPP" || error?.code === "WHATSAPP_TIMEOUT" || error?.code === "VALIDATION_FAILED") {
        if (error instanceof AppError) return next(error);
        const status = error.code === "WHATSAPP_TIMEOUT"
            ? 504
            : (typeof error.status === "number" ? error.status : 400);
        return next(new AppError(error.code, error.message, status));
    }
    return next(error);
}

/**
 * Optional send-as: Sales Manager may send through a Sales user's WhatsApp session.
 * Returns { sessionUserId, sendAsUser } where sendAsUser is null when sending as self.
 */
async function resolveSendSession(req) {
    const { tenantId, userId } = actor(req);
    const sendAsUserId = req.body?.sendAsUserId;
    if (!sendAsUserId) {
        return { sessionUserId: userId, sendAsUser: null };
    }

    if (req.user.role !== "Sales Manager") {
        throw new ForbiddenError("AUTH_FORBIDDEN", "Only Sales Managers can send WhatsApp as a sales rep");
    }

    const target = await User.findOne({
        _id: sendAsUserId,
        role: "Sales",
        isBlocked: { $ne: true },
    }).select("name role");

    if (!target) {
        throw new AppError(
            "VALIDATION_FAILED",
            "Selected sales rep was not found or is not available to send as.",
            400
        );
    }

    return {
        sessionUserId: String(target._id),
        sendAsUser: target,
    };
}

const getSession = async (req, res, next) => {
    try {
        assertWhatsAppAreaNotDenied(req);
        const { tenantId, userId } = actor(req);
        const status = await getSessionStatus({ tenantId, userId });
        let daily = null;
        try {
            daily = await getDailySessionStatus({
                tenantId,
                userId,
                timeZone: req.tenant?.settings?.locale?.timezone || "Africa/Cairo",
            });
        } catch {
            // Never block session polling if daily status lookup fails
        }
        res.status(200).json(daily ? { ...status, ...daily } : status);
    } catch (error) {
        forward(error, next);
    }
};

const start = async (req, res, next) => {
    try {
        assertWhatsAppAreaNotDenied(req);
        const status = await startSession(actor(req));
        res.status(200).json(status);
    } catch (error) {
        forward(error, next);
    }
};

const logout = async (req, res, next) => {
    try {
        assertWhatsAppAreaNotDenied(req);
        const status = await logoutSession(actor(req));
        res.status(200).json(status);
    } catch (error) {
        forward(error, next);
    }
};

const listSendAsUsers = async (req, res, next) => {
    try {
        if (req.user.role !== "Sales Manager") {
            throw new ForbiddenError("AUTH_FORBIDDEN", "Only Sales Managers can list send-as sales reps");
        }

        const salesUsers = await User.find({
            role: "Sales",
            isBlocked: { $ne: true },
        })
            .select("name")
            .sort({ name: 1 })
            .lean();

        const userIds = salesUsers.map((u) => u._id);
        const sessions = userIds.length
            ? await WhatsAppSession.find({ userId: { $in: userIds } })
                .select("userId status phone")
                .lean()
            : [];
        const sessionByUser = new Map(sessions.map((s) => [String(s.userId), s]));

        res.status(200).json({
            users: salesUsers.map((u) => {
                const session = sessionByUser.get(String(u._id));
                return {
                    id: String(u._id),
                    name: u.name || "",
                    phone: session?.phone || null,
                    whatsappStatus: session?.status || "disconnected",
                };
            }),
        });
    } catch (error) {
        forward(error, next);
    }
};

const sendMessage = async (req, res, next) => {
    try {
        assertTemplateSendAllowed(req);
        const { tenantId } = actor(req);
        const { sessionUserId, sendAsUser } = await resolveSendSession(req);

        await assertMonthlyAllowance(req);
        await assertDailySessionAllowance(req, sessionUserId);

        const { phone, text, memberId, memberName, templateId } = req.body;
        await sendText({ tenantId, userId: sessionUserId, phone, text });
        incrementCachedAllowance(tenantId, sessionUserId);
        invalidateTenantCache(tenantId, "tenant");

        const template = templateId
            ? await WhatsAppTemplate.findById(templateId).select("name type")
            : null;
        await writeAudit({
            action: "whatsapp_template_sent",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "member",
            targetId: memberId != null ? String(memberId) : null,
            meta: {
                memberName: memberName || null,
                templateId: template?._id?.toString() || templateId || null,
                templateName: template?.name || null,
                templateType: template?.type || null,
                ...(sendAsUser
                    ? {
                        sentAsUserId: String(sendAsUser._id),
                        sentAsName: sendAsUser.name || null,
                    }
                    : {}),
            },
            req,
        });

        res.status(200).json({ message: "Sent" });
    } catch (error) {
        forward(error, next);
    }
};

const sendImageMessage = async (req, res, next) => {
    try {
        assertWhatsAppAreaNotDenied(req);
        const { tenantId, userId } = actor(req);
        if (!req.file?.buffer) {
            throw new AppError("UPLOAD_INVALID_TYPE", "Choose an image to send.");
        }
        const mime = detectMimeFromBuffer(req.file.buffer);
        if (!mime || !IMAGE_ONLY.has(mime)) {
            throw new AppError("UPLOAD_INVALID_TYPE", "WhatsApp image must be a png, jpeg, or webp.");
        }
        await assertMonthlyAllowance(req);
        await assertDailySessionAllowance(req);
        const { phone, caption, memberId, memberName, kind, code } = req.body;

        let memberObj = null;
        if (memberId) {
            try {
                memberObj = await findMemberByIdentifier(memberId);
            } catch (memberErr) {
                // Member tracking failure handled below
            }
        }

        const isQr = kind === "qr_checkin" || Boolean(code);
        if (isQr) {
            if (code && /^s\d+$/i.test(String(code).trim())) {
                return res.status(400).json({
                    message: "QR codes cannot be created with system IDs. Only members with a member ID are allowed QR codes.",
                });
            }
            if (memberObj) {
                const isGuest = memberObj.status === "guest" || memberObj.isMember === false;
                const hasMemberId = memberObj.memberId != null && String(memberObj.memberId).trim() !== "";
                if (isGuest || !hasMemberId) {
                    return res.status(400).json({
                        message: "QR codes are only available for members who have a member ID.",
                    });
                }
            }
        }

        const sendResult = await sendImage({
            tenantId,
            userId,
            phone,
            image: req.file.buffer,
            mimetype: mime,
            caption,
        });
        incrementCachedAllowance(tenantId, userId);
        invalidateTenantCache(tenantId, "tenant");

        let lastQrSentAt = null;
        if (memberObj) {
            try {
                lastQrSentAt = new Date();
                memberObj.lastQrSentAt = lastQrSentAt;
                if (isQr) {
                    if (!Array.isArray(memberObj.userlog)) memberObj.userlog = [];
                    memberObj.userlog.push({
                        type: "other",
                        text: `Check-in QR code (${code || memberObj.memberId || ""}) sent via WhatsApp to ${phone}`,
                        user: userId || null,
                    });
                }
                await memberObj.save();
            } catch (memberErr) {
                // Member tracking failure should not block message response
            }
        }

        await writeAudit({
            action: isQr ? "whatsapp_qr_sent" : "whatsapp_message_sent",
            actor: userId,
            actorRole: req.user.role,
            targetType: "member",
            targetId: memberObj?._id ? String(memberObj._id) : (memberId != null ? String(memberId) : null),
            meta: {
                memberName: memberName || memberObj?.name || null,
                kind: isQr ? "qr_checkin" : "image",
                code: code || memberObj?.memberId || null,
                messageId: sendResult?.messageId || null,
                sentAt: new Date(),
            },
            req,
        });

        res.status(200).json({
            message: "Sent",
            messageId: sendResult?.messageId || null,
            lastQrSentAt: lastQrSentAt || new Date(),
        });
    } catch (error) {
        forward(error, next);
    }
};

module.exports = {
    getSession,
    start,
    logout,
    listSendAsUsers,
    sendMessage,
    sendImageMessage,
    // Exported for unit tests
    resolveSendSession,
};

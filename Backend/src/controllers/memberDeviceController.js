const logger = require("../utils/logger");
const { registerMemberDevice, removeMemberDevice, DeviceError } = require("../services/push/memberPush");

/**
 * POST /api/member-portal/devices { fid, platform, locale }
 * The member app sends its Firebase Installation ID after sign-in and on launch.
 * `token` is accepted as an alias for fid.
 */
const registerDevice = async (req, res) => {
    try {
        const body = req.body || {};
        await registerMemberDevice({
            memberId: req.memberAuth.memberId,
            fid: body.fid ?? body.token,
            platform: body.platform,
            locale: body.locale,
        });
        res.json({ ok: true });
    } catch (error) {
        if (error instanceof DeviceError) {
            return res.status(error.statusCode).json({ code: error.code, message: error.message });
        }
        logger.error("push", "register device failed", { error: error.message });
        res.status(500).json({ message: "Server error" });
    }
};

/** POST /api/member-portal/devices/remove { fid } (before sign-out). */
const removeDevice = async (req, res) => {
    try {
        const body = req.body || {};
        await removeMemberDevice({ memberId: req.memberAuth.memberId, fid: body.fid ?? body.token });
        res.json({ ok: true });
    } catch (error) {
        logger.error("push", "remove device failed", { error: error.message });
        res.status(500).json({ message: "Server error" });
    }
};

module.exports = { registerDevice, removeDevice };

const logger = require("../utils/logger");
const passwordSetup = require("./passwordSetupService");
const mailer = require("./mailer");

/**
 * Issue a one-time invite token and attempt to email the setup link.
 * Create/resend always succeed for the token; callers surface `mail` to operators.
 *
 * @returns {{ invite: { inviteToken, inviteUrl, expiresInHours }, mail: { sent, skipped, reason, error? } }}
 */
async function issueAndSendInvite({
    userId,
    tenantId,
    email,
    name,
    gymName,
    kind = "staff",
}) {
    const issued = await passwordSetup.issueToken({
        userId,
        tenantId,
        email,
        purpose: "invite",
        hours: passwordSetup.INVITE_HOURS,
    });

    const invite = {
        inviteToken: issued.token,
        inviteUrl: passwordSetup.relativeUrl(issued.token, email),
        expiresInHours: issued.expiresInHours,
    };

    const setupUrl = passwordSetup.absoluteUrl(issued.token, email);
    let mail = { sent: false, skipped: false, reason: null };

    try {
        const result = await mailer.sendInvite({
            to: email,
            name,
            gymName,
            setupUrl,
            kind,
        });
        if (result?.skipped) {
            mail = {
                sent: false,
                skipped: true,
                reason: result.reason || "skipped",
            };
            logger.info("mail", "Staff invite email skipped", {
                to: email,
                reason: mail.reason,
            });
        } else {
            mail = { sent: true, skipped: false, reason: null };
        }
    } catch (mailErr) {
        mail = {
            sent: false,
            skipped: false,
            reason: "send_failed",
            error: mailErr.message,
        };
        logger.warn("mail", "Staff invite email failed", { error: mailErr.message, to: email });
    }

    return { invite, mail };
}

module.exports = {
    issueAndSendInvite,
};

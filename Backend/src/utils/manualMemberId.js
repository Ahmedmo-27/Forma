const Member = require("../models/Member");
const { generateBarcode } = require("./barcodeHelper");

function idError(statusCode, code, message) {
    const err = new Error(message);
    err.statusCode = statusCode;
    err.code = code;
    err.field = "memberId";
    return err;
}

/**
 * Check that a hand-entered Member ID can be given to this member.
 * Any free number is allowed, including ones below the automatic 500 floor.
 * Throws an error carrying statusCode/code/field when it cannot be used.
 */
async function assertManualMemberIdAvailable(member, manualId) {
    if (manualId == null) return;
    if (member.memberId != null) {
        if (Number(member.memberId) === Number(manualId)) return;
        throw idError(
            400,
            "MEMBER_ID_ALREADY_SET",
            `This member already has Member ID ${member.memberId}.`
        );
    }
    const taken = await Member.exists({ memberId: manualId, _id: { $ne: member._id } });
    if (taken) {
        throw idError(409, "MEMBER_ID_TAKEN", `Member ID ${manualId} is already in use.`);
    }
}

/**
 * Give the member a hand-entered Member ID (and its barcode) before the
 * package flow runs, so the automatic allocation is skipped.
 */
async function applyManualMemberId(member, manualId) {
    if (manualId == null) return;
    await assertManualMemberIdAvailable(member, manualId);
    if (member.memberId == null) {
        member.memberId = manualId;
        member.barcode = generateBarcode(manualId);
    }
}

function manualMemberIdErrorPayload(err) {
    return { code: err.code, message: err.message, field: err.field || "memberId" };
}

function isManualMemberIdError(err) {
    return err?.code === "MEMBER_ID_TAKEN" || err?.code === "MEMBER_ID_ALREADY_SET";
}

module.exports = {
    assertManualMemberIdAvailable,
    applyManualMemberId,
    manualMemberIdErrorPayload,
    isManualMemberIdError,
};

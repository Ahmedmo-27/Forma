/**
 * Form clips: a PT client films a lift, their coach watches it and answers with a note (owner plan, 2026-12-17).
 * The phone uploads the video straight to R2 with a signed link (too big for the API), then the server checks the
 * stored file before the coach sees it. Clips are deleted, file first, after the gym's retention days
 * (settings.coaching.formClipDays: 7 by default, only super admin changes it, null keeps them). Members can send
 * clips only while PT is active, and staff can watch them only then.
 */
const crypto = require("crypto");
const { isValidObjectId } = require("mongoose");
const FormClip = require("../../models/FormClip");
const Member = require("../../models/Member");
const Notification = require("../../models/Notification");
const Tenant = require("../../models/Tenant");
const storageService = require("../storageService");
const logger = require("../../utils/logger");
const { detectMimeFromBuffer } = require("../../utils/fileMagic");
const { activePtSubscription, PT_MEMBER_FIELDS } = require("../../utils/coachingAccess");
const { runAsPlatform, runWithTenant } = require("../../context/tenantContext");
const { CoachingError } = require("./memberCoaching");
const { feedbackView } = require("./workoutFeedback");
const { loadMemberForCoaching, httpError } = require("./planLifecycle");

const MB = 1024 * 1024;
// The app shrinks clips to 720p (a minute is ~15-25 MB); the cap covers a clip the phone could not shrink.
const MAX_BYTES = 100 * MB;
const MAX_SECONDS = 60; // the app stops the camera here and checks gallery videos; the server trusts the phone's number
const PART_BYTES = 5 * MB; // R2's minimum part; every part but the last is this size
// shortcut: legacy single-PUT path for app builds before parts upload (2026-12-18), remove once the new app is everyone's minimum.
const LEGACY_MAX_BYTES = 200 * MB;
const PER_DAY = 5;
const DEFAULT_DAYS = 7;
const UPLOAD_LINK_SECONDS = 15 * 60;
const WATCH_LINK_SECONDS = 60 * 60;
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SHOWN = 30;
const SHOWN_STATUSES = ["ready", "removed"]; // removed = video deleted by the coach, note kept
const CONTENT_TYPE = "video/mp4";
// fileMagic calls every ISO box file "video/mp4"; these brands are still photos (HEIC/AVIF), not video.
const PHOTO_BRANDS = /^(heic|heix|hevc|mif1|msf1|avif|avis)/;
const isVideo = (head) => detectMimeFromBuffer(head) === CONTENT_TYPE && !PHOTO_BRANDS.test(head.toString("ascii", 8, 12));

/** Days clips are kept at this gym; null means until the member deletes them. */
function retentionDays(tenant) {
    const days = tenant?.settings?.coaching?.formClipDays;
    if (days === null) return null;
    return Number.isInteger(days) && days >= 1 ? days : DEFAULT_DAYS;
}

function clipView(clip, days) {
    const created = clip.createdAt ? new Date(clip.createdAt) : null;
    return {
        id: String(clip._id),
        exercise: clip.exercise || "",
        note: clip.note || "",
        status: clip.status,
        createdAt: created,
        deletesOn: created && days ? new Date(created.getTime() + days * DAY_MS) : null,
        feedback: feedbackView(clip.coachFeedback),
    };
}

async function loadPtMember(memberId, now) {
    const member = await Member.findById(memberId).select(`name ${PT_MEMBER_FIELDS}`).lean().exec();
    if (!member) throw new CoachingError(404, "MEMBER_NOT_FOUND", "Member not found.");
    if (!activePtSubscription(member, now)) {
        throw new CoachingError(403, "PT_REQUIRED", "Form clips are for members with personal training.");
    }
    return member;
}

// ── Member ───────────────────────────────────────────────────────────────────

/** Byte size of each part: PART_BYTES each, the rest in the last one. */
function partSizes(total) {
    const sizes = [];
    for (let left = total; left > 0; left -= PART_BYTES) sizes.push(Math.min(PART_BYTES, left));
    return sizes;
}

/** Step 1: a clip record and the link the phone uploads the file to. */
async function startUpload({ memberId, tenant, body, now = new Date() }) {
    await loadPtMember(memberId, now);
    if (body.durationSeconds > MAX_SECONDS + 1) { // +1: phones round the length up
        throw new CoachingError(400, "CLIP_TOO_LONG", `Keep the clip under ${MAX_SECONDS} seconds.`);
    }
    if (body.sizeBytes > (body.multipart ? MAX_BYTES : LEGACY_MAX_BYTES)) {
        throw new CoachingError(413, "CLIP_TOO_BIG", `The video is over ${MAX_BYTES / MB} MB. Keep it under ${MAX_SECONDS} seconds.`);
    }
    const today = await FormClip.countDocuments({ memberId, createdAt: { $gte: new Date(now.getTime() - DAY_MS) } }).exec();
    if (today >= PER_DAY) {
        throw new CoachingError(429, "CLIP_LIMIT", `You can send ${PER_DAY} clips a day. Try again tomorrow.`);
    }
    const key = `clip-${crypto.randomBytes(16).toString("hex")}.mp4`;
    const tenantId = String(tenant._id);
    const fields = { memberId, exercise: body.exercise, note: body.note, key, sizeBytes: body.sizeBytes };
    if (!body.multipart) {
        const clip = await FormClip.create(fields);
        const url = await storageService.getUploadUrl(tenantId, key, CONTENT_TYPE, body.sizeBytes, UPLOAD_LINK_SECONDS);
        return {
            clip: clipView(clip.toObject ? clip.toObject() : clip, retentionDays(tenant)),
            upload: { url, method: "PUT", headers: { "Content-Type": CONTENT_TYPE } },
        };
    }
    const uploadId = await storageService.startMultipart(tenantId, key, CONTENT_TYPE);
    const clip = await FormClip.create({ ...fields, uploadId });
    const sizes = partSizes(body.sizeBytes);
    const urls = await storageService.getPartUrls(tenantId, key, uploadId, sizes, UPLOAD_LINK_SECONDS);
    return {
        clip: clipView(clip.toObject ? clip.toObject() : clip, retentionDays(tenant)),
        upload: { mode: "parts", method: "PUT", partBytes: PART_BYTES, parts: urls.map((url, i) => ({ partNumber: i + 1, size: sizes[i], url })) },
    };
}

/** Step 2, after the phone uploaded: check the stored file is the promised video, then tell the coach. */
async function finishUpload({ memberId, tenant, clipId, parts = [], now = new Date() }) {
    if (!isValidObjectId(clipId)) throw new CoachingError(400, "BAD_ID", "Invalid clip id.");
    const clip = await FormClip.findOne({ _id: clipId, memberId }).lean().exec();
    if (!clip) throw new CoachingError(404, "CLIP_NOT_FOUND", "Clip not found.");
    const days = retentionDays(tenant);
    if (clip.status === "ready") return { clip: clipView(clip, days) }; // sent twice

    const tenantId = String(tenant._id);
    if (clip.uploadId) {
        const expected = partSizes(clip.sizeBytes).length;
        const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
        if (sorted.length !== expected || sorted.some((p, i) => p.partNumber !== i + 1)) {
            throw new CoachingError(409, "CLIP_NOT_UPLOADED", "The video did not finish uploading. Try again.");
        }
        try {
            await storageService.completeMultipart(tenantId, clip.key, clip.uploadId, sorted);
        } catch (error) {
            logger.warn("coaching", "Form clip parts could not be joined", { clipId: String(clip._id), error: error.message });
            throw new CoachingError(409, "CLIP_NOT_UPLOADED", "The video did not finish uploading. Try again.");
        }
        await FormClip.updateOne({ _id: clip._id }, { $set: { uploadId: null } }).exec();
    }
    const info = await storageService.objectInfo(tenantId, clip.key);
    if (!info) throw new CoachingError(409, "CLIP_NOT_UPLOADED", "The video did not finish uploading. Try again.");
    const head = info.size === clip.sizeBytes ? await storageService.readStart(tenantId, clip.key) : null;
    if (!head || !isVideo(head)) {
        await storageService.deleteFile(tenantId, clip.key).catch(() => {});
        await FormClip.deleteOne({ _id: clip._id }).exec();
        throw new CoachingError(400, "CLIP_NOT_VIDEO", "That file isn't a video we can play. Record it again with the camera.");
    }
    const ready = await FormClip.findOneAndUpdate({ _id: clip._id, status: "uploading" }, { $set: { status: "ready" } }, { new: true }).lean().exec();
    if (ready) await tellCoach(memberId, ready, now);
    return { clip: clipView(ready || { ...clip, status: "ready" }, days) };
}

async function tellCoach(memberId, clip) {
    try {
        const member = await Member.findById(memberId).select("name current_couch").lean().exec();
        if (!member?.current_couch) return;
        const memberName = member.name || "A member";
        await Notification.create({
            recipient: member.current_couch,
            type: "coaching_form_clip",
            title: "New form clip",
            message: `${memberName} sent a clip${clip.exercise ? ` of ${clip.exercise}` : ""}. Watch it on their Plans tab.`,
            member: member._id,
            metadata: { memberName, clipId: String(clip._id) },
            dedupeKey: `coaching_form_clip:${clip._id}`,
        });
    } catch (error) {
        logger.warn("coaching", "Could not tell the coach about a form clip", { error: error.message });
    }
}

/** The member's clips; `activePt` says whether they can send a new one (the app hides the button otherwise). */
async function listForMember({ memberId, tenant, now = new Date() }) {
    const [member, clips] = await Promise.all([
        Member.findById(memberId).select(PT_MEMBER_FIELDS).lean().exec(),
        FormClip.find({ memberId, status: { $in: SHOWN_STATUSES } }).sort({ createdAt: -1 }).limit(SHOWN).lean().exec(),
    ]);
    const days = retentionDays(tenant);
    return {
        activePt: Boolean(member && activePtSubscription(member, now)),
        retentionDays: days,
        maxSeconds: MAX_SECONDS,
        clips: clips.map((c) => clipView(c, days)),
    };
}

/** The member deletes their own clip: the file first, so a failure leaves the record to retry. */
async function deleteForMember({ memberId, tenant, clipId }) {
    if (!isValidObjectId(clipId)) throw new CoachingError(400, "BAD_ID", "Invalid clip id.");
    const clip = await FormClip.findOne({ _id: clipId, memberId }).lean().exec();
    if (clip) await removeClip(String(tenant._id), clip);
    return { deleted: true };
}

async function removeClip(tenantId, clip) {
    if (clip.uploadId) await storageService.abortMultipart(tenantId, clip.key, clip.uploadId);
    await storageService.deleteFile(tenantId, clip.key);
    await FormClip.deleteOne({ _id: clip._id }).exec();
}

// ── Staff ────────────────────────────────────────────────────────────────────

/** The member's clips with a short-lived link to watch each one. Only while PT is active. */
async function listForStaff(user, memberId) {
    const { member, access } = await loadMemberForCoaching(user, memberId, "view");
    if (!access.activePt) return { activePt: false, clips: [] };
    const tenant = await Tenant.findById(user.tenantId).select("settings.coaching").lean().exec();
    const days = retentionDays(tenant);
    const clips = await FormClip.find({ memberId: member._id, status: { $in: SHOWN_STATUSES } }).sort({ createdAt: -1 }).limit(SHOWN).lean().exec();
    return {
        activePt: true,
        retentionDays: days,
        clips: await Promise.all(clips.map(async (clip) => ({
            ...clipView(clip, days),
            url: clip.status === "ready"
                ? await storageService.getSignedUrl(String(user.tenantId), clip.key, WATCH_LINK_SECONDS).catch(() => null)
                : null,
        }))),
    };
}

/**
 * The coach deletes the video once it has done its job (note written and read). Only the file goes, first, so a
 * failure leaves the clip as it was; the clip and its note stay for both sides until the gym's retention.
 */
async function removeVideoForStaff(user, memberId, clipId) {
    if (!isValidObjectId(clipId)) throw new CoachingError(400, "BAD_ID", "Invalid clip id.");
    const { member, access } = await loadMemberForCoaching(user, memberId, "edit");
    if (!access.activePt) throw httpError(403, "You can manage form clips only while their PT is active", "COACHING_NO_ACTIVE_PT");
    const clip = await FormClip.findOne({ _id: clipId, memberId: member._id, status: { $in: SHOWN_STATUSES } }).lean().exec();
    if (!clip) throw new CoachingError(404, "CLIP_NOT_FOUND", "Clip not found.");
    if (clip.status === "ready") {
        await storageService.deleteFile(String(user.tenantId), clip.key);
        await FormClip.updateOne({ _id: clip._id, status: "ready" }, { $set: { status: "removed" } }).exec();
    }
    return { clip: { ...clipView({ ...clip, status: "removed" }, null), url: null } };
}

// ── Cleanup job ──────────────────────────────────────────────────────────────

/**
 * Hourly: deletes clips past their gym's retention, and uploads that never finished. Retention is read now, not
 * at upload, so a longer setting also keeps older clips. A file that can't be deleted keeps its record for the
 * next run.
 */
async function runFormClipCleanup(now = new Date()) {
    const tenantIds = await runAsPlatform(() => FormClip.distinct("tenantId", { createdAt: { $lt: new Date(now.getTime() - DAY_MS) } }));
    let deleted = 0;
    let failed = 0;
    for (const tenantId of tenantIds) {
        const tenant = await runAsPlatform(() => Tenant.findById(tenantId).select("settings.coaching").lean());
        const days = retentionDays(tenant);
        const or = [{ status: "uploading", createdAt: { $lt: new Date(now.getTime() - STALE_UPLOAD_MS) } }];
        if (days) or.push({ createdAt: { $lt: new Date(now.getTime() - days * DAY_MS) } });
        await runWithTenant({ tenantId: String(tenantId) }, async () => {
            const due = await FormClip.find({ $or: or }).select("key uploadId").limit(500).lean().exec();
            for (const clip of due) {
                try {
                    await removeClip(String(tenantId), clip);
                    deleted += 1;
                } catch (error) {
                    failed += 1;
                    logger.warn("coaching", "Form clip cleanup failed; will retry", { clipId: String(clip._id), error: error.message });
                }
            }
        });
    }
    return { deleted, failed };
}

module.exports = {
    MAX_BYTES,
    MAX_SECONDS,
    PART_BYTES,
    PER_DAY,
    retentionDays,
    startUpload,
    finishUpload,
    listForMember,
    deleteForMember,
    listForStaff,
    removeVideoForStaff,
    runFormClipCleanup,
};

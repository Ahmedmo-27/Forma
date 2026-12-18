import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const FormClip = require("../models/FormClip");
const Member = require("../models/Member");
const Notification = require("../models/Notification");
const Tenant = require("../models/Tenant");
const storageService = require("../services/storageService");
const clips = require("../services/coaching/formClips");
const workoutFeedback = require("../services/coaching/workoutFeedback");
const push = require("../services/push/memberPush");
const User = require("../models/User");

const NOW = new Date("2026-12-18T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const oid = () => new mongoose.Types.ObjectId();
const tenant = { _id: oid(), settings: { coaching: {} } };
const memberId = oid();
const coachId = oid();
const PT = { startDate: new Date("2026-12-01"), endDate: new Date("2026-12-31"), sessions: 8 };
const MP4_HEAD = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(20)]);

function query(value) {
    const q = {};
    for (const m of ["select", "sort", "limit", "populate", "lean"]) q[m] = () => q;
    q.exec = async () => value;
    q.then = (ok, fail) => Promise.resolve(value).then(ok, fail);
    return q;
}

beforeEach(() => {
    vi.spyOn(Notification, "create").mockResolvedValue({});
    vi.spyOn(push, "notifyMember").mockResolvedValue();
});
afterEach(() => vi.restoreAllMocks());

describe("retention", () => {
    it("is 7 days by default, what super admin set, or forever with null", () => {
        expect(clips.retentionDays({ settings: {} })).toBe(7);
        expect(clips.retentionDays({ settings: { coaching: { formClipDays: 30 } } })).toBe(30);
        expect(clips.retentionDays({ settings: { coaching: { formClipDays: null } } })).toBeNull();
    });
});

describe("member sends a clip", () => {
    const member = (over = {}) => ({ _id: memberId, name: "Sara", current_couch: coachId, pt_subscriptions: [PT], subscriptions: [], ...over });
    const body = { exercise: "Squat", note: "Knees?", sizeBytes: 5_000_000 };

    it("gives a signed upload link only with active PT, under the size and daily limits", async () => {
        const find = vi.spyOn(Member, "findById").mockReturnValue(query(member()));
        const count = vi.spyOn(FormClip, "countDocuments").mockReturnValue(query(0));
        vi.spyOn(FormClip, "create").mockImplementation(async (doc) => ({ _id: oid(), status: "uploading", createdAt: NOW, ...doc }));
        const link = vi.spyOn(storageService, "getUploadUrl").mockResolvedValue("https://r2/upload");

        const out = await clips.startUpload({ memberId, tenant, body, now: NOW });
        expect(out.upload).toMatchObject({ url: "https://r2/upload", method: "PUT", headers: { "Content-Type": "video/mp4" } });
        expect(link.mock.calls[0]).toEqual([String(tenant._id), expect.stringMatching(/^clip-[a-f0-9]{32}\.mp4$/), "video/mp4", 5_000_000, 900]);
        expect(out.clip).toMatchObject({ exercise: "Squat", status: "uploading", deletesOn: new Date(NOW.getTime() + 7 * DAY) });

        // Old app builds (single upload) keep their 200 MB cap.
        await expect(clips.startUpload({ memberId, tenant, body: { ...body, sizeBytes: 200 * 1024 * 1024 + 1 }, now: NOW })).rejects.toMatchObject({ code: "CLIP_TOO_BIG" });
        count.mockReturnValue(query(clips.PER_DAY));
        await expect(clips.startUpload({ memberId, tenant, body, now: NOW })).rejects.toMatchObject({ code: "CLIP_LIMIT" });
        find.mockReturnValue(query(member({ pt_subscriptions: [] })));
        await expect(clips.startUpload({ memberId, tenant, body, now: NOW })).rejects.toMatchObject({ status: 403, code: "PT_REQUIRED" });
    });

    it("keeps the clip only when the stored file is the promised video, and tells the coach once", async () => {
        const clip = { _id: oid(), memberId, key: "clip-a.mp4", sizeBytes: 100, status: "uploading", exercise: "Squat", createdAt: NOW };
        vi.spyOn(FormClip, "findOne").mockReturnValue(query(clip));
        vi.spyOn(Member, "findById").mockReturnValue(query(member()));
        const info = vi.spyOn(storageService, "objectInfo").mockResolvedValue({ size: 100 });
        const start = vi.spyOn(storageService, "readStart").mockResolvedValue(MP4_HEAD);
        const ready = vi.spyOn(FormClip, "findOneAndUpdate").mockReturnValue(query({ ...clip, status: "ready" }));
        const remove = vi.spyOn(storageService, "deleteFile").mockResolvedValue();
        const drop = vi.spyOn(FormClip, "deleteOne").mockReturnValue(query({}));

        const out = await clips.finishUpload({ memberId, tenant, clipId: String(clip._id), now: NOW });
        expect(out.clip.status).toBe("ready");
        expect(ready.mock.calls[0][0]).toEqual({ _id: clip._id, status: "uploading" });
        expect(Notification.create).toHaveBeenCalledWith(expect.objectContaining({ recipient: coachId, type: "coaching_form_clip" }));

        // Not a video: file and record go.
        start.mockResolvedValue(Buffer.from("%PDF-1.7 not a video"));
        await expect(clips.finishUpload({ memberId, tenant, clipId: String(clip._id), now: NOW })).rejects.toMatchObject({ code: "CLIP_NOT_VIDEO" });
        expect(remove).toHaveBeenCalledWith(String(tenant._id), "clip-a.mp4");
        expect(drop).toHaveBeenCalled();

        // iPhone camera files (QuickTime brand) are accepted; a HEIC photo is not.
        start.mockResolvedValue(Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from("ftypqt  "), Buffer.alloc(20)]));
        vi.spyOn(FormClip, "findOne").mockReturnValueOnce(query(clip));
        await expect(clips.finishUpload({ memberId, tenant, clipId: String(clip._id), now: NOW })).resolves.toMatchObject({ clip: { status: "ready" } });
        start.mockResolvedValue(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(20)]));
        await expect(clips.finishUpload({ memberId, tenant, clipId: String(clip._id), now: NOW })).rejects.toMatchObject({ code: "CLIP_NOT_VIDEO" });

        // Size different from what was signed: refused the same way.
        info.mockResolvedValue({ size: 999 });
        await expect(clips.finishUpload({ memberId, tenant, clipId: String(clip._id), now: NOW })).rejects.toMatchObject({ code: "CLIP_NOT_VIDEO" });

        // Never uploaded.
        info.mockResolvedValue(null);
        await expect(clips.finishUpload({ memberId, tenant, clipId: String(clip._id), now: NOW })).rejects.toMatchObject({ code: "CLIP_NOT_UPLOADED" });
    });
});

describe("member sends a clip in parts", () => {
    const MB = 1024 * 1024;
    const body = { exercise: "Squat", note: "", sizeBytes: 12 * MB, multipart: true, durationSeconds: 42 };
    const setup = () => {
        vi.spyOn(Member, "findById").mockReturnValue(query({ _id: memberId, pt_subscriptions: [PT], subscriptions: [] }));
        vi.spyOn(FormClip, "countDocuments").mockReturnValue(query(0));
        const create = vi.spyOn(FormClip, "create").mockImplementation(async (doc) => ({ _id: oid(), status: "uploading", createdAt: NOW, ...doc }));
        vi.spyOn(storageService, "startMultipart").mockResolvedValue("up-1");
        const urls = vi.spyOn(storageService, "getPartUrls").mockImplementation(async (_t, _k, _u, sizes) => sizes.map((_, i) => `https://r2/part${i + 1}`));
        return { create, urls };
    };

    it("gives one signed link per 5 MB part, up to 100 MB and 60 seconds", async () => {
        const { create, urls } = setup();
        const out = await clips.startUpload({ memberId, tenant, body, now: NOW });
        expect(out.upload).toMatchObject({ mode: "parts", partBytes: 5 * MB });
        expect(out.upload.parts.map((p) => p.size)).toEqual([5 * MB, 5 * MB, 2 * MB]);
        expect(out.upload.parts[2]).toMatchObject({ partNumber: 3, url: "https://r2/part3" });
        expect(create.mock.calls[0][0].uploadId).toBe("up-1");
        expect(urls.mock.calls[0][3]).toEqual([5 * MB, 5 * MB, 2 * MB]);

        const full = await clips.startUpload({ memberId, tenant, body: { ...body, sizeBytes: 100 * MB }, now: NOW });
        expect(full.upload.parts).toHaveLength(20);
        await expect(clips.startUpload({ memberId, tenant, body: { ...body, sizeBytes: 100 * MB + 1 }, now: NOW })).rejects.toMatchObject({ code: "CLIP_TOO_BIG" });
        await expect(clips.startUpload({ memberId, tenant, body: { ...body, durationSeconds: 75 }, now: NOW })).rejects.toMatchObject({ code: "CLIP_TOO_LONG" });
    });

    it("joins the parts before checking the file, and refuses a missing part", async () => {
        const clip = { _id: oid(), memberId, key: "clip-b.mp4", sizeBytes: 12 * MB, uploadId: "up-1", status: "uploading", createdAt: NOW };
        vi.spyOn(FormClip, "findOne").mockReturnValue(query(clip));
        vi.spyOn(Member, "findById").mockReturnValue(query({ _id: memberId, current_couch: coachId }));
        const complete = vi.spyOn(storageService, "completeMultipart").mockResolvedValue();
        vi.spyOn(FormClip, "updateOne").mockReturnValue(query({}));
        vi.spyOn(storageService, "objectInfo").mockResolvedValue({ size: 12 * MB });
        vi.spyOn(storageService, "readStart").mockResolvedValue(MP4_HEAD);
        vi.spyOn(FormClip, "findOneAndUpdate").mockReturnValue(query({ ...clip, status: "ready" }));

        const parts = [{ partNumber: 2, etag: "b" }, { partNumber: 1, etag: "a" }, { partNumber: 3, etag: "c" }];
        await expect(clips.finishUpload({ memberId, tenant, clipId: String(clip._id), parts, now: NOW })).resolves.toMatchObject({ clip: { status: "ready" } });
        expect(complete).toHaveBeenCalledWith(String(tenant._id), "clip-b.mp4", "up-1", [parts[1], parts[0], parts[2]]);

        complete.mockClear();
        await expect(clips.finishUpload({ memberId, tenant, clipId: String(clip._id), parts: parts.slice(0, 2), now: NOW })).rejects.toMatchObject({ code: "CLIP_NOT_UPLOADED" });
        expect(complete).not.toHaveBeenCalled();
    });

    it("cancel (delete) drops the stored parts before the record", async () => {
        const clip = { _id: oid(), memberId, key: "clip-c.mp4", uploadId: "up-9", status: "uploading" };
        vi.spyOn(FormClip, "findOne").mockReturnValue(query(clip));
        const order = [];
        vi.spyOn(storageService, "abortMultipart").mockImplementation(async (_t, key, id) => { order.push(`abort:${key}:${id}`); });
        vi.spyOn(storageService, "deleteFile").mockImplementation(async () => { order.push("file"); });
        vi.spyOn(FormClip, "deleteOne").mockImplementation(() => { order.push("record"); return query({}); });
        await clips.deleteForMember({ memberId, tenant, clipId: String(clip._id) });
        expect(order).toEqual(["abort:clip-c.mp4:up-9", "file", "record"]);
    });
});

describe("staff", () => {
    const coach = { id: String(coachId), role: "Coach", tenantId: String(tenant._id) };

    it("gives the coach watch links only while PT is active, and never to another coach", async () => {
        vi.spyOn(Tenant, "findById").mockReturnValue(query(tenant));
        const find = vi.spyOn(Member, "findById").mockReturnValue(query({ _id: memberId, current_couch: coachId, pt_subscriptions: [PT], subscriptions: [] }));
        vi.spyOn(FormClip, "find").mockReturnValue(query([{ _id: oid(), key: "clip-a.mp4", status: "ready", createdAt: NOW }]));
        const sign = vi.spyOn(storageService, "getSignedUrl").mockResolvedValue("https://r2/watch");

        const out = await clips.listForStaff(coach, String(memberId));
        expect(out.clips[0]).toMatchObject({ url: "https://r2/watch", status: "ready" });
        expect(sign).toHaveBeenCalledWith(String(tenant._id), "clip-a.mp4", 3600);

        await expect(clips.listForStaff({ ...coach, id: String(oid()) }, String(memberId))).rejects.toMatchObject({ status: 403 });
        find.mockReturnValue(query({ _id: memberId, current_couch: coachId, pt_subscriptions: [], subscriptions: [] }));
        sign.mockClear();
        expect(await clips.listForStaff(coach, String(memberId))).toEqual({ activePt: false, clips: [] });
        expect(sign).not.toHaveBeenCalled();
    });

    it("lets the coach delete a video they no longer need, keeping the clip and its note", async () => {
        vi.spyOn(Tenant, "findById").mockReturnValue(query(tenant));
        const find = vi.spyOn(Member, "findById").mockReturnValue(query({ _id: memberId, current_couch: coachId, pt_subscriptions: [PT], subscriptions: [] }));
        const clip = { _id: oid(), memberId, key: "clip-a.mp4", status: "ready", createdAt: NOW, coachFeedback: { text: "Knees out", coachName: "Omar" } };
        vi.spyOn(FormClip, "findOne").mockReturnValue(query(clip));
        const order = [];
        vi.spyOn(storageService, "deleteFile").mockImplementation(async (_t, key) => { order.push(`file:${key}`); });
        const update = vi.spyOn(FormClip, "updateOne").mockImplementation((filter, change) => { order.push(change.$set.status); return query({}); });

        const out = await clips.removeVideoForStaff(coach, String(memberId), String(clip._id));
        expect(order).toEqual(["file:clip-a.mp4", "removed"]);
        expect(update.mock.calls[0][0]).toEqual({ _id: clip._id, status: "ready" });
        expect(out.clip).toMatchObject({ status: "removed", url: null, feedback: { text: "Knees out" } });

        // A removed clip still lists, without a link; the file is not signed again.
        vi.spyOn(FormClip, "find").mockReturnValue(query([{ ...clip, status: "removed" }]));
        const sign = vi.spyOn(storageService, "getSignedUrl").mockResolvedValue("https://r2/watch");
        expect((await clips.listForStaff(coach, String(memberId))).clips[0]).toMatchObject({ status: "removed", url: null });
        expect(sign).not.toHaveBeenCalled();

        // Another coach, or PT over: refused.
        await expect(clips.removeVideoForStaff({ ...coach, id: String(oid()) }, String(memberId), String(clip._id))).rejects.toMatchObject({ status: 403 });
        find.mockReturnValue(query({ _id: memberId, current_couch: coachId, pt_subscriptions: [], subscriptions: [] }));
        await expect(clips.removeVideoForStaff(coach, String(memberId), String(clip._id))).rejects.toMatchObject({ status: 403 });
    });

    it("lets the coach leave a note on a clip and tells the member", async () => {
        vi.spyOn(Tenant, "findById").mockReturnValue(query(tenant));
        vi.spyOn(Member, "findById").mockReturnValue(query({ _id: memberId, current_couch: coachId, pt_subscriptions: [PT], subscriptions: [] }));
        vi.spyOn(User, "findById").mockReturnValue(query({ name: "Omar" }));
        vi.spyOn(FormClip, "findOne").mockReturnValue(query({ coachFeedback: null }));
        const update = vi.spyOn(FormClip, "updateOne").mockReturnValue(query({}));
        const out = await workoutFeedback.saveFeedback(coach, { memberId: String(memberId), kind: "clip", logId: String(oid()), text: "Push the knees out", now: NOW });
        expect(out.feedback.text).toBe("Push the knees out");
        expect(update).toHaveBeenCalled();
        expect(push.notifyMember).toHaveBeenCalledWith(memberId, "coach_feedback_clip", { coach: "Omar" });
    });
});

describe("cleanup job", () => {
    function setup(settings, due) {
        vi.spyOn(FormClip, "distinct").mockReturnValue(query([tenant._id]));
        vi.spyOn(Tenant, "findById").mockReturnValue(query({ settings }));
        const find = vi.spyOn(FormClip, "find").mockReturnValue(query(due));
        return find;
    }

    it("deletes the file before the record, using the retention set now", async () => {
        const find = setup({ coaching: { formClipDays: 30 } }, [{ _id: oid(), key: "clip-a.mp4" }]);
        const order = [];
        vi.spyOn(storageService, "deleteFile").mockImplementation(async () => { order.push("file"); });
        vi.spyOn(FormClip, "deleteOne").mockImplementation(() => { order.push("record"); return query({}); });

        expect(await clips.runFormClipCleanup(NOW)).toEqual({ deleted: 1, failed: 0 });
        expect(order).toEqual(["file", "record"]);
        const or = find.mock.calls[0][0].$or;
        expect(or[1]).toEqual({ createdAt: { $lt: new Date(NOW.getTime() - 30 * DAY) } });
    });

    it("never deletes finished clips when the gym keeps them, and keeps the record when R2 fails", async () => {
        const find = setup({ coaching: { formClipDays: null } }, [{ _id: oid(), key: "clip-a.mp4" }]);
        vi.spyOn(storageService, "deleteFile").mockRejectedValue(new Error("R2 down"));
        const drop = vi.spyOn(FormClip, "deleteOne").mockReturnValue(query({}));

        expect(await clips.runFormClipCleanup(NOW)).toEqual({ deleted: 0, failed: 1 });
        expect(drop).not.toHaveBeenCalled();
        // Only unfinished uploads are due when clips are kept.
        expect(find.mock.calls[0][0].$or).toEqual([{ status: "uploading", createdAt: { $lt: new Date(NOW.getTime() - DAY) } }]);
    });
});

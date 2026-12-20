import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

// Loaded through require so the spies reach the copies the services use.
const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const storageService = require("../services/storageService");
const logger = require("../utils/logger");
const User = require("../models/User");
const Member = require("../models/Member");
const { replacePhoto, removePhoto, staffPhotoOwner } = require("../services/profilePhoto");
const { uploadAppPhoto, deleteAppPhoto } = require("../controllers/memberPortalController");

const oid = () => new mongoose.Types.ObjectId();

function query(value) {
    const q = {
        select: vi.fn(() => q),
        lean: vi.fn(() => q),
        exec: vi.fn(() => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value))),
        then: (resolve, reject) => q.exec().then(resolve, reject),
    };
    return q;
}

function mockRes() {
    const res = {};
    res.status = vi.fn(() => res);
    res.json = vi.fn(() => res);
    return res;
}

function stubStorage(newKey = "staff-new.jpg") {
    return {
        persist: vi.spyOn(storageService, "persistUpload").mockResolvedValue(newKey),
        del: vi.spyOn(storageService, "deleteFile").mockResolvedValue(true),
    };
}

afterEach(() => vi.restoreAllMocks());

describe("replacing a picture", () => {
    const tenantId = oid();
    const file = { filename: "staff-new.jpg" };

    it("saves the new key, then deletes the old file", async () => {
        const { persist, del } = stubStorage();
        const update = vi.spyOn(User, "findOneAndUpdate").mockReturnValue(query({ photo: "staff-old.jpg" }));
        const key = await replacePhoto({ model: User, filter: { _id: "u1" }, field: "photo", tenantId, file });
        expect(key).toBe("staff-new.jpg");
        expect(persist).toHaveBeenCalledWith(String(tenantId), file);
        expect(update).toHaveBeenCalledWith({ _id: "u1" }, { $set: { photo: "staff-new.jpg" } }, { new: false });
        expect(del).toHaveBeenCalledTimes(1);
        expect(del).toHaveBeenCalledWith(String(tenantId), "staff-old.jpg");
    });

    it("deletes nothing old on the first picture", async () => {
        const { del } = stubStorage();
        vi.spyOn(User, "findOneAndUpdate").mockReturnValue(query({ photo: null }));
        await replacePhoto({ model: User, filter: { _id: "u1" }, field: "photo", tenantId, file });
        expect(del).not.toHaveBeenCalled();
    });

    it("deletes the new file and keeps the old one when the save fails", async () => {
        const { del } = stubStorage();
        vi.spyOn(User, "findOneAndUpdate").mockReturnValue(query(new Error("db down")));
        await expect(replacePhoto({ model: User, filter: { _id: "u1" }, field: "photo", tenantId, file })).rejects.toThrow("db down");
        expect(del).toHaveBeenCalledTimes(1);
        expect(del).toHaveBeenCalledWith(String(tenantId), "staff-new.jpg");
    });

    it("keeps the new picture and reports the old file when storage does not delete it", async () => {
        const { del } = stubStorage();
        del.mockResolvedValue(false);
        const error = vi.spyOn(logger, "error").mockImplementation(() => {});
        vi.spyOn(User, "findOneAndUpdate").mockReturnValue(query({ photo: "staff-old.jpg" }));
        await expect(replacePhoto({ model: User, filter: { _id: "u1" }, field: "photo", tenantId, file })).resolves.toBe("staff-new.jpg");
        expect(error).toHaveBeenCalledWith("storage", expect.any(String), { tenantId: String(tenantId), key: "staff-old.jpg" });
    });

    it("refuses an empty upload before touching storage", async () => {
        const { persist } = stubStorage();
        await expect(replacePhoto({ model: User, filter: {}, field: "photo", tenantId, file: null })).rejects.toMatchObject({ statusCode: 400 });
        expect(persist).not.toHaveBeenCalled();
    });

    it("removes the picture and its file", async () => {
        const { del } = stubStorage();
        const update = vi.spyOn(User, "findOneAndUpdate").mockReturnValue(query({ photo: "staff-old.jpg" }));
        await expect(removePhoto({ model: User, filter: { _id: "u1" }, field: "photo", tenantId })).resolves.toBe(true);
        expect(update).toHaveBeenCalledWith({ _id: "u1" }, { $set: { photo: null } }, { new: false });
        expect(del).toHaveBeenCalledWith(String(tenantId), "staff-old.jpg");
    });
});

describe("who can see a staff picture", () => {
    const home = oid();
    const other = oid();
    const owner = { tenantId: home, role: "Coach", memberships: [{ tenantId: home, role: "Coach", status: "active" }] };

    it("shows it to staff at a gym the person works at, and to nobody else", async () => {
        vi.spyOn(User, "findOne").mockReturnValue(query(owner));
        expect(await staffPhotoOwner("staff-a.jpg", String(home))).toBe(owner);
        expect(await staffPhotoOwner("staff-a.jpg", String(other))).toBeNull();
    });

    it("finds nothing for a member's own app picture", async () => {
        const find = vi.spyOn(User, "findOne").mockReturnValue(query(null));
        expect(await staffPhotoOwner("mapp-x.jpg", String(home))).toBeNull();
        expect(find).toHaveBeenCalledWith({ photo: "mapp-x.jpg" });
    });
});

describe("the member's own app picture", () => {
    const tenantId = String(oid());
    const memberId = String(oid());
    const req = (file) => ({ file, memberAuth: { memberId, tenantId } });

    it("is stored as appPhoto, never the gym's check-in photo, and comes back as a signed link", async () => {
        const { del } = stubStorage("mapp-new.jpg");
        vi.spyOn(storageService, "getSignedUrl").mockResolvedValue("https://r2.test/mapp-new.jpg?sig");
        const update = vi.spyOn(Member, "findOneAndUpdate").mockReturnValue(query({ appPhoto: "mapp-old.jpg" }));
        const res = mockRes();
        await uploadAppPhoto(req({ filename: "mapp-new.jpg" }), res);
        expect(update).toHaveBeenCalledWith({ _id: memberId }, { $set: { appPhoto: "mapp-new.jpg" } }, { new: false });
        expect(JSON.stringify(update.mock.calls)).not.toContain('"photo"');
        expect(del).toHaveBeenCalledWith(tenantId, "mapp-old.jpg");
        expect(res.json).toHaveBeenCalledWith({ photoUrl: "https://r2.test/mapp-new.jpg?sig" });
    });

    it("says what is wrong when no file came", async () => {
        stubStorage();
        const res = mockRes();
        await uploadAppPhoto(req(undefined), res);
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it("removes it and deletes the file", async () => {
        const { del } = stubStorage();
        vi.spyOn(Member, "findOneAndUpdate").mockReturnValue(query({ appPhoto: "mapp-old.jpg" }));
        const res = mockRes();
        await deleteAppPhoto(req(), res);
        expect(del).toHaveBeenCalledWith(tenantId, "mapp-old.jpg");
        expect(res.json).toHaveBeenCalledWith({ photoUrl: null });
    });
});

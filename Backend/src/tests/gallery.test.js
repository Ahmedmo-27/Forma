import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";
import mongoose from "mongoose";

const requireCjs = createRequire(import.meta.url);
const GalleryPhoto = requireCjs("../models/GalleryPhoto");
const Location = requireCjs("../models/Location");
const storageService = requireCjs("../services/storageService");
const gallery = requireCjs("../services/memberApp/gallery");

const oid = () => new mongoose.Types.ObjectId();

function query(value) {
    const q = {
        select: vi.fn(() => q),
        sort: vi.fn(() => q),
        lean: vi.fn(() => q),
        exec: vi.fn(() => Promise.resolve(value)),
    };
    return q;
}

afterEach(() => vi.restoreAllMocks());

describe("member gallery", () => {
    const maadi = { _id: oid(), name: "Maadi" };
    const zayed = { _id: oid(), name: "Zayed" };
    const empty = { _id: oid(), name: "Empty" };
    const tenant = (gallerySettings) => ({ _id: oid(), settings: { memberApp: { gallery: gallerySettings } } });

    it("shows picked branches in the owner's order, with visible photos only", async () => {
        vi.spyOn(Location, "find").mockImplementation(() => query([maadi, zayed, empty]));
        const photoFind = vi.spyOn(GalleryPhoto, "find").mockImplementation(() => query([
            { _id: oid(), locationId: maadi._id, key: "gal-1.jpg" },
            { _id: oid(), locationId: zayed._id, key: "gal-2.jpg" },
        ]));
        vi.spyOn(storageService, "getSignedUrl").mockImplementation(async (_t, key) => `https://signed/${key}`);

        const out = await gallery.memberGallery(tenant({ enabled: true, locationIds: [zayed._id, maadi._id, empty._id] }));

        expect(photoFind.mock.calls[0][0]).toMatchObject({ hidden: { $ne: true } });
        expect(out.enabled).toBe(true);
        expect(out.branches.map((b) => b.name)).toEqual(["Zayed", "Maadi"]); // no photos: left out
        expect(out.branches[0].photos[0].url).toBe("https://signed/gal-2.jpg");
    });

    it("is empty when the gallery is off or no branch is picked", async () => {
        const find = vi.spyOn(GalleryPhoto, "find");
        expect(await gallery.memberGallery(tenant({ enabled: false, locationIds: [maadi._id] }))).toEqual({ enabled: false, branches: [] });
        expect(await gallery.memberGallery(tenant({ enabled: true, locationIds: [] }))).toEqual({ enabled: true, branches: [] });
        expect(find).not.toHaveBeenCalled();
    });

    it("refuses a photo once a branch is full", async () => {
        vi.spyOn(Location, "findById").mockImplementation(() => query(maadi));
        vi.spyOn(GalleryPhoto, "countDocuments").mockResolvedValue(gallery.MAX_PER_BRANCH);
        const persist = vi.spyOn(storageService, "persistUpload");
        await expect(gallery.addPhoto({ tenantId: oid(), id: oid() }, String(maadi._id), { buffer: Buffer.from("x") }))
            .rejects.toMatchObject({ code: "GALLERY_FULL" });
        expect(persist).not.toHaveBeenCalled();
    });
});

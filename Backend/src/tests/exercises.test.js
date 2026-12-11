import { describe, it, expect, vi, afterEach } from "vitest";
import ReferenceExercise from "../models/ReferenceExercise";
import CustomExercise from "../models/CustomExercise";
import ExerciseDeviceLink from "../models/ExerciseDeviceLink";
import MaintenanceItem from "../models/MaintenanceItem";
import { searchExercises, scoreExercise, buildFilter } from "../services/exercises/exerciseSearch";
import { classifyExercise } from "../utils/exerciseTaxonomy";
import { isPlatformMediaKey, platformMediaUrl } from "../utils/exerciseMedia";
import express from "express";
import { createRequire } from "module";
import equipmentSeed from "../data/exercises/reference_equipment.json";
import { validateAll, prepareReferenceExercise } from "../scripts/seedExercises";
import { createCustomExerciseSchema, updateCustomExerciseSchema, exerciseDevicesSchema } from "../validation/schemas";
import exerciseController from "../controllers/exerciseController";
import seed from "../data/exercises/reference_exercises.json";

const requireCjs = createRequire(import.meta.url);
const { runWithTenant } = requireCjs("../context/tenantContext");
// The same module instances the routes and controllers require, so spies reach them.
const storageService = requireCjs("../services/storageService");
const mediaRoutes = requireCjs("../routes/mediaRoutes");

const ex = (id, en, ar, extra = {}) => ({
    _id: id, slug: id, name: { en, ar }, aliases: { en: [], ar: [] }, primaryMuscle: "chest", secondaryMuscles: [],
    movement: "push", equipmentType: "barbell", trackingType: "reps_weight", level: "beginner", archived: false, ...extra,
});
const limited = (rows) => ({ limit: () => ({ lean: async () => rows }) });
const chain = (rows) => ({ select: () => ({ ...limited(rows), sort: () => limited(rows) }) });
const leanOf = (rows) => ({ lean: async () => rows, select: () => ({ lean: async () => rows }) });
const res = () => {
    const r = { statusCode: 200, body: null };
    r.status = (c) => { r.statusCode = c; return r; };
    r.json = (b) => { r.body = b; return r; };
    return r;
};

afterEach(() => vi.restoreAllMocks());

describe("reference exercise seed", () => {
    it("has the full library and every exercise passes the model", async () => {
        expect(seed.length).toBeGreaterThanOrEqual(850);
        const { prepared, errors } = await validateAll(seed);
        expect(errors).toEqual([]);
        expect(prepared.length).toBe(seed.length);
    });

    it("gives every exercise an English name, and every popular one an Arabic name", () => {
        expect(seed.filter((e) => !e.name.en).map((e) => e.slug)).toEqual([]);
        expect(seed.filter((e) => e.popular && !e.name.ar).map((e) => e.slug)).toEqual([]);
        expect(seed.filter((e) => e.popular).length).toBeGreaterThanOrEqual(250);
    });

    it("has unique slugs, valid photo keys and only known equipment", () => {
        expect(new Set(seed.map((e) => e.slug)).size).toBe(seed.length);
        const keys = new Set(equipmentSeed.map((q) => q.slug));
        expect(seed.filter((e) => e.equipmentKey && !keys.has(e.equipmentKey)).map((e) => e.slug)).toEqual([]);
        const badKeys = seed.flatMap((e) => e.images.map((i) => i.key)).filter((k) => !isPlatformMediaKey(k));
        expect(badKeys).toEqual([]);
        expect(seed.filter((e) => e.images.length).length).toBeGreaterThan(850);
    });

    it("keeps the dataset's Air Bike (a crunch) apart from the cardio air bike", () => {
        const crunch = seed.find((e) => e.slug === "bicycle_crunch");
        const bike = seed.find((e) => e.slug === "air_bike");
        expect(crunch.sourceRef.datasetId).toBe("Air_Bike");
        expect(bike).toMatchObject({ equipmentKey: "air_bike", primaryMuscle: "cardio" });
    });

    it("gives every equipment type a name in both languages", () => {
        expect(equipmentSeed.length).toBeGreaterThanOrEqual(60);
        expect(equipmentSeed.filter((q) => !q.name.en || !q.name.ar).map((q) => q.slug)).toEqual([]);
    });

    it("builds search tokens from names and aliases", () => {
        const { doc } = prepareReferenceExercise(seed.find((e) => e.slug === "barbell_bench_press"));
        expect(doc.searchTokens).toEqual(expect.arrayContaining(["barbell", "بنش", "برس"]));
    });

    it("refuses an unknown muscle and a duplicate slug", async () => {
        const good = seed[0];
        const { errors } = await validateAll([good, { ...good }, { ...seed[1], primaryMuscle: "wings" }]);
        expect(errors).toHaveLength(2);
    });
});

describe("exercise search", () => {
    const noLinks = () => vi.spyOn(ExerciseDeviceLink, "find").mockReturnValue(leanOf([]));

    it("ranks a gym-floor alias match above a partial name match", async () => {
        noLinks();
        const bench = ex("a1", "Barbell Bench Press", "ضغط صدر مستوي بالبار", { aliases: { en: [], ar: ["بنش برس"] } });
        const incline = ex("a2", "Incline Barbell Bench Press", "ضغط صدر عالي بالبار", { aliases: { en: [], ar: ["بنش عالي"] } });
        vi.spyOn(ReferenceExercise, "find").mockReturnValue(chain([incline, bench]));
        vi.spyOn(CustomExercise, "find").mockReturnValue(chain([]));
        const { exercises } = await searchExercises({ query: "بنش برس" });
        expect(exercises[0].id).toBe("a1");
    });

    it("returns the requested page of results", async () => {
        noLinks();
        const rows = ["Row A", "Row B", "Row C"].map((n, i) => ex(`r${i}`, n, null));
        vi.spyOn(ReferenceExercise, "find").mockReturnValue(chain(rows));
        vi.spyOn(CustomExercise, "find").mockReturnValue(chain([]));
        const res2 = await searchExercises({ query: "row", limit: 2, page: 2 });
        expect(res2).toMatchObject({ total: 3, page: 2 });
        expect(res2.exercises.map((e) => e.id)).toEqual(["r2"]);
    });

    it("scores an exact name highest and treats Arabic spelling variants as equal", () => {
        expect(scoreExercise(ex("x", "Plank", "بلانك"), "plank")).toBeGreaterThan(99);
        expect(scoreExercise(ex("x", null, "رفعة ميتة"), "رفعه ميته")).toBeGreaterThan(99);
    });

    it("filters a muscle on primary or secondary muscles", async () => {
        noLinks();
        const find = vi.spyOn(ReferenceExercise, "find").mockReturnValue(chain([]));
        vi.spyOn(CustomExercise, "find").mockReturnValue(chain([]));
        await searchExercises({ muscle: "triceps" });
        expect(find.mock.calls[0][0].$and).toEqual([{ $or: [{ primaryMuscle: "triceps" }, { secondaryMuscles: "triceps" }] }]);
    });

    it("combines training-day, muscle group, equipment and photo filters", () => {
        const { filter } = buildFilter({ split: "pull", muscleGroup: "back", equipmentKey: "lat_pulldown_machine", hasImages: true, category: "strength" });
        expect(filter.archived).toBe(false);
        expect(filter.$and).toEqual(expect.arrayContaining([
            { splitTags: "pull" }, { muscleGroups: "back" }, { equipmentKey: "lat_pulldown_machine" },
            { "images.0": { $exists: true } }, { category: "strength" },
        ]));
    });

    it("lists the gym's own and popular exercises first when browsing", async () => {
        noLinks();
        vi.spyOn(ReferenceExercise, "find").mockReturnValue(chain([
            ex("r1", "Atlas Stones", null), ex("r2", "Zercher Squat", "سكوات زيرشر", { popular: true }),
        ]));
        vi.spyOn(CustomExercise, "find").mockReturnValue(chain([ex("c1", "Gym Row", null, { slug: undefined })]));
        const { exercises } = await searchExercises({});
        expect(exercises.map((e) => e.id)).toEqual(["c1", "r2", "r1"]);
    });

    it("returns a thumbnail URL for library photos and an authenticated one for uploads", async () => {
        noLinks();
        vi.spyOn(ReferenceExercise, "find").mockReturnValue(chain([
            ex("r1", "Plank", "بلانك", { images: [{ key: "exercises/fedb/plank/0.webp", source: "platform", position: "start" }] }),
        ]));
        vi.spyOn(CustomExercise, "find").mockReturnValue(chain([
            ex("64b0000000000000000000c1", "Gym Row", null, { slug: undefined, images: [{ key: "exr-abc.jpg", source: "upload", position: "demo" }] }),
        ]));
        const { exercises } = await searchExercises({ query: "a" });
        const byId = Object.fromEntries(exercises.map((e) => [e.id, e]));
        expect(byId.r1.thumbnail).toMatchObject({ url: "/media/exercises/fedb/plank/0.webp", auth: false, position: "start" });
        expect(byId["64b0000000000000000000c1"].thumbnail).toMatchObject({
            url: "/api/exercises/custom/64b0000000000000000000c1/images/exr-abc.jpg", auth: true,
        });
    });

    it("searches only the gym's exercises when kind=custom", async () => {
        noLinks();
        const refFind = vi.spyOn(ReferenceExercise, "find");
        vi.spyOn(CustomExercise, "find").mockReturnValue(chain([ex("c1", "Hammer Strength Row", null, { slug: undefined })]));
        const { exercises } = await searchExercises({ query: "row", kind: "custom" });
        expect(refFind).not.toHaveBeenCalled();
        expect(exercises[0]).toMatchObject({ kind: "custom", devices: [] });
    });

    it("attaches the gym's linked active machines", async () => {
        vi.spyOn(ReferenceExercise, "find").mockReturnValue(chain([ex("64b0000000000000000000e1", "Leg Press", "دفع الرجلين")]));
        vi.spyOn(CustomExercise, "find").mockReturnValue(chain([]));
        vi.spyOn(ExerciseDeviceLink, "find").mockReturnValue(leanOf([
            { exerciseKind: "reference", exerciseId: "64b0000000000000000000e1", equipmentIds: ["64b0000000000000000000d1", "64b0000000000000000000d2"] },
        ]));
        // d2 is inactive, so the query (active: true) doesn't return it.
        vi.spyOn(MaintenanceItem, "find").mockReturnValue(leanOf([{ _id: "64b0000000000000000000d1", title: "Leg press 1", locationId: "l1" }]));
        const { exercises } = await searchExercises({ query: "leg press" });
        expect(exercises[0].devices).toEqual([{ id: "64b0000000000000000000d1", title: "Leg press 1", locationId: "l1" }]);
    });
});

describe("exercise taxonomy", () => {
    const tags = (primaryMuscle, movement, extra = {}) => classifyExercise({ primaryMuscle, movement, secondaryMuscles: [], ...extra });

    it("puts each exercise on the right training days", () => {
        expect(tags("lats", "pull")).toEqual({ muscleGroup: "back", muscleGroups: ["back"], bodyRegion: "upper", splitTags: ["pull", "upper", "back"] });
        expect(tags("chest", "push").splitTags).toEqual(["push", "upper", "chest"]);
        expect(tags("triceps", "push").splitTags).toEqual(["push", "upper", "arms"]);
        expect(tags("biceps", "pull").splitTags).toEqual(["pull", "upper", "arms"]);
        expect(tags("quads", "squat").splitTags).toEqual(["legs", "lower"]);
        expect(tags("abs", "core")).toMatchObject({ bodyRegion: "core", splitTags: ["core"] });
    });

    it("keeps stretches and cardio off push and pull days", () => {
        expect(tags("chest", "mobility", { category: "stretching" }).splitTags).toEqual(["upper", "chest", "stretching"]);
        expect(tags("cardio", "cardio", { category: "cardio" }).splitTags).toEqual(["cardio"]);
    });

    it("lists every muscle group an exercise works", () => {
        expect(tags("chest", "push", { secondaryMuscles: ["triceps", "front_delts"] }).muscleGroups).toEqual(["chest", "arms", "shoulders"]);
    });

    it("is worked out on save, so a gym's own exercise gets it too", async () => {
        const doc = new CustomExercise({ tenantId: "64b000000000000000000777", name: { en: "Gym Row" }, primaryMuscle: "upper_back", movement: "pull", equipmentType: "machine", createdBy: "64b000000000000000000778" });
        await runWithTenant({ tenantId: "64b000000000000000000777" }, () => doc.validate());
        expect(doc.splitTags).toEqual(["pull", "upper", "back"]);
        expect(doc.bodyRegion).toBe("upper");
    });
});

describe("exercise media", () => {
    it("accepts only library photo keys", () => {
        expect(isPlatformMediaKey("exercises/fedb/barbell_squat/0.webp")).toBe(true);
        expect(isPlatformMediaKey("exercises/fedb/../secrets/0.webp")).toBe(false);
        expect(isPlatformMediaKey("exercises/fedb/barbell_squat/0.jpg")).toBe(false);
        expect(isPlatformMediaKey("64b0/photo.webp")).toBe(false);
    });

    it("uses EXERCISE_MEDIA_BASE_URL when set", () => {
        vi.stubEnv("EXERCISE_MEDIA_BASE_URL", "https://cdn.example.com/m/");
        expect(platformMediaUrl("exercises/fedb/plank/0.webp")).toBe("https://cdn.example.com/m/exercises/fedb/plank/0.webp");
        vi.unstubAllEnvs();
        expect(platformMediaUrl("exercises/fedb/plank/0.webp")).toBe("/media/exercises/fedb/plank/0.webp");
    });

    it("serves a library photo publicly with a long cache, and 404s a bad key without reading storage", async () => {
        const read = vi.spyOn(storageService, "readPlatformObject").mockResolvedValue({ buffer: Buffer.from("RIFF0000WEBPVP8 ") });
        const app = express();
        app.use("/media", mediaRoutes);
        const server = app.listen(0);
        const base = `http://127.0.0.1:${server.address().port}`;
        try {
            const ok = await fetch(`${base}/media/exercises/fedb/plank/0.webp`);
            expect(ok.status).toBe(200);
            expect(ok.headers.get("cache-control")).toContain("immutable");
            expect(read).toHaveBeenCalledWith("exercise-media/exercises/fedb/plank/0.webp");
            const bad = await fetch(`${base}/media/exercises/fedb/plank/0.svg`);
            expect(bad.status).toBe(404);
            expect(read).toHaveBeenCalledTimes(1);
        } finally {
            server.close();
            mediaRoutes._cache.clear();
        }
    });
});

describe("custom exercise validation", () => {
    const base = { name: { ar: "تجديف هامر" }, primaryMuscle: "upper_back", movement: "pull", equipmentType: "machine" };

    it("accepts an Arabic-only exercise", () => {
        expect(createCustomExerciseSchema.safeParse(base).success).toBe(true);
    });

    it("rejects a missing name, an unknown muscle and a non-https video link", () => {
        expect(createCustomExerciseSchema.safeParse({ ...base, name: {} }).success).toBe(false);
        expect(createCustomExerciseSchema.safeParse({ ...base, primaryMuscle: "wings" }).success).toBe(false);
        expect(createCustomExerciseSchema.safeParse({ ...base, mediaUrl: "http://example.com/v.mp4" }).success).toBe(false);
        expect(createCustomExerciseSchema.safeParse({ ...base, mediaUrl: "https://example.com/v.mp4" }).success).toBe(true);
    });

    it("rejects an empty update and accepts archiving alone", () => {
        expect(updateCustomExerciseSchema.safeParse({}).success).toBe(false);
        expect(updateCustomExerciseSchema.safeParse({ archived: true }).success).toBe(true);
    });

    it("caps device links at 20 valid ids", () => {
        expect(exerciseDevicesSchema.safeParse({ equipmentIds: ["nope"] }).success).toBe(false);
        expect(exerciseDevicesSchema.safeParse({ equipmentIds: Array(21).fill("64b0000000000000000000d1") }).success).toBe(false);
        expect(exerciseDevicesSchema.safeParse({ equipmentIds: [] }).success).toBe(true);
    });
});

describe("custom exercise permissions", () => {
    const me = "64b000000000000000000001";
    const other = "64b000000000000000000002";

    it("lets the creator and a Head Coach manage an exercise, but not another coach", () => {
        const exercise = { createdBy: me };
        expect(exerciseController.canManage({ user: { id: me, role: "Coach" } }, exercise)).toBe(true);
        expect(exerciseController.canManage({ user: { id: other, role: "Coach" } }, exercise)).toBe(false);
        expect(exerciseController.canManage({ user: { id: other, role: "Head Coach" } }, exercise)).toBe(true);
    });

    it("refuses another coach's archive with 403 and saves nothing", async () => {
        const save = vi.fn();
        vi.spyOn(CustomExercise, "findById").mockResolvedValue({ _id: "64b000000000000000000009", createdBy: me, save, archived: false });
        const r = res();
        await exerciseController.archiveCustom({ params: { id: "64b000000000000000000009" }, user: { id: other, role: "Coach" } }, r);
        expect(r.statusCode).toBe(403);
        expect(save).not.toHaveBeenCalled();
    });

    it("rejects an unknown kind and a malformed id with 400", async () => {
        const r1 = res();
        await exerciseController.getOne({ params: { kind: "global", id: "64b000000000000000000009" }, user: { id: me, role: "Coach" } }, r1);
        expect(r1.statusCode).toBe(400);
        const r2 = res();
        await exerciseController.getOne({ params: { kind: "custom", id: "nope" }, user: { id: me, role: "Coach" } }, r2);
        expect(r2.statusCode).toBe(400);
    });

    it("refuses another coach's picture upload with 403 and stores nothing", async () => {
        vi.spyOn(CustomExercise, "findById").mockResolvedValue({ _id: "64b000000000000000000009", createdBy: me, images: [] });
        const persist = vi.spyOn(storageService, "persistUpload");
        const r = res();
        await exerciseController.addImage({
            params: { id: "64b000000000000000000009" }, body: {}, file: { buffer: Buffer.from("x") }, user: { id: other, role: "Coach" },
        }, r);
        expect(r.statusCode).toBe(403);
        expect(persist).not.toHaveBeenCalled();
    });

    it("refuses a seventh picture", async () => {
        const images = Array.from({ length: 6 }, (_, i) => ({ key: `exr-${i}.jpg`, source: "upload" }));
        vi.spyOn(CustomExercise, "findById").mockResolvedValue({ _id: "64b000000000000000000009", createdBy: me, images });
        const persist = vi.spyOn(storageService, "persistUpload");
        const r = res();
        await exerciseController.addImage({
            params: { id: "64b000000000000000000009" }, body: {}, file: { buffer: Buffer.from("x") }, user: { id: me, role: "Coach" },
        }, r);
        expect(r.statusCode).toBe(400);
        expect(persist).not.toHaveBeenCalled();
    });

    it("serves only pictures that belong to the exercise", async () => {
        vi.spyOn(CustomExercise, "findById").mockReturnValue({
            select: () => ({ lean: async () => ({ _id: "64b000000000000000000009", tenantId: "t1", images: [{ key: "exr-a.jpg", source: "upload" }] }) }),
        });
        const read = vi.spyOn(storageService, "readObject");
        const r = res();
        await exerciseController.serveImage({ params: { id: "64b000000000000000000009", file: "photo-member.jpg" }, user: { id: me, role: "Coach" } }, r);
        expect(r.statusCode).toBe(404);
        expect(read).not.toHaveBeenCalled();
    });

    it("refuses to link a machine that isn't this gym's active machine", async () => {
        vi.spyOn(ReferenceExercise, "findById").mockReturnValue({ lean: async () => ({ _id: "64b0000000000000000000e1" }) });
        vi.spyOn(MaintenanceItem, "find").mockReturnValue(leanOf([]));
        const upsert = vi.spyOn(ExerciseDeviceLink, "findOneAndUpdate");
        const r = res();
        await exerciseController.setDevices({
            params: { kind: "reference", id: "64b0000000000000000000e1" },
            body: { equipmentIds: ["64b0000000000000000000d9"] },
            user: { id: me, role: "Coach" },
        }, r);
        expect(r.statusCode).toBe(400);
        expect(upsert).not.toHaveBeenCalled();
    });
});

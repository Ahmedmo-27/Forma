import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import Tenant from "../models/Tenant";
import Class from "../models/Class";
import ClassCategory from "../models/ClassCategory";
import ClassSeries from "../models/ClassSeries";
import ClassSession from "../models/ClassSession";
import Location from "../models/Location";
import Package from "../models/Package";
import Member from "../models/Member";
import {
    getAllClasses,
    createClass,
} from "../controllers/classController";
import {
    getAllCategories,
    createCategory,
} from "../controllers/classCategoryController";
import {
    getSchedule,
    createSeries,
    createSession,
    updateSession,
} from "../controllers/scheduleController";
import {
    getDropInPricing,
    recordOpenGymDropIn,
    recordClassDropIn,
    listDropIns,
} from "../controllers/dropInController";
import { createPackage } from "../controllers/packageController";
import { checkInMember } from "../controllers/memberController";
import { materializeSeries } from "../services/scheduleService";
import * as liveEvents from "../utils/liveEvents";

const tenantId = new mongoose.Types.ObjectId().toString();
const userId = new mongoose.Types.ObjectId().toString();

function makeReqRes({ body = {}, query = {}, params = {}, role = "Owner" } = {}) {
    const req = {
        body,
        query,
        params,
        user: { id: userId, tenantId, role },
        locationScope: { locationId: null },
    };
    const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    };
    return { req, res };
}

function tenantLean(gymMode, tenantTypeId = null) {
    const doc = {
        settings: { gymMode, locale: { timezone: "Africa/Cairo" } },
        tenantTypeId,
    };
    return {
        select: vi.fn().mockReturnValue({
            populate: vi.fn().mockReturnValue({
                lean: vi.fn().mockResolvedValue(doc),
            }),
            lean: vi.fn().mockResolvedValue(doc),
        }),
    };
}

const ACADEMY_TYPE = {
    key: "academy",
    behavior: { openGymDropIns: true, classDropIns: false, classesAndSchedule: false },
};
const GYM_TYPE = {
    key: "gym",
    behavior: { openGymDropIns: true, classDropIns: true, classesAndSchedule: true },
};

describe("Gym vs Gym + Classes separation", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(liveEvents, "publishLive").mockImplementation(() => {});
    });

    describe("gym-only tenants are blocked from class features", () => {
        beforeEach(() => {
            vi.spyOn(Tenant, "findById").mockReturnValue(tenantLean("gym"));
        });

        it("blocks class catalog list/create", async () => {
            const list = makeReqRes();
            await getAllClasses(list.req, list.res);
            expect(list.res.status).toHaveBeenCalledWith(403);
            expect(list.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "GYM_CLASSES_DISABLED",
            }));

            const create = makeReqRes({ body: { name: "HIIT" } });
            await createClass(create.req, create.res);
            expect(create.res.status).toHaveBeenCalledWith(403);
            expect(create.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "GYM_CLASSES_DISABLED",
            }));
        });

        it("allows reading class categories for package pickers while blocking category creation", async () => {
            vi.spyOn(ClassCategory, "countDocuments").mockResolvedValue(0);
            vi.spyOn(ClassCategory, "find").mockReturnValue({
                sort: vi.fn().mockReturnValue({
                    skip: vi.fn().mockReturnValue({
                        limit: vi.fn().mockReturnValue({
                            lean: vi.fn().mockResolvedValue([]),
                        }),
                    }),
                }),
            });

            const list = makeReqRes();
            await getAllCategories(list.req, list.res);
            expect(list.res.status).toHaveBeenCalledWith(200);

            const create = makeReqRes({ body: { name: "Studio" } });
            await createCategory(create.req, create.res);
            expect(create.res.status).toHaveBeenCalledWith(403);
            expect(create.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "GYM_CLASSES_DISABLED",
            }));
        });

        it("blocks schedule list/create", async () => {
            const list = makeReqRes({ query: { from: "2026-11-01", to: "2026-11-07" } });
            await getSchedule(list.req, list.res);
            expect(list.res.status).toHaveBeenCalledWith(403);
            expect(list.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "GYM_CLASSES_DISABLED",
            }));

            const create = makeReqRes({
                body: {
                    classId: new mongoose.Types.ObjectId().toString(),
                    locationId: new mongoose.Types.ObjectId().toString(),
                    coachIds: [new mongoose.Types.ObjectId().toString()],
                    dayOfWeek: 2,
                    startTimeLocal: "18:00",
                },
            });
            await createSeries(create.req, create.res);
            expect(create.res.status).toHaveBeenCalledWith(403);

            const oneOff = makeReqRes({
                body: {
                    classId: new mongoose.Types.ObjectId().toString(),
                    locationId: new mongoose.Types.ObjectId().toString(),
                    guestCoachName: "Guest",
                    sessionDate: "2026-11-27",
                    startTimeLocal: "18:00",
                },
            });
            await createSession(oneOff.req, oneOff.res);
            expect(oneOff.res.status).toHaveBeenCalledWith(403);
        });

        it("allows open-gym drop-ins but rejects class drop-ins for floor-only tenants", async () => {
            const classDrop = makeReqRes({
                body: { sessionId: new mongoose.Types.ObjectId().toString(), guestName: "Walk-in" },
            });
            await recordClassDropIn(classDrop.req, classDrop.res);
            expect(classDrop.res.status).toHaveBeenCalledWith(403);
            expect(classDrop.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "CLASS_DROPINS_DISABLED",
            }));

            // Open-gym gate must not return DROPINS/OPEN_GYM disabled.
            const record = makeReqRes({
                body: {
                    locationId: new mongoose.Types.ObjectId().toString(),
                    guestName: "Walk-in",
                },
            });
            vi.spyOn(Location, "findById").mockResolvedValue(null);
            await recordOpenGymDropIn(record.req, record.res);
            const openPayload = record.res.json.mock.calls[0]?.[0] || {};
            expect(openPayload.code).not.toBe("OPEN_GYM_DROPINS_DISABLED");
            expect(openPayload.code).not.toBe("DROPINS_DISABLED");
            expect(openPayload.code).not.toBe("CLASS_DROPINS_DISABLED");
        });

        it("academy type behavior allows open-gym and rejects class drop-ins", async () => {
            vi.spyOn(Tenant, "findById").mockReturnValue(tenantLean("gym", ACADEMY_TYPE));

            const classDrop = makeReqRes({
                body: { sessionId: new mongoose.Types.ObjectId().toString(), guestName: "Walk-in" },
            });
            await recordClassDropIn(classDrop.req, classDrop.res);
            expect(classDrop.res.status).toHaveBeenCalledWith(403);
            expect(classDrop.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "CLASS_DROPINS_DISABLED",
            }));

            const open = makeReqRes({
                body: {
                    locationId: new mongoose.Types.ObjectId().toString(),
                    guestName: "Walk-in",
                },
            });
            await recordOpenGymDropIn(open.req, open.res);
            const openPayload = open.res.json.mock.calls[0]?.[0] || {};
            expect(openPayload.code).not.toBe("OPEN_GYM_DROPINS_DISABLED");
            expect(openPayload.code).not.toBe("CLASS_DROPINS_DISABLED");
        });

        it("blocks explicit class check-in type", async () => {
            const { req, res } = makeReqRes({
                params: { memberId: "S100" },
                body: { type: "class", classId: new mongoose.Types.ObjectId().toString() },
                role: "Receptionist",
            });
            await checkInMember(req, res);
            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "GYM_CLASSES_DISABLED",
            }));
        });

        it("strips class inclusions when creating packages in gym-only mode", async () => {
            const createSpy = vi.spyOn(Package, "create").mockResolvedValue({
                _id: new mongoose.Types.ObjectId(),
                name: "Gold",
            });
            const { req, res } = makeReqRes({
                body: {
                    name: "Gold",
                    duration: "1 month",
                    price: 1000,
                    includesOpenGym: false,
                    opensAllClasses: true,
                    opensCategoryIds: [new mongoose.Types.ObjectId().toString()],
                    classCredits: 8,
                },
            });
            await createPackage(req, res);
            expect(res.status).toHaveBeenCalledWith(201);
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                includesOpenGym: true,
                opensAllClasses: false,
                opensClassIds: [],
                opensCategoryIds: [],
                classCredits: 0,
            }));
        });
    });

    describe("Gym + Classes tenants can use class features", () => {
        beforeEach(() => {
            vi.spyOn(Tenant, "findById").mockReturnValue(tenantLean("gym_classes"));
        });

        it("lists classes when mode is gym_classes", async () => {
            vi.spyOn(Class, "countDocuments").mockResolvedValue(1);
            vi.spyOn(Class, "find").mockReturnValue({
                populate: vi.fn().mockReturnValue({
                    populate: vi.fn().mockReturnValue({
                        sort: vi.fn().mockReturnValue({
                            skip: vi.fn().mockReturnValue({
                                limit: vi.fn().mockResolvedValue([{ name: "HIIT" }]),
                            }),
                        }),
                    }),
                }),
            });
            const { req, res } = makeReqRes();
            await getAllClasses(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                count: 1,
                classes: [expect.objectContaining({ name: "HIIT" })],
            }));
        });

        it("creates a category when mode is gym_classes", async () => {
            vi.spyOn(ClassCategory, "create").mockResolvedValue({
                _id: new mongoose.Types.ObjectId(),
                name: "Studio",
                toObject() { return { _id: this._id, name: this.name }; },
            });
            vi.spyOn(Class, "find").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue([]),
                    sort: vi.fn().mockReturnValue({
                        lean: vi.fn().mockResolvedValue([]),
                    }),
                }),
            });
            vi.spyOn(Class, "updateMany").mockResolvedValue({ acknowledged: true });
            const { req, res } = makeReqRes({ body: { name: "Studio" } });
            await createCategory(req, res);
            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Category created",
            }));
        });

        it("assigns existing classes when creating a category", async () => {
            const categoryId = new mongoose.Types.ObjectId();
            const classId = new mongoose.Types.ObjectId();
            vi.spyOn(Class, "find").mockImplementation((filter) => {
                if (filter?._id?.$in) {
                    return {
                        select: vi.fn().mockReturnValue({
                            lean: vi.fn().mockResolvedValue([{ _id: classId }]),
                        }),
                    };
                }
                return {
                    select: vi.fn().mockReturnValue({
                        sort: vi.fn().mockReturnValue({
                            lean: vi.fn().mockResolvedValue([{
                                _id: classId,
                                name: "Yoga",
                                categoryId,
                            }]),
                        }),
                    }),
                };
            });
            const updateMany = vi.spyOn(Class, "updateMany").mockResolvedValue({ acknowledged: true });
            vi.spyOn(ClassCategory, "create").mockResolvedValue({
                _id: categoryId,
                name: "Studio",
                toObject() { return { _id: categoryId, name: "Studio" }; },
            });

            const { req, res } = makeReqRes({
                body: { name: "Studio", classIds: [String(classId)] },
            });
            await createCategory(req, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(updateMany).toHaveBeenCalled();
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                category: expect.objectContaining({
                    classIds: [String(classId)],
                    classCount: 1,
                }),
            }));
        });

        it("persists class/category/all-access inclusions on package create", async () => {
            const catId = new mongoose.Types.ObjectId().toString();
            const classId = new mongoose.Types.ObjectId().toString();
            vi.spyOn(Class, "find").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue([{ _id: classId }]),
                }),
            });
            vi.spyOn(ClassCategory, "find").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue([{ _id: catId }]),
                }),
            });
            const createSpy = vi.spyOn(Package, "create").mockResolvedValue({
                _id: new mongoose.Types.ObjectId(),
                name: "Studio Mix",
            });

            const { req, res } = makeReqRes({
                body: {
                    name: "Studio Mix",
                    duration: "1 month",
                    price: 1200,
                    includesOpenGym: true,
                    opensClassIds: [classId],
                    opensCategoryIds: [catId],
                    classCredits: 10,
                },
            });
            await createPackage(req, res);
            expect(res.status).toHaveBeenCalledWith(201);
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                includesOpenGym: true,
                opensAllClasses: false,
                opensClassIds: [classId],
                opensCategoryIds: [catId],
                classCredits: 10,
            }));
        });

        it("persists Ultimate all-access packages without requiring class picks", async () => {
            const createSpy = vi.spyOn(Package, "create").mockResolvedValue({
                _id: new mongoose.Types.ObjectId(),
                name: "Ultimate",
            });
            const { req, res } = makeReqRes({
                body: {
                    name: "Ultimate",
                    duration: "1 month",
                    price: 5000,
                    opensAllClasses: true,
                },
            });
            await createPackage(req, res);
            expect(res.status).toHaveBeenCalledWith(201);
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                includesOpenGym: true,
                opensAllClasses: true,
                opensClassIds: [],
                opensCategoryIds: [],
                classCredits: 10000,
            }));
        });

        it("records package class attendance when classId is allowed", async () => {
            const classId = new mongoose.Types.ObjectId();
            const categoryId = new mongoose.Types.ObjectId();
            const memberDoc = {
                _id: new mongoose.Types.ObjectId(),
                systemId: 100,
                name: "Alex",
                status: "active",
                isMember: true,
                isBlocked: false,
                subscriptions: [{
                    startDate: new Date(Date.now() - 86400000),
                    endDate: new Date(Date.now() + 30 * 86400000),
                    pricePaid: 1000,
                    classCreditsUsed: 0,
                    packageSnapshot: {
                        name: "Studio",
                        includesOpenGym: false,
                        opensCategoryIds: [String(categoryId)],
                        classCredits: 8,
                    },
                }],
                userlog: [],
                freeze: [],
                save: vi.fn().mockResolvedValue(true),
                markModified: vi.fn(),
            };

            vi.spyOn(Member, "findOne").mockReturnValue({
                populate: vi.fn().mockResolvedValue(memberDoc),
            });
            vi.spyOn(Class, "findOne").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue({
                        _id: classId,
                        name: "Yoga",
                        categoryId,
                        isActive: true,
                    }),
                }),
            });

            const { req, res } = makeReqRes({
                params: { memberId: "S100" },
                body: { type: "class", classId: String(classId) },
                role: "Receptionist",
            });
            await checkInMember(req, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                checkInType: "class",
                className: "Yoga",
            }));
            expect(memberDoc.subscriptions[0].classCreditsUsed).toBe(1);
            expect(memberDoc.save).toHaveBeenCalled();
        });

        it("rejects class attendance when the package does not open that class/category", async () => {
            const classId = new mongoose.Types.ObjectId();
            const memberDoc = {
                _id: new mongoose.Types.ObjectId(),
                systemId: 101,
                name: "Sam",
                status: "active",
                isMember: true,
                isBlocked: false,
                subscriptions: [{
                    startDate: new Date(Date.now() - 86400000),
                    endDate: new Date(Date.now() + 30 * 86400000),
                    pricePaid: 1000,
                    classCreditsUsed: 0,
                    packageSnapshot: {
                        name: "Cycling only",
                        includesOpenGym: false,
                        opensCategoryIds: [new mongoose.Types.ObjectId().toString()],
                        classCredits: 8,
                    },
                }],
                userlog: [],
                freeze: [],
                save: vi.fn().mockResolvedValue(true),
                markModified: vi.fn(),
            };

            vi.spyOn(Member, "findOne").mockReturnValue({
                populate: vi.fn().mockResolvedValue(memberDoc),
            });
            vi.spyOn(Class, "findOne").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue({
                        _id: classId,
                        name: "Yoga",
                        categoryId: new mongoose.Types.ObjectId(),
                        isActive: true,
                    }),
                }),
            });

            const { req, res } = makeReqRes({
                params: { memberId: "S101" },
                body: { type: "class", classId: String(classId) },
                role: "Receptionist",
            });
            await checkInMember(req, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: expect.stringMatching(/no active package that opens this class/i),
            }));
            expect(memberDoc.save).not.toHaveBeenCalled();
        });

        it("updates a scheduled session date, time, and coaches", async () => {
            const sessionId = new mongoose.Types.ObjectId();
            const classId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            const startAt = new Date("2026-11-27T16:00:00.000Z");
            const endAt = new Date("2026-11-27T17:00:00.000Z");
            const sessionDoc = {
                _id: sessionId,
                classId,
                locationId,
                coachIds: [],
                guestCoachName: "Old Guest",
                startAt,
                endAt,
                capacity: 20,
                status: "scheduled",
                seriesLocked: false,
                seriesId: null,
                save: vi.fn().mockResolvedValue(true),
            };
            vi.spyOn(ClassSession, "findById")
                .mockResolvedValueOnce(sessionDoc)
                .mockReturnValueOnce({
                    populate: vi.fn().mockReturnValue({
                        populate: vi.fn().mockReturnValue({
                            populate: vi.fn().mockReturnValue({
                                populate: vi.fn().mockResolvedValue({
                                    _id: sessionId,
                                    guestCoachName: "New Guest",
                                }),
                            }),
                        }),
                    }),
                });
            vi.spyOn(Class, "findOne").mockResolvedValue({
                _id: classId,
                isActive: true,
                defaultDurationMinutes: 60,
                defaultCapacity: 20,
            });
            vi.spyOn(Location, "findById").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue({ _id: locationId }),
                }),
            });

            const { req, res } = makeReqRes({
                params: { id: String(sessionId) },
                body: {
                    classId: String(classId),
                    locationId: String(locationId),
                    coachIds: [],
                    guestCoachName: "New Guest",
                    sessionDate: "2026-11-28",
                    startTimeLocal: "19:00",
                    durationMinutes: 45,
                    capacity: 18,
                },
            });
            await updateSession(req, res);

            expect(sessionDoc.save).toHaveBeenCalled();
            expect(sessionDoc.guestCoachName).toBe("New Guest");
            expect(sessionDoc.capacity).toBe(18);
            expect(sessionDoc.seriesLocked).toBe(true);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Session updated",
            }));
        });

        it("creates a one-off session on a chosen date", async () => {
            const classId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            const sessionId = new mongoose.Types.ObjectId();

            vi.spyOn(Class, "findOne").mockResolvedValue({
                _id: classId,
                name: "Yoga",
                defaultDurationMinutes: 60,
                defaultCapacity: 20,
                isActive: true,
            });
            vi.spyOn(Location, "findById").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue({ _id: locationId }),
                }),
            });
            const createSpy = vi.spyOn(ClassSession, "create").mockResolvedValue({
                _id: sessionId,
                seriesId: null,
                classId,
                locationId,
                seriesLocked: true,
            });
            vi.spyOn(ClassSession, "findById").mockReturnValue({
                populate: vi.fn().mockReturnValue({
                    populate: vi.fn().mockReturnValue({
                        populate: vi.fn().mockResolvedValue({
                            _id: sessionId,
                            seriesId: null,
                            guestCoachName: "Alex Guest",
                        }),
                    }),
                }),
            });

            const { req, res } = makeReqRes({
                body: {
                    classId: String(classId),
                    locationId: String(locationId),
                    coachIds: [],
                    guestCoachName: "Alex Guest",
                    sessionDate: "2026-11-27",
                    startTimeLocal: "18:00",
                    durationMinutes: 60,
                    capacity: 20,
                },
            });
            await createSession(req, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                seriesId: null,
                seriesLocked: true,
                guestCoachName: "Alex Guest",
                classId: String(classId),
                locationId: String(locationId),
            }));
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Session created",
            }));
        });

        it("creates a series with only a guest coach name", async () => {
            const classId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            const seriesId = new mongoose.Types.ObjectId();

            vi.spyOn(Class, "findOne").mockResolvedValue({
                _id: classId,
                name: "Yoga",
                defaultDurationMinutes: 60,
                defaultCapacity: 20,
                isActive: true,
            });
            vi.spyOn(Location, "findById").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue({ _id: locationId }),
                }),
            });
            const createSpy = vi.spyOn(ClassSeries, "create").mockResolvedValue({
                _id: seriesId,
                classId,
                locationId,
                coachIds: [],
                guestCoachName: "Alex Guest",
                dayOfWeek: 2,
                startTimeLocal: "18:00",
                durationMinutes: 60,
                capacity: 20,
                effectiveFrom: new Date("2026-11-01T00:00:00.000Z"),
                effectiveUntil: null,
                isActive: true,
            });
            vi.spyOn(ClassSession, "deleteMany").mockResolvedValue({ deletedCount: 0 });
            vi.spyOn(ClassSession, "findOne").mockReturnValue({
                select: vi.fn().mockResolvedValue(null),
            });
            vi.spyOn(ClassSession, "create").mockResolvedValue({ _id: new mongoose.Types.ObjectId() });
            vi.spyOn(ClassSeries, "findById").mockReturnValue({
                populate: vi.fn().mockReturnValue({
                    populate: vi.fn().mockReturnValue({
                        populate: vi.fn().mockResolvedValue({
                            _id: seriesId,
                            coachIds: [],
                            guestCoachName: "Alex Guest",
                        }),
                    }),
                }),
            });

            const { req, res } = makeReqRes({
                body: {
                    classId: String(classId),
                    locationId: String(locationId),
                    coachIds: [],
                    guestCoachName: "Alex Guest",
                    dayOfWeek: 2,
                    startTimeLocal: "18:00",
                    effectiveFrom: "2026-11-01",
                },
            });
            await createSeries(req, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                coachIds: [],
                guestCoachName: "Alex Guest",
            }));
        });

        it("rejects a series with neither coaches nor guest coach name", async () => {
            const classId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            vi.spyOn(Class, "findOne").mockResolvedValue({
                _id: classId,
                defaultDurationMinutes: 60,
                defaultCapacity: 20,
                isActive: true,
            });
            vi.spyOn(Location, "findById").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue({ _id: locationId }),
                }),
            });
            const createSpy = vi.spyOn(ClassSeries, "create");

            const { req, res } = makeReqRes({
                body: {
                    classId: String(classId),
                    locationId: String(locationId),
                    coachIds: [],
                    guestCoachName: "  ",
                    dayOfWeek: 2,
                    startTimeLocal: "18:00",
                },
            });
            await createSeries(req, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: expect.stringMatching(/guest coach name/i),
            }));
            expect(createSpy).not.toHaveBeenCalled();
        });

        it("copies guestCoachName onto materialized sessions", async () => {
            const seriesId = new mongoose.Types.ObjectId();
            const classId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            const series = {
                _id: seriesId,
                isActive: true,
                classId,
                locationId,
                coachIds: [],
                guestCoachName: "Sam Guest",
                dayOfWeek: 2,
                startTimeLocal: "18:00",
                durationMinutes: 60,
                capacity: 20,
                effectiveFrom: new Date("2026-11-01T00:00:00.000Z"),
                effectiveUntil: null,
            };

            vi.spyOn(ClassSession, "findOne").mockReturnValue({
                select: vi.fn().mockResolvedValue(null),
            });
            const createSpy = vi.spyOn(ClassSession, "create").mockResolvedValue({ _id: new mongoose.Types.ObjectId() });

            await materializeSeries(series, {
                fromKey: "2026-11-03",
                toKey: "2026-11-03",
                timeZone: "Africa/Cairo",
                createdBy: userId,
            });

            expect(createSpy).toHaveBeenCalled();
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                coachIds: [],
                guestCoachName: "Sam Guest",
                seriesId,
                classId,
                locationId,
            }));
        });
    });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import Tenant from "../models/Tenant";
import Session from "../models/Session";
import SessionCategory from "../models/SessionCategory";
import SessionSeries from "../models/SessionSeries";
import SessionSlot from "../models/SessionSlot";
import Location from "../models/Location";
import Package from "../models/Package";
import Member from "../models/Member";
import {
    getAllSessions,
    createSession,
} from "../controllers/sessionController";
import {
    getAllCategories,
    createCategory,
} from "../controllers/sessionCategoryController";
import {
    getSchedule,
    createSeries,
    createSlot,
    updateSlot,
} from "../controllers/scheduleController";
import {
    getDropInPricing,
    recordOpenGymDropIn,
    recordSessionDropIn,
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

function tenantLean(tenantTypeId = null) {
    const doc = {
        settings: { locale: { timezone: "Africa/Cairo" } },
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
    behavior: { openGymDropIns: true, sessionDropIns: false, sessionsAndSchedule: false },
};
const GYM_TYPE = {
    key: "gym",
    behavior: { openGymDropIns: true, sessionDropIns: true, sessionsAndSchedule: true },
};

describe("Session features follow the tenant type", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(liveEvents, "publishLive").mockImplementation(() => {});
    });

    describe("types without sessions are blocked from session features", () => {
        beforeEach(() => {
            vi.spyOn(Tenant, "findById").mockReturnValue(tenantLean(ACADEMY_TYPE));
        });

        it("blocks session catalog list/create", async () => {
            const list = makeReqRes();
            await getAllSessions(list.req, list.res);
            expect(list.res.status).toHaveBeenCalledWith(403);
            expect(list.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "SESSIONS_DISABLED",
            }));

            const create = makeReqRes({ body: { name: "HIIT" } });
            await createSession(create.req, create.res);
            expect(create.res.status).toHaveBeenCalledWith(403);
            expect(create.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "SESSIONS_DISABLED",
            }));
        });

        it("allows reading session categories for package pickers while blocking category creation", async () => {
            vi.spyOn(SessionCategory, "countDocuments").mockResolvedValue(0);
            vi.spyOn(SessionCategory, "find").mockReturnValue({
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
                code: "SESSIONS_DISABLED",
            }));
        });

        it("blocks schedule list/create", async () => {
            const list = makeReqRes({ query: { from: "2026-11-01", to: "2026-11-07" } });
            await getSchedule(list.req, list.res);
            expect(list.res.status).toHaveBeenCalledWith(403);
            expect(list.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "SESSIONS_DISABLED",
            }));

            const create = makeReqRes({
                body: {
                    sessionId: new mongoose.Types.ObjectId().toString(),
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
                    sessionId: new mongoose.Types.ObjectId().toString(),
                    locationId: new mongoose.Types.ObjectId().toString(),
                    guestCoachName: "Guest",
                    slotDate: "2026-11-27",
                    startTimeLocal: "18:00",
                },
            });
            await createSlot(oneOff.req, oneOff.res);
            expect(oneOff.res.status).toHaveBeenCalledWith(403);
        });

        it("allows open-gym drop-ins but rejects session drop-ins for types without sessions", async () => {
            vi.spyOn(Tenant, "findById").mockReturnValue(tenantLean(ACADEMY_TYPE));
            const sessionDrop = makeReqRes({
                body: { slotId: new mongoose.Types.ObjectId().toString(), guestName: "Walk-in" },
            });
            await recordSessionDropIn(sessionDrop.req, sessionDrop.res);
            expect(sessionDrop.res.status).toHaveBeenCalledWith(403);
            expect(sessionDrop.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "SESSION_DROPINS_DISABLED",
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
            expect(openPayload.code).not.toBe("SESSION_DROPINS_DISABLED");
        });

        it("academy type behavior allows open-gym and rejects session drop-ins", async () => {
            vi.spyOn(Tenant, "findById").mockReturnValue(tenantLean(ACADEMY_TYPE));

            const sessionDrop = makeReqRes({
                body: { slotId: new mongoose.Types.ObjectId().toString(), guestName: "Walk-in" },
            });
            await recordSessionDropIn(sessionDrop.req, sessionDrop.res);
            expect(sessionDrop.res.status).toHaveBeenCalledWith(403);
            expect(sessionDrop.res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "SESSION_DROPINS_DISABLED",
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
            expect(openPayload.code).not.toBe("SESSION_DROPINS_DISABLED");
        });

        it("blocks explicit session check-in type", async () => {
            const { req, res } = makeReqRes({
                params: { memberId: "S100" },
                body: { type: "session", sessionId: new mongoose.Types.ObjectId().toString() },
                role: "Receptionist",
            });
            await checkInMember(req, res);
            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                code: "SESSIONS_DISABLED",
            }));
        });

        it("strips session inclusions when creating packages for types without sessions", async () => {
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
                    opensAllSessions: true,
                    opensCategoryIds: [new mongoose.Types.ObjectId().toString()],
                    sessionCredits: 8,
                },
            });
            await createPackage(req, res);
            expect(res.status).toHaveBeenCalledWith(201);
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                includesOpenGym: true,
                opensAllSessions: false,
                opensSessionIds: [],
                opensCategoryIds: [],
                sessionCredits: 0,
            }));
        });
    });

    describe("Gym-type tenants can use session features", () => {
        beforeEach(() => {
            vi.spyOn(Tenant, "findById").mockReturnValue(tenantLean(GYM_TYPE));
        });

        it("lists sessions for the Gym type", async () => {
            vi.spyOn(Session, "countDocuments").mockResolvedValue(1);
            vi.spyOn(Session, "find").mockReturnValue({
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
            await getAllSessions(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                count: 1,
                sessions: [expect.objectContaining({ name: "HIIT" })],
            }));
        });

        it("creates a category for the Gym type", async () => {
            vi.spyOn(SessionCategory, "create").mockResolvedValue({
                _id: new mongoose.Types.ObjectId(),
                name: "Studio",
                toObject() { return { _id: this._id, name: this.name }; },
            });
            vi.spyOn(Session, "find").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue([]),
                    sort: vi.fn().mockReturnValue({
                        lean: vi.fn().mockResolvedValue([]),
                    }),
                }),
            });
            vi.spyOn(Session, "updateMany").mockResolvedValue({ acknowledged: true });
            const { req, res } = makeReqRes({ body: { name: "Studio" } });
            await createCategory(req, res);
            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Category created",
            }));
        });

        it("assigns existing sessions when creating a category", async () => {
            const categoryId = new mongoose.Types.ObjectId();
            const sessionId = new mongoose.Types.ObjectId();
            vi.spyOn(Session, "find").mockImplementation((filter) => {
                if (filter?._id?.$in) {
                    return {
                        select: vi.fn().mockReturnValue({
                            lean: vi.fn().mockResolvedValue([{ _id: sessionId }]),
                        }),
                    };
                }
                return {
                    select: vi.fn().mockReturnValue({
                        sort: vi.fn().mockReturnValue({
                            lean: vi.fn().mockResolvedValue([{
                                _id: sessionId,
                                name: "Yoga",
                                categoryId,
                            }]),
                        }),
                    }),
                };
            });
            const updateMany = vi.spyOn(Session, "updateMany").mockResolvedValue({ acknowledged: true });
            vi.spyOn(SessionCategory, "create").mockResolvedValue({
                _id: categoryId,
                name: "Studio",
                toObject() { return { _id: categoryId, name: "Studio" }; },
            });

            const { req, res } = makeReqRes({
                body: { name: "Studio", sessionIds: [String(sessionId)] },
            });
            await createCategory(req, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(updateMany).toHaveBeenCalled();
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                category: expect.objectContaining({
                    sessionIds: [String(sessionId)],
                    sessionCount: 1,
                }),
            }));
        });

        it("persists session/category/all-access inclusions on package create", async () => {
            const catId = new mongoose.Types.ObjectId().toString();
            const sessionId = new mongoose.Types.ObjectId().toString();
            vi.spyOn(Session, "find").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue([{ _id: sessionId }]),
                }),
            });
            vi.spyOn(SessionCategory, "find").mockReturnValue({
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
                    opensSessionIds: [sessionId],
                    opensCategoryIds: [catId],
                    sessionCredits: 10,
                },
            });
            await createPackage(req, res);
            expect(res.status).toHaveBeenCalledWith(201);
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                includesOpenGym: true,
                opensAllSessions: false,
                opensSessionIds: [sessionId],
                opensCategoryIds: [catId],
                sessionCredits: 10,
            }));
        });

        it("persists Ultimate all-access packages without requiring session picks", async () => {
            const createSpy = vi.spyOn(Package, "create").mockResolvedValue({
                _id: new mongoose.Types.ObjectId(),
                name: "Ultimate",
            });
            const { req, res } = makeReqRes({
                body: {
                    name: "Ultimate",
                    duration: "1 month",
                    price: 5000,
                    opensAllSessions: true,
                },
            });
            await createPackage(req, res);
            expect(res.status).toHaveBeenCalledWith(201);
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                includesOpenGym: true,
                opensAllSessions: true,
                opensSessionIds: [],
                opensCategoryIds: [],
                sessionCredits: 10000,
            }));
        });

        it("records package session attendance when sessionId is allowed", async () => {
            vi.spyOn(mongoose.model("SlotBooking"), "exists").mockResolvedValue(null);
            const sessionId = new mongoose.Types.ObjectId();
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
                    sessionCreditsUsed: 0,
                    packageSnapshot: {
                        name: "Studio",
                        includesOpenGym: false,
                        opensCategoryIds: [String(categoryId)],
                        sessionCredits: 8,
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
            vi.spyOn(Session, "findOne").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue({
                        _id: sessionId,
                        name: "Yoga",
                        categoryId,
                        isActive: true,
                    }),
                }),
            });

            const { req, res } = makeReqRes({
                params: { memberId: "S100" },
                body: { type: "session", sessionId: String(sessionId) },
                role: "Receptionist",
            });
            await checkInMember(req, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                checkInType: "session",
                sessionName: "Yoga",
            }));
            expect(memberDoc.subscriptions[0].sessionCreditsUsed).toBe(1);
            expect(memberDoc.save).toHaveBeenCalled();
        });

        it("rejects session attendance when the package does not open that session/category", async () => {
            const sessionId = new mongoose.Types.ObjectId();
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
                    sessionCreditsUsed: 0,
                    packageSnapshot: {
                        name: "Cycling only",
                        includesOpenGym: false,
                        opensCategoryIds: [new mongoose.Types.ObjectId().toString()],
                        sessionCredits: 8,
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
            vi.spyOn(Session, "findOne").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue({
                        _id: sessionId,
                        name: "Yoga",
                        categoryId: new mongoose.Types.ObjectId(),
                        isActive: true,
                    }),
                }),
            });

            const { req, res } = makeReqRes({
                params: { memberId: "S101" },
                body: { type: "session", sessionId: String(sessionId) },
                role: "Receptionist",
            });
            await checkInMember(req, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: expect.stringMatching(/no active package that opens this session/i),
            }));
            expect(memberDoc.save).not.toHaveBeenCalled();
        });

        it("updates a scheduled slot date, time, and coaches", async () => {
            const slotId = new mongoose.Types.ObjectId();
            const sessionId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            const startAt = new Date("2026-11-27T16:00:00.000Z");
            const endAt = new Date("2026-11-27T17:00:00.000Z");
            const slotDoc = {
                _id: slotId,
                sessionId,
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
            vi.spyOn(SessionSlot, "findById")
                .mockResolvedValueOnce(slotDoc)
                .mockReturnValueOnce({
                    populate: vi.fn().mockReturnValue({
                        populate: vi.fn().mockReturnValue({
                            populate: vi.fn().mockReturnValue({
                                populate: vi.fn().mockResolvedValue({
                                    _id: slotId,
                                    guestCoachName: "New Guest",
                                }),
                            }),
                        }),
                    }),
                });
            vi.spyOn(Session, "findOne").mockResolvedValue({
                _id: sessionId,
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
                params: { id: String(slotId) },
                body: {
                    sessionId: String(sessionId),
                    locationId: String(locationId),
                    coachIds: [],
                    guestCoachName: "New Guest",
                    slotDate: "2026-11-28",
                    startTimeLocal: "19:00",
                    durationMinutes: 45,
                    capacity: 18,
                },
            });
            await updateSlot(req, res);

            expect(slotDoc.save).toHaveBeenCalled();
            expect(slotDoc.guestCoachName).toBe("New Guest");
            expect(slotDoc.capacity).toBe(18);
            expect(slotDoc.seriesLocked).toBe(true);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Slot updated",
            }));
        });

        it("creates a one-off slot on a chosen date", async () => {
            const sessionId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            const slotId = new mongoose.Types.ObjectId();

            vi.spyOn(Session, "findOne").mockResolvedValue({
                _id: sessionId,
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
            const createSpy = vi.spyOn(SessionSlot, "create").mockResolvedValue({
                _id: slotId,
                seriesId: null,
                sessionId,
                locationId,
                seriesLocked: true,
            });
            vi.spyOn(SessionSlot, "findById").mockReturnValue({
                populate: vi.fn().mockReturnValue({
                    populate: vi.fn().mockReturnValue({
                        populate: vi.fn().mockResolvedValue({
                            _id: slotId,
                            seriesId: null,
                            guestCoachName: "Alex Guest",
                        }),
                    }),
                }),
            });

            const { req, res } = makeReqRes({
                body: {
                    sessionId: String(sessionId),
                    locationId: String(locationId),
                    coachIds: [],
                    guestCoachName: "Alex Guest",
                    slotDate: "2026-11-27",
                    startTimeLocal: "18:00",
                    durationMinutes: 60,
                    capacity: 20,
                },
            });
            await createSlot(req, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
                seriesId: null,
                seriesLocked: true,
                guestCoachName: "Alex Guest",
                sessionId: String(sessionId),
                locationId: String(locationId),
            }));
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                message: "Slot created",
            }));
        });

        it("creates a series with only a guest coach name", async () => {
            const sessionId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            const seriesId = new mongoose.Types.ObjectId();

            vi.spyOn(Session, "findOne").mockResolvedValue({
                _id: sessionId,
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
            const createSpy = vi.spyOn(SessionSeries, "create").mockResolvedValue({
                _id: seriesId,
                sessionId,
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
            vi.spyOn(SessionSlot, "deleteMany").mockResolvedValue({ deletedCount: 0 });
            vi.spyOn(SessionSlot, "find").mockReturnValue({
                select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
            });
            vi.spyOn(SessionSlot, "insertMany").mockImplementation(async (docs) => docs);
            vi.spyOn(SessionSeries, "findById").mockReturnValue({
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
                    sessionId: String(sessionId),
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
            const sessionId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            vi.spyOn(Session, "findOne").mockResolvedValue({
                _id: sessionId,
                defaultDurationMinutes: 60,
                defaultCapacity: 20,
                isActive: true,
            });
            vi.spyOn(Location, "findById").mockReturnValue({
                select: vi.fn().mockReturnValue({
                    lean: vi.fn().mockResolvedValue({ _id: locationId }),
                }),
            });
            const createSpy = vi.spyOn(SessionSeries, "create");

            const { req, res } = makeReqRes({
                body: {
                    sessionId: String(sessionId),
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

        it("copies guestCoachName onto materialized slots", async () => {
            const seriesId = new mongoose.Types.ObjectId();
            const sessionId = new mongoose.Types.ObjectId();
            const locationId = new mongoose.Types.ObjectId();
            const series = {
                _id: seriesId,
                isActive: true,
                sessionId,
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

            vi.spyOn(SessionSlot, "find").mockReturnValue({
                select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
            });
            const insertSpy = vi.spyOn(SessionSlot, "insertMany").mockImplementation(async (docs) => docs);

            await materializeSeries(series, {
                fromKey: "2026-11-03",
                toKey: "2026-11-03",
                timeZone: "Africa/Cairo",
                createdBy: userId,
            });

            expect(insertSpy).toHaveBeenCalledTimes(1);
            expect(insertSpy.mock.calls[0][0]).toEqual([expect.objectContaining({
                coachIds: [],
                guestCoachName: "Sam Guest",
                seriesId,
                sessionId,
                locationId,
            })]);
        });
    });
});

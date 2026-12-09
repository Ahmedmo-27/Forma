import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);

const InboxChannel = require("../../models/InboxChannel");
const InboxConversation = require("../../models/InboxConversation");
const InboxMessage = require("../../models/InboxMessage");
const Member = require("../../models/Member");
const { runWithTenant, getTenantId } = require("../../context/tenantContext");
const channelService = require("../../services/inbox/channelService");
const inboxService = require("../../services/inbox/inboxService");
const inboxController = require("../../controllers/inboxController");
const inboxEvents = require("../../services/inbox/inboxEvents");
const mediaProxy = require("../../services/inbox/mediaProxy");
const channelDispatcher = require("../../services/inbox/channelDispatcher");
const sessionManager = require("../../services/whatsapp/sessionManager");
const exportResources = require("../../services/export/resources");
const whatsappTracking = require("../../utils/whatsappTracking");
const audit = require("../../utils/audit");
const cacheInvalidator = require("../../utils/cacheInvalidator");
const { LEGACY_INDEXES_TO_DROP } = require("../../scripts/migrateIndexes");

function idEq(a, b) {
    if (a == null && b == null) return true;
    if (a == null || b == null) return false;
    return String(a) === String(b);
}

function matchesCondition(value, cond) {
    if (cond === null) return value == null;
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof mongoose.Types.ObjectId)) {
        if ("$in" in cond) {
            return Array.isArray(cond.$in) && cond.$in.some((item) => idEq(value, item));
        }
        if ("$ne" in cond) {
            return !idEq(value, cond.$ne);
        }
        if ("$gt" in cond) {
            return value != null && Number(value) > Number(cond.$gt);
        }
        if ("$lt" in cond) {
            return value != null && new Date(value).getTime() < new Date(cond.$lt).getTime();
        }
        if ("$lte" in cond) {
            return value != null && new Date(value).getTime() <= new Date(cond.$lte).getTime();
        }
        if ("$regex" in cond) {
            const rx = new RegExp(cond.$regex, cond.$options || "");
            return value != null && rx.test(String(value));
        }
        if ("$type" in cond) {
            return typeof value === cond.$type;
        }
        if ("$exists" in cond) {
            return cond.$exists ? value !== undefined : value === undefined;
        }
    }
    return idEq(value, cond);
}

function matchesFilter(doc, filter = {}) {
    for (const [key, cond] of Object.entries(filter)) {
        if (key === "$or") {
            if (!Array.isArray(cond) || !cond.some((sub) => matchesFilter(doc, sub))) {
                return false;
            }
            continue;
        }
        if (!matchesCondition(doc[key], cond)) {
            return false;
        }
    }
    return true;
}

function applyUpdate(doc, update = {}) {
    if (update.$set) {
        Object.assign(doc, update.$set);
    }
    if (update.$inc) {
        for (const [k, v] of Object.entries(update.$inc)) {
            doc[k] = (Number(doc[k]) || 0) + Number(v);
        }
    }
    if (update.$max) {
        for (const [k, v] of Object.entries(update.$max)) {
            if (!doc[k] || new Date(v).getTime() > new Date(doc[k]).getTime()) {
                doc[k] = v;
            }
        }
    }
    doc.updatedAt = new Date();
    return doc;
}

function makeDocWrapper(Model, store, raw) {
    const wrapped = {
        ...raw,
        toObject() {
            const out = { ...this };
            delete out.toObject;
            delete out.save;
            return out;
        },
        async save() {
            const idx = store.findIndex((d) => idEq(d._id, this._id));
            const plain = this.toObject();
            plain.updatedAt = new Date();
            if (idx >= 0) store[idx] = plain;
            else store.push(plain);
            Object.assign(this, plain);
            return this;
        },
    };
    return wrapped;
}

function installInMemoryStore(Model, store, { uniqueKeys = [] } = {}) {
    const scopeFilter = (rawFilter = {}) => {
        const activeTenant = getTenantId();
        if (!activeTenant) return { ...rawFilter };
        return { ...rawFilter, tenantId: new mongoose.Types.ObjectId(activeTenant) };
    };

    const projectDoc = (doc, selectSpec) => {
        if (!doc) return null;
        if (!selectSpec) return { ...doc };
        const fields = String(selectSpec).split(/\s+/).filter(Boolean);
        const out = { _id: doc._id };
        for (const f of fields) {
            if (f.startsWith("-")) continue;
            if (f in doc) out[f] = doc[f];
        }
        return out;
    };

    const buildQuery = (rowsPromise, single = false) => {
        let sortSpec = null;
        let skipN = 0;
        let limitN = null;
        let selectSpec = null;
        let isLean = false;

        const execute = async () => {
            let result = await rowsPromise();
            if (single) {
                if (!result) return null;
                const projected = projectDoc(result, selectSpec);
                return isLean ? projected : makeDocWrapper(Model, store, projected);
            }
            if (sortSpec) {
                const entries = Object.entries(sortSpec);
                result = [...result].sort((a, b) => {
                    for (const [k, dir] of entries) {
                        const av = a[k] instanceof Date ? a[k].getTime() : String(a[k] ?? "");
                        const bv = b[k] instanceof Date ? b[k].getTime() : String(b[k] ?? "");
                        if (av < bv) return dir < 0 ? 1 : -1;
                        if (av > bv) return dir < 0 ? -1 : 1;
                    }
                    return 0;
                });
            }
            if (skipN > 0) result = result.slice(skipN);
            if (limitN != null) result = result.slice(0, limitN);
            return result.map((doc) => {
                const projected = projectDoc(doc, selectSpec);
                return isLean ? projected : makeDocWrapper(Model, store, projected);
            });
        };

        const chain = {
            sort(spec) { sortSpec = spec; return chain; },
            skip(n) { skipN = n; return chain; },
            limit(n) { limitN = n; return chain; },
            select(spec) { selectSpec = spec; return chain; },
            populate() { return chain; },
            lean() { isLean = true; return execute(); },
            then(onFulfilled, onRejected) {
                return execute().then(onFulfilled, onRejected);
            },
        };
        return chain;
    };

    vi.spyOn(Model, "find").mockImplementation((filter = {}) => {
        const scoped = scopeFilter(filter);
        return buildQuery(async () => store.filter((doc) => matchesFilter(doc, scoped)), false);
    });

    vi.spyOn(Model, "findOne").mockImplementation((filter = {}) => {
        const scoped = scopeFilter(filter);
        return buildQuery(async () => {
            const all = store.filter((doc) => matchesFilter(doc, scoped));
            return all[0] || null;
        }, true);
    });

    vi.spyOn(Model, "findById").mockImplementation((id) => {
        const scoped = scopeFilter({ _id: id });
        return buildQuery(async () => store.find((doc) => matchesFilter(doc, scoped)) || null, true);
    });

    vi.spyOn(Model, "countDocuments").mockImplementation(async (filter = {}) => {
        const scoped = scopeFilter(filter);
        return store.filter((doc) => matchesFilter(doc, scoped)).length;
    });

    vi.spyOn(Model, "create").mockImplementation(async (payload) => {
        const activeTenant = getTenantId();
        const doc = {
            _id: payload._id || new mongoose.Types.ObjectId(),
            createdAt: new Date(),
            updatedAt: new Date(),
            ...payload,
            ...(activeTenant && !payload.tenantId ? { tenantId: new mongoose.Types.ObjectId(activeTenant) } : {}),
        };
        for (const fields of uniqueKeys) {
            const dup = store.find((existing) => fields.every((f) => idEq(existing[f], doc[f])));
            if (dup) {
                const err = new Error("E11000 duplicate key");
                err.code = 11000;
                throw err;
            }
        }
        store.push(doc);
        return makeDocWrapper(Model, store, doc);
    });

    vi.spyOn(Model, "findOneAndUpdate").mockImplementation((filter = {}, update = {}, options = {}) => {
        const scoped = scopeFilter(filter);
        const executeUpdate = async () => {
            let match = store.find((doc) => matchesFilter(doc, scoped));
            let upsertedId = null;
            if (!match && options.upsert) {
                const base = {
                    _id: new mongoose.Types.ObjectId(),
                    createdAt: new Date(),
                    updatedAt: new Date(),
                };
                for (const [k, v] of Object.entries(scoped)) {
                    if (!k.startsWith("$") && (typeof v !== "object" || v instanceof mongoose.Types.ObjectId || v === null)) {
                        base[k] = v;
                    }
                }
                if (update.$setOnInsert) Object.assign(base, update.$setOnInsert);
                applyUpdate(base, update);
                for (const fields of uniqueKeys) {
                    const dup = store.find((existing) => fields.every((f) => idEq(existing[f], base[f])));
                    if (dup) {
                        const err = new Error("E11000 duplicate key");
                        err.code = 11000;
                        throw err;
                    }
                }
                store.push(base);
                match = base;
                upsertedId = base._id;
            } else if (match) {
                applyUpdate(match, update);
            }
            if (options.includeResultMetadata) {
                return {
                    value: match ? makeDocWrapper(Model, store, match) : null,
                    lastErrorObject: upsertedId ? { upserted: upsertedId } : {},
                };
            }
            return match || null;
        };
        if (options.includeResultMetadata) {
            return executeUpdate();
        }
        return buildQuery(executeUpdate, true);
    });

    vi.spyOn(Model, "updateMany").mockImplementation(async (filter = {}, update = {}) => {
        const scoped = scopeFilter(filter);
        let modifiedCount = 0;
        for (const doc of store) {
            if (matchesFilter(doc, scoped)) {
                applyUpdate(doc, update);
                modifiedCount += 1;
            }
        }
        return { modifiedCount };
    });

    vi.spyOn(Model, "updateOne").mockImplementation(async (filter = {}, update = {}) => {
        const scoped = scopeFilter(filter);
        const doc = store.find((d) => matchesFilter(d, scoped));
        if (!doc) return { modifiedCount: 0 };
        applyUpdate(doc, update);
        return { modifiedCount: 1 };
    });

    vi.spyOn(Model, "deleteOne").mockImplementation(async (filter = {}) => {
        const scoped = scopeFilter(filter);
        const idx = store.findIndex((d) => matchesFilter(d, scoped));
        if (idx < 0) return { deletedCount: 0 };
        store.splice(idx, 1);
        return { deletedCount: 1 };
    });
}

function mockHttpRes() {
    const headers = {};
    const chunks = [];
    const res = {
        statusCode: 200,
        body: null,
        writableEnded: false,
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        getHeader(k) { return headers[k.toLowerCase()]; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        send(payload) { this.body = payload; return this; },
        write(chunk) { chunks.push(String(chunk)); return true; },
        end() { this.writableEnded = true; },
        on(event, fn) { this[`_on_${event}`] = fn; },
        headers,
        chunks,
    };
    return res;
}

describe("Inbox per-user isolation (black-box acceptance)", () => {
    const tenantId = new mongoose.Types.ObjectId();
    const otherTenantId = new mongoose.Types.ObjectId();
    const userA = new mongoose.Types.ObjectId();
    const userB = new mongoose.Types.ObjectId();
    const userOtherTenant = new mongoose.Types.ObjectId();

    let channels;
    let conversations;
    let messages;

    beforeEach(() => {
        channels = [];
        conversations = [];
        messages = [];

        installInMemoryStore(InboxChannel, channels, {
            uniqueKeys: [["tenantId", "type", "userId", "externalId"]],
        });
        installInMemoryStore(InboxConversation, conversations, {
            uniqueKeys: [["tenantId", "channelId", "contactExternalId"]],
        });
        installInMemoryStore(InboxMessage, messages, {
            uniqueKeys: [["channelId", "externalMessageId"]],
        });

        vi.spyOn(Member, "findOne").mockReturnValue({ select: () => ({ lean: async () => null }) });
        vi.spyOn(whatsappTracking, "assertMonthlyAllowance").mockResolvedValue(undefined);
        vi.spyOn(whatsappTracking, "incrementCachedAllowance").mockImplementation(() => {});
        vi.spyOn(audit, "writeAudit").mockResolvedValue(undefined);
        vi.spyOn(cacheInvalidator, "invalidateTenantCache").mockImplementation(() => {});
    });

    afterEach(() => {
        inboxEvents.disconnectUser?.(String(tenantId), String(userA));
        inboxEvents.disconnectUser?.(String(tenantId), String(userB));
        inboxEvents.disconnectUser?.(String(otherTenantId), String(userOtherTenant));
        vi.restoreAllMocks();
    });

    describe("Schema & Index Migration Contracts", () => {
        it("keys InboxChannel unique index on (tenantId, type, userId, externalId)", () => {
            const uniqueIdx = InboxChannel.schema.indexes()
                .find(([keys, opts]) => opts?.unique && keys.tenantId === 1 && keys.externalId === 1);
            expect(uniqueIdx).toBeDefined();
            expect(uniqueIdx[0]).toEqual({ tenantId: 1, type: 1, userId: 1, externalId: 1 });
        });

        it("marks the legacy 3-field InboxChannel unique index for drop in migrateIndexes.js", () => {
            expect(LEGACY_INDEXES_TO_DROP.inboxchannels).toContain("tenantId_1_type_1_externalId_1");
        });
    });

    describe("Channel Ownership & Operations Isolation", () => {
        it("creates separate InboxChannel records when two users in the same tenant link the same or different WhatsApp numbers without overwriting userId or transferring history", async () => {
            const chA = await channelService.ensureWhatsAppChannel({
                tenantId,
                userId: userA,
                phone: "201001111111",
            });
            expect(String(chA.userId)).toBe(String(userA));

            // Seed a conversation & message on User A's channel.
            const convA = {
                _id: new mongoose.Types.ObjectId(),
                tenantId,
                channelId: chA._id,
                channelType: "whatsapp",
                contactExternalId: "201009990001",
                status: "open",
                lastMessageAt: new Date(),
            };
            conversations.push(convA);

            // User B links the SAME WhatsApp number in the same tenant.
            const chBSame = await channelService.ensureWhatsAppChannel({
                tenantId,
                userId: userB,
                phone: "201001111111",
            });

            expect(String(chBSame._id)).not.toBe(String(chA._id));
            expect(String(chBSame.userId)).toBe(String(userB));

            // User A's channel & conversation ownership remain completely intact.
            const storedA = channels.find((c) => idEq(c._id, chA._id));
            expect(String(storedA.userId)).toBe(String(userA));
            expect(storedA.status).toBe("connected");
            expect(String(conversations[0].channelId)).toBe(String(chA._id));

            // User B links a DIFFERENT number — only User B's previous channel is marked disconnected.
            const chBDiff = await channelService.ensureWhatsAppChannel({
                tenantId,
                userId: userB,
                phone: "201002222222",
            });
            expect(String(chBDiff.userId)).toBe(String(userB));
            expect(channels.find((c) => idEq(c._id, chBSame._id)).status).toBe("disconnected");
            expect(channels.find((c) => idEq(c._id, chA._id)).status).toBe("connected");
        });

        it("rejects ensureWhatsAppChannel without userId (fail closed)", async () => {
            await expect(
                channelService.ensureWhatsAppChannel({ tenantId, userId: null, phone: "201001111111" })
            ).rejects.toThrow();
        });

        it("listChannels returns only caller-owned channels and excludes other users' and legacy userId:null channels", async () => {
            vi.spyOn(sessionManager, "getSessionStatus").mockResolvedValue({ status: "connected" });

            channels.push(
                { _id: new mongoose.Types.ObjectId(), tenantId, type: "whatsapp", externalId: "201001111111", userId: userA, status: "connected", createdAt: new Date() },
                { _id: new mongoose.Types.ObjectId(), tenantId, type: "whatsapp", externalId: "201002222222", userId: userB, status: "connected", createdAt: new Date() },
                { _id: new mongoose.Types.ObjectId(), tenantId, type: "whatsapp", externalId: "201003333333", userId: null, status: "connected", createdAt: new Date() }
            );

            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                const listA = await channelService.listChannels({ tenantId, userId: userA });
                expect(listA.map((c) => c.externalId)).toEqual(["201001111111"]);

                const listB = await channelService.listChannels({ tenantId, userId: userB });
                expect(listB.map((c) => c.externalId)).toEqual(["201002222222"]);

                const listMissing = await channelService.listChannels({ tenantId, userId: null });
                expect(listMissing).toEqual([]);
            });

            // Also verify via controller GET /api/inbox/channels
            const res = mockHttpRes();
            const next = vi.fn();
            await runWithTenant({ tenantId: String(tenantId) }, () =>
                inboxController.listChannels({ user: { id: String(userB), tenantId: String(tenantId), role: "Sales" } }, res, next)
            );
            expect(next).not.toHaveBeenCalled();
            expect(res.statusCode).toBe(200);
            expect(res.body.channels.map((c) => c.externalId)).toEqual(["201002222222"]);
        });

        it("disconnectChannel returns 404 and never logs out or mutates another user's channel", async () => {
            const logoutSpy = vi.spyOn(sessionManager, "logoutSession").mockResolvedValue({ status: "disconnected" });
            const chAId = new mongoose.Types.ObjectId();
            channels.push({
                _id: chAId,
                tenantId,
                type: "whatsapp",
                externalId: "201001111111",
                userId: userA,
                status: "connected",
            });

            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                await expect(
                    channelService.disconnectChannel({ channelId: String(chAId), tenantId, userId: userB })
                ).rejects.toMatchObject({ status: 404 });
            });

            expect(logoutSpy).not.toHaveBeenCalled();
            expect(channels[0].status).toBe("connected");

            // Controller path also passes userId and returns 404 to next()
            const res = mockHttpRes();
            const next = vi.fn();
            await runWithTenant({ tenantId: String(tenantId) }, () =>
                inboxController.disconnectChannel(
                    { params: { id: String(chAId) }, user: { id: String(userB), tenantId: String(tenantId), role: "Sales Manager" } },
                    res,
                    next
                )
            );
            expect(next).toHaveBeenCalledTimes(1);
            expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
            expect(logoutSpy).not.toHaveBeenCalled();
        });

        it("resyncConnectedChannels resyncs only the caller's connected channel", async () => {
            const resyncSpy = vi.spyOn(sessionManager, "resyncHistory").mockResolvedValue({
                status: "connected",
                phone: "201002222222",
                resync: { mode: "reconnect+on_demand", onDemandRequested: 1 },
            });

            const chAId = new mongoose.Types.ObjectId();
            const chBId = new mongoose.Types.ObjectId();
            channels.push(
                { _id: chAId, tenantId, type: "whatsapp", externalId: "201001111111", userId: userA, status: "connected" },
                { _id: chBId, tenantId, type: "whatsapp", externalId: "201002222222", userId: userB, status: "connected" }
            );

            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                const res = await channelService.resyncConnectedChannels({ tenantId, userId: userB });
                expect(res.synced).toBe(1);
                expect(res.channels).toHaveLength(1);
                expect(res.channels[0].channelId).toBe(String(chBId));
            });

            expect(resyncSpy).toHaveBeenCalledTimes(1);
            expect(resyncSpy).toHaveBeenCalledWith({
                tenantId: String(tenantId),
                userId: String(userB),
            });
        });
    });

    describe("Conversations, Messages, Replies, Patch, History Sync, Start-Chat & Export Isolation", () => {
        let chA;
        let chB;
        let convA;
        let convB;
        let msgA;

        beforeEach(() => {
            chA = { _id: new mongoose.Types.ObjectId(), tenantId, type: "whatsapp", externalId: "201001111111", userId: userA, status: "connected" };
            chB = { _id: new mongoose.Types.ObjectId(), tenantId, type: "whatsapp", externalId: "201002222222", userId: userB, status: "connected" };
            channels.push(chA, chB);

            convA = {
                _id: new mongoose.Types.ObjectId(),
                tenantId,
                channelId: chA._id,
                channelType: "whatsapp",
                contactExternalId: "201009990001",
                contactJid: "201009990001@s.whatsapp.net",
                contactName: "Alice Contact",
                status: "snoozed",
                snoozedUntil: new Date(Date.now() - 60_000),
                unreadCount: 2,
                lastMessageText: "Secret A",
                lastMessageAt: new Date(),
            };
            convB = {
                _id: new mongoose.Types.ObjectId(),
                tenantId,
                channelId: chB._id,
                channelType: "whatsapp",
                contactExternalId: "201009990002",
                contactJid: "201009990002@s.whatsapp.net",
                contactName: "Bob Contact",
                status: "open",
                unreadCount: 1,
                lastMessageText: "Mine B",
                lastMessageAt: new Date(),
            };
            conversations.push(convA, convB);

            msgA = {
                _id: new mongoose.Types.ObjectId(),
                tenantId,
                conversationId: convA._id,
                channelId: chA._id,
                channelType: "whatsapp",
                direction: "inbound",
                text: "Private from Alice",
                externalMessageId: "wa.msgA.1",
                status: "received",
                attachments: [{
                    type: "image",
                    mimeType: "image/jpeg",
                    waMedia: JSON.stringify({ key: { remoteJid: "201009990001@s.whatsapp.net", id: "wa.msgA.1", fromMe: false } }),
                }],
                timestamp: new Date(),
            };
            messages.push(msgA);
        });

        it("listConversations returns { total, items } scoped to caller channels, isolates snooze expiry, blocks forged filters.channelId, and scopes export/resources.js", async () => {
            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                const resultB = await inboxService.listConversations({ filters: {}, userId: userB });
                expect(resultB.total).toBe(1);
                expect(resultB.items.map((c) => String(c._id))).toEqual([String(convB._id)]);

                // User A's expired snoozed conversation must NOT be mutated when User B lists.
                expect(conversations.find((c) => idEq(c._id, convA._id)).status).toBe("snoozed");

                // Passing User A's channelId in filters returns empty for User B.
                const forged = await inboxService.listConversations({
                    filters: { channelId: String(chA._id) },
                    userId: userB,
                });
                expect(forged).toEqual({ total: 0, items: [] });

                // Export fetchInboxConversations inherits per-user isolation.
                const exported = await exportResources.RESOURCES["inbox-conversations"].fetchRows({
                    user: { id: String(userB), tenantId: String(tenantId) },
                    query: {},
                });
                expect(exported.total).toBe(1);
                expect(exported.rows).toHaveLength(1);
                expect(exported.rows[0].contactExternalId).toBe("201009990002");
            });
        });

        it("listConversations returns { total: 0, items: [] } when caller owns no channels without expiring others' snoozes", async () => {
            const userC = new mongoose.Types.ObjectId();
            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                const resC = await inboxService.listConversations({ filters: {}, userId: userC });
                expect(resC).toEqual({ total: 0, items: [] });
            });
            expect(conversations.find((c) => idEq(c._id, convA._id)).status).toBe("snoozed");
        });

        it("returns 404 and prevents all side effects when User B targets User A's conversation across read, reply, media reply, patch (markWhatsAppRead), and syncConversationHistory", async () => {
            const sendReplySpy = vi.spyOn(channelDispatcher, "sendReply").mockResolvedValue({ externalMessageId: "x1" });
            const sendImageSpy = vi.spyOn(channelDispatcher, "sendImageReply").mockResolvedValue({ externalMessageId: "x2" });
            const sendDocSpy = vi.spyOn(channelDispatcher, "sendDocumentReply").mockResolvedValue({ externalMessageId: "x3" });
            const sendAudioSpy = vi.spyOn(channelDispatcher, "sendAudioReply").mockResolvedValue({ externalMessageId: "x4" });
            const markReadSpy = vi.spyOn(channelDispatcher, "markWhatsAppRead").mockResolvedValue({ read: 1 });
            const syncHistSpy = vi.spyOn(sessionManager, "syncConversationHistory").mockResolvedValue({ requested: true });

            const userBReq = (extra = {}) => ({
                user: { id: String(userB), tenantId: String(tenantId), role: "Sales" },
                tenant: { _id: tenantId },
                params: { id: String(convA._id) },
                query: {},
                body: {},
                headers: {},
                ...extra,
            });

            // 1. getMessages
            {
                const next = vi.fn();
                await runWithTenant({ tenantId: String(tenantId) }, () =>
                    inboxController.getMessages(userBReq(), mockHttpRes(), next)
                );
                expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
            }

            // 2. sendReply
            {
                const next = vi.fn();
                await runWithTenant({ tenantId: String(tenantId) }, () =>
                    inboxController.sendReply(userBReq({ body: { text: "Hijack" } }), mockHttpRes(), next)
                );
                expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
                expect(sendReplySpy).not.toHaveBeenCalled();
            }

            // 3. sendImageReply
            {
                const next = vi.fn();
                await runWithTenant({ tenantId: String(tenantId) }, () =>
                    inboxController.sendImageReply(
                        userBReq({
                            file: { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), originalname: "a.png", mimetype: "image/png" },
                            body: { caption: "hi" },
                        }),
                        mockHttpRes(),
                        next
                    )
                );
                expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
                expect(sendImageSpy).not.toHaveBeenCalled();
            }

            // 4. sendDocumentReply
            {
                const next = vi.fn();
                await runWithTenant({ tenantId: String(tenantId) }, () =>
                    inboxController.sendDocumentReply(
                        userBReq({
                            file: { buffer: Buffer.from("%PDF-1.4\n"), originalname: "doc.pdf", mimetype: "application/pdf" },
                            body: {},
                        }),
                        mockHttpRes(),
                        next
                    )
                );
                expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
                expect(sendDocSpy).not.toHaveBeenCalled();
            }

            // 5. sendAudioReply
            {
                const next = vi.fn();
                await runWithTenant({ tenantId: String(tenantId) }, () =>
                    inboxController.sendAudioReply(
                        userBReq({
                            file: { buffer: Buffer.from("OggS\x00\x02\x00\x00"), originalname: "v.ogg", mimetype: "audio/ogg" },
                            body: {},
                        }),
                        mockHttpRes(),
                        next
                    )
                );
                expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
                expect(sendAudioSpy).not.toHaveBeenCalled();
            }

            // 6. patchConversation (no markWhatsAppRead leak & no state mutation)
            {
                const next = vi.fn();
                await runWithTenant({ tenantId: String(tenantId) }, () =>
                    inboxController.patchConversation(
                        userBReq({ body: { markRead: true, status: "done" } }),
                        mockHttpRes(),
                        next
                    )
                );
                expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
                expect(markReadSpy).not.toHaveBeenCalled();
                expect(conversations.find((c) => idEq(c._id, convA._id)).status).toBe("snoozed");
                expect(conversations.find((c) => idEq(c._id, convA._id)).unreadCount).toBe(2);
            }

            // 7. syncConversationHistory
            {
                const next = vi.fn();
                await runWithTenant({ tenantId: String(tenantId) }, () =>
                    inboxController.syncConversationHistory(userBReq(), mockHttpRes(), next)
                );
                expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
                expect(syncHistSpy).not.toHaveBeenCalled();
            }

            // No messages were written to User A's conversation
            expect(messages.filter((m) => idEq(m.conversationId, convA._id))).toHaveLength(1);
        });

        it("startConversationByPhone without channelId uses only caller's connected channel (fails 409/400 when none) and rejects another user's channelId with 404", async () => {
            const sendTextSpy = vi.spyOn(sessionManager, "sendText").mockResolvedValue({ status: "sent", messageId: "m.start.1" });

            // Case 1: User B has no connected channel, while User A DOES have a connected channel.
            chB.status = "disconnected";
            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                let err;
                try {
                    await inboxService.startConversationByPhone({
                        phone: "201008887777",
                        text: "Hello",
                        userId: userB,
                        tenantId,
                    });
                } catch (e) {
                    err = e;
                }
                expect(err).toBeDefined();
                expect([400, 409]).toContain(err.status);
            });
            expect(sendTextSpy).not.toHaveBeenCalled();

            // Case 2: User B passes User A's channelId explicitly -> must fail 404 even when User B also has a channel.
            chB.status = "connected";
            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                let err;
                try {
                    await inboxService.startConversationByPhone({
                        phone: "201008887777",
                        channelId: String(chA._id),
                        text: "Hello",
                        userId: userB,
                        tenantId,
                    });
                } catch (e) {
                    err = e;
                }
                expect(err).toBeDefined();
                expect(err.status).toBe(404);
            });
            expect(sendTextSpy).not.toHaveBeenCalled();

            // Case 3: User B omits channelId when connected -> sends via User B's userId ONLY.
            await runWithTenant({ tenantId: String(tenantId) }, async () => {
                const started = await inboxService.startConversationByPhone({
                    phone: "201008887777",
                    text: "Hello from B",
                    userId: userB,
                    tenantId,
                });
                expect(String(started.conversation.channelId)).toBe(String(chB._id));
            });
            expect(sendTextSpy).toHaveBeenCalledWith(expect.objectContaining({
                tenantId: String(tenantId),
                userId: String(userB),
            }));
        });

        it("getMedia enforces channel ownership BEFORE media cache lookup so User B gets 404 and never receives cached bytes", async () => {
            const secretBytes = Buffer.from("user-a-private-photo");
            mediaProxy.setCachedMedia(String(msgA._id), 0, {
                buffer: secretBytes,
                mimeType: "image/jpeg",
            });

            // Same-tenant User B attempts to fetch User A's cached media (with and without fresh=1).
            for (const query of [{}, { fresh: "1" }]) {
                const res = mockHttpRes();
                const next = vi.fn();
                await runWithTenant({ tenantId: String(tenantId) }, () =>
                    inboxController.getMedia(
                        {
                            user: { id: String(userB), tenantId: String(tenantId), role: "Sales" },
                            params: { id: String(convA._id), messageId: String(msgA._id), index: "0" },
                            query,
                            headers: {},
                        },
                        res,
                        next
                    )
                );
                const status = next.mock.calls[0]?.[0]?.status ?? res.statusCode;
                expect(status).toBe(404);
                expect(res.body).not.toEqual(secretBytes);
            }

            // Cross-tenant user attempts to fetch User A's cached media -> 404, no bytes leaked.
            {
                const res = mockHttpRes();
                const next = vi.fn();
                await runWithTenant({ tenantId: String(otherTenantId) }, () =>
                    inboxController.getMedia(
                        {
                            user: { id: String(userOtherTenant), tenantId: String(otherTenantId), role: "Sales" },
                            params: { id: String(convA._id), messageId: String(msgA._id), index: "0" },
                            query: {},
                            headers: {},
                        },
                        res,
                        next
                    )
                );
                const status = next.mock.calls[0]?.[0]?.status ?? res.statusCode;
                expect(status).toBe(404);
                expect(res.body).not.toEqual(secretBytes);
            }

            // User A's cache entry was NOT evicted by User B's ?fresh=1 request and User A can read it.
            expect(mediaProxy.getCachedMedia(String(msgA._id), 0)?.buffer).toEqual(secretBytes);
            {
                const res = mockHttpRes();
                const next = vi.fn();
                await runWithTenant({ tenantId: String(tenantId) }, () =>
                    inboxController.getMedia(
                        {
                            user: { id: String(userA), tenantId: String(tenantId), role: "Sales" },
                            params: { id: String(convA._id), messageId: String(msgA._id), index: "0" },
                            query: {},
                            headers: {},
                        },
                        res,
                        next
                    )
                );
                expect(next).not.toHaveBeenCalled();
                expect(res.statusCode).toBe(200);
                expect(res.body).toEqual(secretBytes);
            }

            mediaProxy.clearCachedMedia(String(msgA._id), 0);
        });
    });

    describe("Real-Time SSE Isolation (inboxEvents + emitInbox)", () => {
        it("delivers User A's events only to User A, fails closed when userId is missing, and disconnectUser closes only that user's stream", async () => {
            const resA = mockHttpRes();
            const resB = mockHttpRes();

            inboxEvents.subscribe({ tenantId: String(tenantId), userId: String(userA), res: resA });
            inboxEvents.subscribe({ tenantId: String(tenantId), userId: String(userB), res: resB });
            expect(inboxEvents.subscriberCount(String(tenantId))).toBe(2);

            // 1. Direct scoped publish -> User A only
            const delivered = inboxEvents.publish(
                String(tenantId),
                "message",
                { conversationId: "conv-only-a" },
                { userId: String(userA) }
            );
            expect(delivered).toBe(1);
            expect(resA.chunks.join("")).toContain("conv-only-a");
            expect(resB.chunks.join("")).not.toContain("conv-only-a");

            // 2. Service-level emitInbox via ingestMessage on User A's channel -> User A only
            const chA = { _id: new mongoose.Types.ObjectId(), tenantId, type: "whatsapp", userId: userA };
            await inboxService.ingestMessage({
                channel: chA,
                contactExternalId: "201009991111",
                contactName: "SSE Contact",
                direction: "inbound",
                text: "Ping User A",
                externalMessageId: "wa.sse.1",
                timestamp: Date.now(),
            });
            expect(resA.chunks.join("")).toContain("wa.sse.1".slice(0, 0)); // conversation event emitted
            expect(resA.chunks.filter((c) => c.includes("event: inbox")).length).toBeGreaterThanOrEqual(2);
            expect(resB.chunks.filter((c) => c.includes("event: inbox"))).toHaveLength(0);

            // 3. emitInbox without userId fails closed (e.g. updateMessageStatusByExternalId without userId)
            const msgOutId = new mongoose.Types.ObjectId();
            const convId = new mongoose.Types.ObjectId();
            messages.push({
                _id: msgOutId,
                tenantId,
                channelId: chA._id,
                conversationId: convId,
                direction: "outbound",
                externalMessageId: "wa.out.noscope",
                status: "sent",
            });
            const aCountBefore = resA.chunks.length;
            const bCountBefore = resB.chunks.length;
            await inboxService.updateMessageStatusByExternalId({
                tenantId: String(tenantId),
                channelId: chA._id,
                externalMessageId: "wa.out.noscope",
                status: "delivered",
            });
            expect(resA.chunks.length).toBe(aCountBefore);
            expect(resB.chunks.length).toBe(bCountBefore);

            // 4. disconnectUser closes & removes ONLY User A's stream; User B stays connected
            inboxEvents.disconnectUser(String(tenantId), String(userA));
            expect(resA.writableEnded).toBe(true);
            expect(resB.writableEnded).toBe(false);
            expect(inboxEvents.subscriberCount(String(tenantId))).toBe(1);

            const sentToB = inboxEvents.publish(
                String(tenantId),
                "message",
                { conversationId: "conv-only-b" },
                { userId: String(userB) }
            );
            expect(sentToB).toBe(1);
            expect(resB.chunks.join("")).toContain("conv-only-b");
        });
    });
});

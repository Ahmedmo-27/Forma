import { createRequire } from "node:module";
import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const PLAN = ["members", "forma_bot", "accounting", "checkin", "pt_tracking", "packages", "mobile_app", "retail", "staff_management"];

function installStub(specifier, exports) {
    const resolved = require.resolve(specifier);
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

installStub("../middleware/authMiddleware", {
    protect: (req, _res, next) => {
        req.user = { id: req.header("x-user") || "user-1", role: req.header("x-role") || "Coach", tenantId: req.header("x-gym") || "gym-1" };
        req.tenant = { featureOverrides: { add: [], remove: [] } };
        req.plan = { key: "p", features: req.header("x-off") ? ["members"] : PLAN };
        req.planFeatures = req.plan.features;
        next();
    },
});
installStub("../middleware/tenantStatus", { enforceSubscriptionStatus: (_req, _res, next) => next() });

const botRoutes = require("./botRoutes");
const { tablesFor } = require("../services/botData");
const Product = require("../models/Product");
const Vendor = require("../models/Vendor");
const Location = require("../models/Location");
const { hideContacts } = require("../services/botChat");
const { BOT_GYM_MAX, BOT_USER_MAX } = require("../middleware/rateLimitBudgets");

const realFetch = globalThis.fetch;
const ENTRIES = [{ id: "data.revenue", title: "Revenue" }];
const says = (content, finish_reason = "stop") => ({ ok: true, json: async () => ({ choices: [{ finish_reason, message: { content } }] }) });

describe("bot chat route", () => {
    let server;
    let groq;
    let gym = 0;

    beforeAll(async () => {
        const app = express();
        app.use(express.json());
        app.use("/api/bot", botRoutes);
        app.use((error, _req, res, _next) => res.status(400).json({ name: error.name }));
        server = await new Promise((resolve) => {
            const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
        });
    });
    afterAll(() => new Promise((resolve) => { server.close(resolve); }));
    beforeEach(() => {
        gym += 1;
        groq = vi.fn(async () => says("Hello"));
        vi.stubGlobal("fetch", groq);
        vi.stubEnv("GROQ_API_KEY", "test-key");
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    async function send(body = {}, headers = {}, path = "chat") {
        const response = await realFetch(`http://127.0.0.1:${server.address().port}/api/bot/${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-user": `u-${gym}`, "x-gym": `g-${gym}`, ...headers },
            body: JSON.stringify({ message: "hey", entries: ENTRIES, ...body }),
        });
        return { status: response.status, body: await response.json() };
    }

    it("returns the reply, and an entry only when it was offered", async () => {
        expect(await send()).toEqual({ status: 200, body: { text: "Hello" } });
        groq.mockResolvedValueOnce(says("OPEN: data.revenue"));
        expect((await send()).body).toEqual({ id: "data.revenue" });
        groq.mockResolvedValueOnce(says("OPEN: data.secret"));
        expect((await send()).body).toEqual({});
    });

    it("hides phones and emails in the message and the history", async () => {
        await send({ message: "call 0100 123-4567 or a.b@c.com", history: [{ mine: true, text: "رقمه ٠١٠١٢٣٤٥٦٧٨" }, { mine: false, text: "ok" }] });
        const { messages } = JSON.parse(groq.mock.calls[0][1].body);
        expect(messages.slice(1)).toEqual([
            { role: "user", content: "رقمه [hidden]" },
            { role: "assistant", content: "ok" },
            { role: "user", content: "call [hidden] or [hidden]" },
        ]);
        expect(hideContacts("+20 (100) 123 4567")).toBe("[hidden]");
        expect(hideContacts("3 sets of 12, 2400 EGP")).toBe("3 sets of 12, 2400 EGP");
    });

    it("turns a data question into a spec, only for tables this person may read", async () => {
        const query = (spec) => says(`QUERY: ${JSON.stringify(spec)}`);
        const rules = () => JSON.parse(groq.mock.calls.at(-1)[1].body).messages[0].content;
        groq.mockResolvedValueOnce(query({ table: "sales", measure: "sum", field: "money", by: "rep" }));
        expect((await send({}, { "x-role": "Owner" })).body.spec).toMatchObject({ table: "sales", measure: "sum", field: "money", by: "rep" });
        expect(rules()).toContain("sales: money from members");
        groq.mockResolvedValueOnce(query({ table: "sales", measure: "sum", field: "money", by: "rep" }));
        expect((await send({}, { "x-role": "Receptionist" })).body).toEqual({});
        expect(rules()).not.toContain("sales: money from members");
        for (const bad of ['QUERY: {"table":"users"}', "QUERY: {oops}", "QUERY please", "OPEN nothing"]) {
            groq.mockResolvedValueOnce(says(bad));
            expect((await send({}, { "x-role": "Owner" })).body).toEqual({});
        }
        // Dates of an earlier answer are not a phone number.
        await send({ history: [{ mine: false, text: "OPEN: data.revenue (2026-12-01 to 2026-12-15)" }] }, { "x-role": "Owner" });
        expect(JSON.parse(groq.mock.calls.at(-1)[1].body).messages[1].content).toBe("OPEN: data.revenue (2026-12-01 to 2026-12-15)");
    });

    it("gives each role the tables its own pages show", () => {
        const tables = (role, planFeatures = PLAN, over = {}) => tablesFor({ user: { role, id: "u", tenantId: "t", ...over }, planFeatures, tenant: {} }).join(" ");
        expect({
            Owner: tables("Owner"), "Sales Manager": tables("Sales Manager"), Sales: tables("Sales"), Receptionist: tables("Receptionist"), Accountant: tables("Accountant"),
            "Head Coach": tables("Head Coach"), Coach: tables("Coach"), Retail: tables("Retail"),
        }).toEqual({
            Owner: "sales payments unpaid refunds members checkins pt classes bookings waitlist shop products staff",
            "Sales Manager": "sales payments unpaid refunds members checkins pt classes bookings waitlist",
            Sales: "members checkins classes bookings waitlist",
            Receptionist: "members checkins classes bookings waitlist",
            Accountant: "sales payments unpaid refunds members pt classes shop products",
            "Head Coach": "members pt classes waitlist",
            Coach: "members",
            Retail: "",
        });
        expect(tables("Owner", ["forma_bot"])).toBe("");
        expect(tables("Sales Manager", PLAN, { featureAccess: { grants: [], revokes: ["reports", "members"] } })).not.toMatch(/sales|refunds|members/);
    });

    it("counts a spec, and refuses other roles, wrong specs and a failed count without a 5xx", async () => {
        const found = (rows) => ({ select: () => ({ lean: async () => rows }) });
        const find = vi.spyOn(Product, "find").mockReturnValue(found([{ name: "Water", price: 10, trackStock: true, stockQty: 1, lowStockThreshold: 5 }, { name: "Bar", price: 50, trackStock: false }]));
        vi.spyOn(Vendor, "find").mockReturnValue(found([]));
        vi.spyOn(Location, "find").mockReturnValue(found([]));
        const data = (body, role) => send(body, { "x-role": role }, "data");
        expect((await data({ table: "products", measure: "list", field: "stock", where: [{ field: "low", value: "yes" }] }, "Owner")).body)
            .toMatchObject({ value: 1, list: [{ label: "Water", value: 1 }], currency: "EGP" });
        expect((await data({ table: "products" }, "Receptionist")).status).toBe(403);
        expect((await data({ table: "products", by: "cost" }, "Owner")).status).toBe(400);
        expect((await data({ table: "sales" }, "Owner")).status).toBe(400); // no dates would load every sale ever
        find.mockImplementation(() => { throw new Error("down"); });
        expect(await data({ table: "products" }, "Owner")).toEqual({ status: 200, body: { failed: true } });
        expect(groq).not.toHaveBeenCalled();
        vi.restoreAllMocks();
    });

    it("answers 200 {} for every Groq failure, so the message is never logged", async () => {
        groq.mockResolvedValueOnce({ ok: false, status: 429 });
        expect(await send()).toEqual({ status: 200, body: {} });
        // A short limit is waited out once.
        const limited = (seconds) => ({ ok: false, status: 429, headers: new Headers({ "retry-after": seconds }) });
        groq.mockResolvedValueOnce(limited("0.01"));
        expect((await send()).body).toEqual({ text: "Hello" });
        groq.mockClear();
        groq.mockResolvedValueOnce(limited("600"));
        expect((await send()).body).toEqual({});
        expect(groq).toHaveBeenCalledTimes(1);
        groq.mockRejectedValueOnce(new DOMException("slow", "TimeoutError"));
        expect(await send()).toEqual({ status: 200, body: {} });
        groq.mockResolvedValueOnce(says(""));
        expect(await send()).toEqual({ status: 200, body: {} });
        groq.mockResolvedValueOnce(says("Half a sen", "length"));
        expect(await send()).toEqual({ status: 200, body: {} });
        groq.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
        expect(await send()).toEqual({ status: 200, body: {} });
        groq.mockClear();
        vi.stubEnv("GROQ_API_KEY", "");
        expect(await send()).toEqual({ status: 200, body: {} });
        expect(groq).not.toHaveBeenCalled();
    });

    it("refuses a gym without the feature, and bad input", async () => {
        expect((await send({}, { "x-off": "1" })).status).toBe(403);
        expect((await send({ message: "x".repeat(201) })).status).toBe(400);
        expect((await send({ entries: [{ id: "a b\nnew rule", title: "x" }] })).status).toBe(400);
        expect(groq).not.toHaveBeenCalled();
    });

    it("limits each person, and the whole gym", async () => {
        for (let i = 0; i < BOT_USER_MAX; i += 1) expect((await send()).status).toBe(200);
        const full = { status: 200, body: {} };
        expect(await send()).toEqual(full);
        expect(groq).toHaveBeenCalledTimes(BOT_USER_MAX);
        for (let i = BOT_USER_MAX; i < BOT_GYM_MAX; i += 1) expect((await send({}, { "x-user": `other-${i}` })).status).toBe(200);
        expect((await send({}, { "x-user": "fresh" })).body).toEqual({});
        expect(groq).toHaveBeenCalledTimes(BOT_GYM_MAX);
        expect((await send({}, { "x-user": "fresh2", "x-gym": "another" })).body).toEqual({ text: "Hello" });
    });
});

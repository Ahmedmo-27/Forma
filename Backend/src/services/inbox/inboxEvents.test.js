import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { subscribe, publish, disconnectUser, subscriberCount } = require("./inboxEvents");

function mockRes() {
    const writes = [];
    const res = {
        writableEnded: false,
        write(chunk) {
            writes.push(String(chunk));
            return true;
        },
        end() {
            this.writableEnded = true;
        },
        on(event, fn) {
            this[`_on_${event}`] = fn;
        },
    };
    return { res, writes };
}

describe("inboxEvents SSE hub", () => {
    it("delivers inbox events to tenant subscribers only", () => {
        const a = mockRes();
        const b = mockRes();
        subscribe({ tenantId: "t1", userId: "u1", res: a.res });
        subscribe({ tenantId: "t2", userId: "u2", res: b.res });

        expect(subscriberCount("t1")).toBe(1);
        const sent = publish("t1", "message", { conversationId: "c1" });
        expect(sent).toBe(1);
        const aJoined = a.writes.join("");
        expect(aJoined).toContain("event: inbox");
        expect(aJoined).toContain("c1");
        expect(b.writes.join("")).not.toContain("c1");

        a.res._on_close?.();
        b.res._on_close?.();
    });

    it("ignores publish when nobody is listening", () => {
        expect(publish("empty-tenant", "status", { status: "read" })).toBe(0);
    });

    it("delivers user-scoped publish only to that user in the same tenant", () => {
        const u1 = mockRes();
        const u2 = mockRes();
        subscribe({ tenantId: "t-iso", userId: "u1", res: u1.res });
        subscribe({ tenantId: "t-iso", userId: "u2", res: u2.res });

        const sent = publish("t-iso", "message", { conversationId: "c-u1" }, { userId: "u1" });
        expect(sent).toBe(1);
        expect(u1.writes.join("")).toContain("c-u1");
        expect(u2.writes.join("")).not.toContain("c-u1");

        expect(publish("t-iso", "message", { conversationId: "c-none" }, { userId: "" })).toBe(0);
        expect(publish("t-iso", "message", { conversationId: "c-null" }, { userId: null })).toBe(0);

        u1.res._on_close?.();
        u2.res._on_close?.();
    });

    it("disconnects only the targeted user's SSE streams", () => {
        const u1 = mockRes();
        const u2 = mockRes();
        subscribe({ tenantId: "t-dc", userId: "u1", res: u1.res });
        subscribe({ tenantId: "t-dc", userId: "u2", res: u2.res });

        expect(subscriberCount("t-dc")).toBe(2);
        const closed = disconnectUser("t-dc", "u1");
        expect(closed).toBe(1);
        expect(u1.res.writableEnded).toBe(true);
        expect(u2.res.writableEnded).toBe(false);
        expect(subscriberCount("t-dc")).toBe(1);
        expect(subscriberCount("t-dc", "u1")).toBe(0);
        expect(subscriberCount("t-dc", "u2")).toBe(1);

        u2.res._on_close?.();
    });
});

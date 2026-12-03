import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { subscribe, publish, subscriberCount } = require("./inboxEvents");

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
});

import { describe, expect, it, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const Member = require("./Member");
const User = require("./User");
const { runWithTenant } = require("../context/tenantContext");

const id = () => new mongoose.Types.ObjectId();
// Other required fields are irrelevant here: the hook runs before validation fails on them.
const runHook = (member) => runWithTenant({ tenantId: id() }, () => member.validate().catch(() => {}));

describe("new contracts are stamped with the member's assigned rep", () => {
    it("ignores the creator and the proposer", async () => {
        const rep = id();
        const gm = id();
        const member = new Member({ assignedSales: rep });
        member.subscriptions.push({ createdBy: gm, salesManager: null }, { createdBy: gm, salesManager: gm });
        await runHook(member);
        expect(member.subscriptions.map((s) => String(s.salesManager))).toEqual([String(rep), String(rep)]);
        expect(String(member.subscriptions[0].createdBy)).toBe(String(gm));
    });

    it("leaves existing contracts alone after a reassignment", async () => {
        const oldRep = id();
        const member = Member.hydrate({ _id: id(), assignedSales: oldRep, subscriptions: [{ _id: id(), salesManager: oldRep }] });
        member.assignedSales = id();
        await runHook(member);
        expect(String(member.subscriptions[0].salesManager)).toBe(String(oldRep));
    });

    it("assigns the default GM to a member with no rep, not the proposer", async () => {
        const proposer = id();
        const gm = id();
        vi.spyOn(User, "find").mockReturnValue({ sort: () => ({ select: () => ({ lean: async () => [{ _id: gm }] }) }) });
        const member = new Member({});
        member.subscriptions.push({ createdBy: proposer, salesManager: proposer });
        await runHook(member);
        expect(String(member.assignedSales)).toBe(String(gm));
        expect(String(member.subscriptions[0].salesManager)).toBe(String(gm));
    });
});

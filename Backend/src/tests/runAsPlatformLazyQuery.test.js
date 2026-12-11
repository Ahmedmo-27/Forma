/**
 * QA 2026-12-11 H7: `runAsPlatform(() => Model.findById(...))` returned a lazy Query that
 * executed later under the caller's tenant context, so cross-tenant lookups (staff identity
 * requests, cross-gym email checks) came back empty. The helpers now execute it inside.
 */
const { runAsPlatform, runWithTenant, getTenantContext } = require("../context/tenantContext");

function fakeQuery() {
    const query = {
        seenContext: undefined,
        exec() {
            query.seenContext = getTenantContext();
            return Promise.resolve("result");
        },
        then(resolve, reject) {
            return query.exec().then(resolve, reject);
        },
    };
    return query;
}

describe("context helpers execute lazy queries inside their own context", () => {
    it("runAsPlatform executes a returned query in platform context, even when awaited inside a tenant", async () => {
        const q = fakeQuery();
        const result = await runWithTenant({ tenantId: "t1" }, () => runAsPlatform(() => q));
        expect(result).toBe("result");
        expect(q.seenContext?.isPlatform).toBe(true);
        expect(q.seenContext?.tenantId).toBeNull();
    });

    it("runWithTenant executes a returned query in that tenant's context", async () => {
        const q = fakeQuery();
        const result = await runAsPlatform(() => runWithTenant({ tenantId: "t2" }, () => q));
        expect(result).toBe("result");
        expect(q.seenContext?.tenantId).toBe("t2");
    });

    it("passes plain values and promises through unchanged", async () => {
        expect(runAsPlatform(() => 5)).toBe(5);
        await expect(runAsPlatform(async () => "ok")).resolves.toBe("ok");
    });
});

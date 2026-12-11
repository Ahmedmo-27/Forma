/**
 * App-level CSRF wiring (QA 2026-12-11 H1/H2):
 * - Cookie-authenticated mutations on staff and platform routes must come from an allowed Origin.
 * - Role change is a PATCH, not a state-changing GET.
 */
const http = require("http");

process.env.BASE_DOMAIN = process.env.BASE_DOMAIN || "forma-official.com";
if (!process.env.FRONTEND_ORIGIN) process.env.FRONTEND_ORIGIN = "http://localhost:5173";

const app = require("../../app");

describe("CSRF origin guard is mounted on all /api routes", () => {
    let server;
    let baseUrl;

    beforeAll(async () => {
        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    afterAll(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    const cases = [
        ["staff", "PATCH", "/api/users/me", "forma_tenant=x.y.z"],
        ["members", "POST", "/api/members", "forma_tenant=x.y.z"],
        ["platform", "POST", "/api/platform/tenants", "forma_platform=x.y.z"],
        ["role change", "PATCH", "/api/users/changerole/507f1f77bcf86cd799439011/Coach", "forma_tenant=x.y.z"],
    ];

    for (const [label, method, path, cookie] of cases) {
        it(`${label}: cookie mutation from a foreign Origin is refused`, async () => {
            const res = await fetch(`${baseUrl}${path}`, {
                method,
                headers: { Cookie: cookie, Origin: "https://evil.example", "Content-Type": "application/json" },
                body: "{}",
            });
            expect(res.status).toBe(403);
            expect((await res.json()).code).toBe("CSRF_ORIGIN_DENIED");
        });

        it(`${label}: cookie mutation with no Origin or Referer is refused`, async () => {
            const res = await fetch(`${baseUrl}${path}`, {
                method,
                headers: { Cookie: cookie, "Content-Type": "application/json" },
                body: "{}",
            });
            expect(res.status).toBe(403);
        });

        it(`${label}: cookie mutation from the app origin passes the guard`, async () => {
            const res = await fetch(`${baseUrl}${path}`, {
                method,
                headers: { Cookie: cookie, Origin: "http://localhost:5173", "Content-Type": "application/json" },
                body: "{}",
            });
            // Reaches auth, which rejects the fake token — but not the CSRF guard.
            expect(res.status).not.toBe(403);
        });
    }

    it("bearer-token mutation without Origin is not subject to the cookie CSRF guard", async () => {
        const res = await fetch(`${baseUrl}/api/users/me`, {
            method: "PATCH",
            headers: { Authorization: "Bearer x.y.z", "Content-Type": "application/json" },
            body: "{}",
        });
        // No DB in this test, so auth may 401 or 500 — the point is the CSRF guard did not refuse it.
        expect(res.status).not.toBe(403);
    });

    it("role change is registered as PATCH only (not a state-changing GET)", () => {
        const userRoutes = require("../../routes/userRoutes");
        const layers = userRoutes.stack.filter((l) => l.route && l.route.path === "/changerole/:id/:new_role");
        expect(layers.length).toBe(1);
        expect(layers[0].route.methods).toEqual({ patch: true });
    });
});

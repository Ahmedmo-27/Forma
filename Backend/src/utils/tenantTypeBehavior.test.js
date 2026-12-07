const {
    resolveTenantBehavior,
    allowsOpenGymDropIns,
    allowsSessionDropIns,
    allowsSessionsAndSchedule,
} = require("./tenantTypeBehavior");

describe("tenantTypeBehavior", () => {
    test("gym type enables sessions and both drop-in kinds", () => {
        const tenant = {
            tenantTypeId: {
                key: "gym",
                behavior: {
                    openGymDropIns: true,
                    sessionDropIns: true,
                    sessionsAndSchedule: true,
                },
            },
        };
        expect(allowsOpenGymDropIns(tenant)).toBe(true);
        expect(allowsSessionDropIns(tenant)).toBe(true);
        expect(allowsSessionsAndSchedule(tenant)).toBe(true);
    });

    test("academy type allows open-gym only", () => {
        const tenant = {
            tenantTypeId: {
                key: "academy",
                behavior: {
                    openGymDropIns: true,
                    sessionDropIns: false,
                    sessionsAndSchedule: false,
                },
            },
        };
        expect(allowsOpenGymDropIns(tenant)).toBe(true);
        expect(allowsSessionDropIns(tenant)).toBe(false);
        expect(allowsSessionsAndSchedule(tenant)).toBe(false);
    });

    test("reads a TenantType document directly", () => {
        expect(resolveTenantBehavior({ key: "gym", behavior: { sessionsAndSchedule: true } }))
            .toEqual({ openGymDropIns: false, sessionDropIns: false, sessionsAndSchedule: true });
    });

    test("a tenant without a loaded type gets nothing", () => {
        const none = { openGymDropIns: false, sessionDropIns: false, sessionsAndSchedule: false };
        expect(resolveTenantBehavior(null)).toEqual(none);
        expect(resolveTenantBehavior({ settings: {} })).toEqual(none);
        expect(resolveTenantBehavior({ settings: {}, tenantTypeId: "64b000000000000000000000" })).toEqual(none);
    });
});

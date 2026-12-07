const {
    resolveTenantBehavior,
    allowsOpenGymDropIns,
    allowsSessionDropIns,
    allowsSessionsAndSchedule,
    isGymSessionsMode,
    legacyGymModeFromBehavior,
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
        expect(legacyGymModeFromBehavior(tenant.tenantTypeId.behavior)).toBe("gym_sessions");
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
        expect(legacyGymModeFromBehavior(tenant.tenantTypeId.behavior)).toBe("gym");
    });

    test("legacy gym_sessions gymMode still maps via isGymSessionsMode", () => {
        expect(isGymSessionsMode({ settings: { gymMode: "gym_sessions" } })).toBe(true);
        expect(isGymSessionsMode({ settings: { gymMode: "gym" } })).toBe(false);
    });

    test("legacy floor-only gymMode yields open-gym behavior", () => {
        const behavior = resolveTenantBehavior({ settings: { gymMode: "gym" } });
        expect(behavior).toEqual({
            openGymDropIns: true,
            sessionDropIns: false,
            sessionsAndSchedule: false,
        });
    });
});

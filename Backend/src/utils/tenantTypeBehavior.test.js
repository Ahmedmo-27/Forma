const {
    resolveTenantBehavior,
    allowsOpenGymDropIns,
    allowsClassDropIns,
    allowsClassesAndSchedule,
    isGymClassesMode,
    legacyGymModeFromBehavior,
} = require("./tenantTypeBehavior");

describe("tenantTypeBehavior", () => {
    test("gym type enables classes and both drop-in kinds", () => {
        const tenant = {
            tenantTypeId: {
                key: "gym",
                behavior: {
                    openGymDropIns: true,
                    classDropIns: true,
                    classesAndSchedule: true,
                },
            },
        };
        expect(allowsOpenGymDropIns(tenant)).toBe(true);
        expect(allowsClassDropIns(tenant)).toBe(true);
        expect(allowsClassesAndSchedule(tenant)).toBe(true);
        expect(legacyGymModeFromBehavior(tenant.tenantTypeId.behavior)).toBe("gym_classes");
    });

    test("academy type allows open-gym only", () => {
        const tenant = {
            tenantTypeId: {
                key: "academy",
                behavior: {
                    openGymDropIns: true,
                    classDropIns: false,
                    classesAndSchedule: false,
                },
            },
        };
        expect(allowsOpenGymDropIns(tenant)).toBe(true);
        expect(allowsClassDropIns(tenant)).toBe(false);
        expect(allowsClassesAndSchedule(tenant)).toBe(false);
        expect(legacyGymModeFromBehavior(tenant.tenantTypeId.behavior)).toBe("gym");
    });

    test("legacy gym_classes gymMode still maps via isGymClassesMode", () => {
        expect(isGymClassesMode({ settings: { gymMode: "gym_classes" } })).toBe(true);
        expect(isGymClassesMode({ settings: { gymMode: "gym" } })).toBe(false);
    });

    test("legacy floor-only gymMode yields open-gym behavior", () => {
        const behavior = resolveTenantBehavior({ settings: { gymMode: "gym" } });
        expect(behavior).toEqual({
            openGymDropIns: true,
            classDropIns: false,
            classesAndSchedule: false,
        });
    });
});

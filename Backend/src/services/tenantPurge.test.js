const fs = require("fs");
const path = require("path");
const { KEPT_MODELS, tenantOwnedModels } = require("./tenantPurge");

/**
 * Platform-wide models: no gym owns their rows. A new model must either carry a
 * tenantId (then it counts as gym-owned) or be added here on purpose.
 */
const PLATFORM_MODELS = [
    "Announcement", "AuditDeadLetter", "Campaign", "Coupon", "Feature", "Plan", "PlanPrice",
    "PlatformAdmin", "PlatformCounter", "PlatformMetricSnapshot", "PlatformSetting", "PlatformUser",
    "ReferenceEquipment", "ReferenceExercise", "ReferenceFood", "ScheduledJobRun", "SchedulerLock",
    "Tenant", "TenantType",
    "CrossTenantStaffRequest", // belongs to two gyms
];

describe("gym-owned models", () => {
    it("accounts for every model: gym-owned, kept on purpose, or platform-wide", () => {
        const dir = path.join(__dirname, "../models");
        const all = fs.readdirSync(dir)
            .filter((file) => file.endsWith(".js") && !file.endsWith(".test.js"))
            .map((file) => require(path.join(dir, file))?.modelName)
            .filter(Boolean);
        const purged = tenantOwnedModels().map((model) => model.modelName);
        const known = new Set([...purged, ...KEPT_MODELS, ...PLATFORM_MODELS]);
        expect(all.filter((name) => !known.has(name))).toEqual([]);
        expect(purged.length).toBeGreaterThan(80);
    });
});

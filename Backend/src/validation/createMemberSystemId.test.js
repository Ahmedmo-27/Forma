import { createRequire } from "module";
import { describe, it, expect } from "vitest";

const require = createRequire(import.meta.url);
const { createMemberSchema } = require("./schemas");

const base = { name: "Test Person", phones: "01012345678" };

describe("createMemberSchema manual systemId", () => {
    it("leaves systemId out when blank so the automatic id (500+) is used", () => {
        expect(createMemberSchema.parse({ ...base }).systemId).toBeUndefined();
        expect(createMemberSchema.parse({ ...base, systemId: "" }).systemId).toBeUndefined();
        expect(createMemberSchema.parse({ ...base, systemId: null }).systemId).toBeUndefined();
    });

    it("accepts a hand-entered id below the automatic floor", () => {
        expect(createMemberSchema.parse({ ...base, systemId: "42" }).systemId).toBe(42);
        expect(createMemberSchema.parse({ ...base, systemId: 120 }).systemId).toBe(120);
    });

    it("accepts a hand-entered id above the floor", () => {
        expect(createMemberSchema.parse({ ...base, systemId: " 812 " }).systemId).toBe(812);
    });

    it("rejects ids that are not positive whole numbers", () => {
        for (const bad of ["abc", "12.5", 0, -3, "S100"]) {
            const result = createMemberSchema.safeParse({ ...base, systemId: bad });
            expect(result.success, String(bad)).toBe(false);
        }
    });
});

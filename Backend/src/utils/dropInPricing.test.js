import { describe, expect, it, vi, beforeEach } from "vitest";
import Tenant from "../models/Tenant";
import Location from "../models/Location";
import Session from "../models/Session";
import {
    asMoney,
    getTenantDropInDefaults,
    resolveOpenGymDropInPrice,
    resolveSessionDropInPrice,
} from "./dropInPricing";

const selectLean = (value) => ({
    select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue(value),
    }),
});

describe("dropInPricing", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("rounds money to two decimals and rejects negatives", () => {
        expect(asMoney(12.345)).toBe(12.35);
        expect(asMoney(-1, 5)).toBe(5);
        expect(asMoney("x", 3)).toBe(3);
    });

    it("reads tenant defaults", async () => {
        vi.spyOn(Tenant, "findById").mockReturnValue(selectLean({
            settings: { defaultSessionDropInPrice: 150, defaultOpenGymDropInPrice: 200 },
        }));
        await expect(getTenantDropInDefaults("t1")).resolves.toEqual({
            defaultSessionDropInPrice: 150,
            defaultOpenGymDropInPrice: 200,
        });
    });

    it("uses branch open-gym override when set, else tenant default", async () => {
        vi.spyOn(Tenant, "findById").mockReturnValue(selectLean({
            settings: { defaultOpenGymDropInPrice: 100, defaultSessionDropInPrice: 80 },
        }));
        vi.spyOn(Location, "findById").mockReturnValue(selectLean({
            name: "Main",
            locationId: "L1",
            openGymDropInPrice: 250,
        }));
        await expect(resolveOpenGymDropInPrice("t1", "loc1")).resolves.toMatchObject({
            price: 250,
            source: "branch",
            defaultPrice: 100,
        });

        Location.findById.mockReturnValue(selectLean({
            name: "Main",
            locationId: "L1",
            openGymDropInPrice: null,
        }));
        await expect(resolveOpenGymDropInPrice("t1", "loc1")).resolves.toMatchObject({
            price: 100,
            source: "default",
        });
    });

    it("uses session drop-in override when set and rejects disabled sessions", async () => {
        vi.spyOn(Tenant, "findById").mockReturnValue(selectLean({
            settings: { defaultSessionDropInPrice: 120, defaultOpenGymDropInPrice: 100 },
        }));
        vi.spyOn(Session, "findById").mockReturnValue(selectLean({
            name: "HIIT",
            isActive: true,
            allowDropIn: true,
            dropInPrice: 180,
        }));
        await expect(resolveSessionDropInPrice("t1", "c1")).resolves.toMatchObject({
            price: 180,
            source: "session",
        });

        Session.findById.mockReturnValue(selectLean({
            name: "Private",
            isActive: true,
            allowDropIn: false,
            dropInPrice: null,
        }));
        await expect(resolveSessionDropInPrice("t1", "c2")).resolves.toMatchObject({
            code: "DROP_IN_DISABLED",
            error: "Drop-ins are disabled for this session",
        });
    });
});

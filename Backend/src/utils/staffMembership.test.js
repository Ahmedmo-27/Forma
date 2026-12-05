import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
const {
    membershipShape,
    seedMembershipsFromFields,
    resolveMembership,
    hasActiveMembership,
    withMembershipContext,
    upsertMembership,
    setStaffRoleInTenant,
    repairSingleTenantRoleDrift,
    transferHomeTenant,
    staffScopeFilter,
} = require("./staffMembership");

describe("staffMembership", () => {
    const tenantA = new mongoose.Types.ObjectId();
    const tenantB = new mongoose.Types.ObjectId();

    it("seeds a home membership from legacy fields", () => {
        const seeded = seedMembershipsFromFields({
            tenantId: tenantA,
            role: "Sales",
            canAccessAllLocations: false,
            allowedLocationIds: [],
        });
        expect(seeded).toHaveLength(1);
        expect(String(seeded[0].tenantId)).toBe(String(tenantA));
        expect(seeded[0].role).toBe("Sales");
    });

    it("resolves legacy users without memberships array", () => {
        const user = { tenantId: tenantA, role: "Owner", canAccessAllLocations: true };
        expect(resolveMembership(user, tenantA)).toMatchObject({ role: "Owner", legacy: true });
        expect(hasActiveMembership(user, tenantB)).toBe(false);
    });

    it("overlays role from membership for a secondary gym", () => {
        const user = {
            _id: new mongoose.Types.ObjectId(),
            tenantId: tenantA,
            role: "Owner",
            canAccessAllLocations: true,
            allowedLocationIds: [],
            memberships: [
                membershipShape({ tenantId: tenantA, role: "Owner", canAccessAllLocations: true }),
                membershipShape({ tenantId: tenantB, role: "Receptionist", canAccessAllLocations: false }),
            ],
        };
        const view = withMembershipContext(user, tenantB);
        expect(view.role).toBe("Receptionist");
        expect(view.canAccessAllLocations).toBe(false);
    });

    it("upserts a second membership without dropping the home one", () => {
        const user = {
            tenantId: tenantA,
            role: "Coach",
            canAccessAllLocations: false,
            allowedLocationIds: [],
            memberships: [],
            markModified() {},
        };
        upsertMembership(user, { tenantId: tenantA, role: "Coach" });
        upsertMembership(user, { tenantId: tenantB, role: "Sales" });
        expect(user.memberships).toHaveLength(2);
        expect(user.role).toBe("Coach");
        expect(resolveMembership(user, tenantB).role).toBe("Sales");
    });

    it("transferHomeTenant replaces memberships and home tenantId", () => {
        const user = {
            tenantId: tenantA,
            role: "Coach",
            memberships: [
                membershipShape({ tenantId: tenantA, role: "Coach" }),
                membershipShape({ tenantId: tenantB, role: "Sales" }),
            ],
            markModified() {},
        };
        transferHomeTenant(user, { tenantId: tenantB, role: "Receptionist", canAccessAllLocations: true });
        expect(String(user.tenantId)).toBe(String(tenantB));
        expect(user.role).toBe("Receptionist");
        expect(user.memberships).toHaveLength(1);
    });

    it("staffScopeFilter matches home or active membership", () => {
        const filter = staffScopeFilter(tenantB, { role: "Sales" });
        expect(filter.$and).toHaveLength(2);
        expect(filter.$and[1].$or).toHaveLength(2);
    });

    it("setStaffRoleInTenant updates membership and home top-level role", () => {
        const user = {
            tenantId: tenantA,
            role: "Coach",
            canAccessAllLocations: false,
            allowedLocationIds: [tenantB],
            memberships: [
                membershipShape({
                    tenantId: tenantA,
                    role: "Coach",
                    allowedLocationIds: [tenantB],
                }),
            ],
            markModified() {},
        };
        setStaffRoleInTenant(user, tenantA, "Sales");
        expect(user.role).toBe("Sales");
        expect(resolveMembership(user, tenantA).role).toBe("Sales");
        expect(String(resolveMembership(user, tenantA).allowedLocationIds[0])).toBe(String(tenantB));
    });

    it("upsertMembership drops memberships missing tenantId instead of throwing", () => {
        const user = {
            tenantId: tenantA,
            role: "Coach",
            canAccessAllLocations: false,
            allowedLocationIds: [],
            memberships: [
                { role: "Coach", status: "active" },
                membershipShape({ tenantId: tenantA, role: "Coach" }),
            ],
            markModified() {},
        };
        upsertMembership(user, { tenantId: tenantA, role: "Sales" });
        expect(user.memberships).toHaveLength(1);
        expect(user.memberships[0].role).toBe("Sales");
        expect(String(user.memberships[0].tenantId)).toBe(String(tenantA));
    });

    it("upsertMembership writes schema-safe plain objects even from mongoose-like subdocs", () => {
        const dirty = membershipShape({
            tenantId: tenantA,
            role: "Coach",
            allowedLocationIds: [tenantB],
        });
        dirty.$__ = { activePaths: { paths: {} } };
        dirty.parent = () => null;
        dirty.toObject = function toObject() {
            return {
                tenantId: this.tenantId,
                role: this.role,
                allowedLocationIds: this.allowedLocationIds,
                canAccessAllLocations: this.canAccessAllLocations,
                status: this.status,
                createdAt: this.createdAt,
            };
        };
        const user = {
            tenantId: tenantA,
            role: "Coach",
            canAccessAllLocations: false,
            allowedLocationIds: [tenantB],
            memberships: [dirty],
            markModified() {},
        };
        upsertMembership(user, { tenantId: tenantA, role: "Sales", allowedLocationIds: [tenantB] });
        expect(user.memberships).toHaveLength(1);
        expect(user.memberships[0].role).toBe("Sales");
        expect(user.memberships[0].$__).toBeUndefined();
        expect(typeof user.memberships[0].parent).toBe("undefined");
        expect(Object.keys(user.memberships[0]).sort()).toEqual([
            "allowedLocationIds",
            "canAccessAllLocations",
            "createdAt",
            "role",
            "status",
            "tenantId",
        ].sort());
    });

    it("setStaffRoleInTenant updates only the target gym membership for dual staff", () => {
        const user = {
            tenantId: tenantA,
            role: "Coach",
            canAccessAllLocations: false,
            allowedLocationIds: [],
            memberships: [
                membershipShape({ tenantId: tenantA, role: "Coach" }),
                membershipShape({ tenantId: tenantB, role: "Sales" }),
            ],
            markModified() {},
        };
        setStaffRoleInTenant(user, tenantB, "Receptionist");
        expect(user.role).toBe("Coach");
        expect(resolveMembership(user, tenantA).role).toBe("Coach");
        expect(resolveMembership(user, tenantB).role).toBe("Receptionist");
    });

    it("repairSingleTenantRoleDrift syncs home membership to top-level role", () => {
        const user = {
            tenantId: tenantA,
            role: "Sales",
            memberships: [
                membershipShape({ tenantId: tenantA, role: "Coach" }),
            ],
            markModified() {},
        };
        expect(repairSingleTenantRoleDrift(user)).toBe(true);
        expect(resolveMembership(user, tenantA).role).toBe("Sales");
        expect(repairSingleTenantRoleDrift(user)).toBe(false);
    });

    it("repairSingleTenantRoleDrift skips multi-membership users", () => {
        const user = {
            tenantId: tenantA,
            role: "Sales",
            memberships: [
                membershipShape({ tenantId: tenantA, role: "Coach" }),
                membershipShape({ tenantId: tenantB, role: "Sales" }),
            ],
            markModified() {},
        };
        expect(repairSingleTenantRoleDrift(user)).toBe(false);
        expect(user.memberships[0].role).toBe("Coach");
    });
});

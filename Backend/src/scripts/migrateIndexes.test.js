import { describe, it, expect } from "vitest";
import { diffCollectionIndexes, normalizeIndexSpec } from "./migrateIndexes";

describe("migrateIndexes planner", () => {
    it("identifies missing indexes to create and preserves matching indexes", () => {
        const schemaIndexes = [
            [{ tenantId: 1, createdAt: -1 }, {}],
            [{ tenantId: 1, email: 1 }, { unique: true, name: "tenant_email_unique" }],
        ];
        const existingIndexes = [
            { name: "_id_", key: { _id: 1 } },
            { name: "tenantId_1_createdAt_-1", key: { tenantId: 1, createdAt: -1 } },
        ];

        const plan = diffCollectionIndexes(schemaIndexes, existingIndexes, []);
        expect(plan.existing).toHaveLength(1);
        expect(plan.toCreate).toHaveLength(1);
        expect(plan.toCreate[0]).toEqual(
            normalizeIndexSpec({ tenantId: 1, email: 1 }, { unique: true, name: "tenant_email_unique" })
        );
        expect(plan.conflicts).toHaveLength(0);
        expect(plan.toDropLegacy).toHaveLength(0);
        expect(plan.stale).toHaveLength(0);
    });

    it("detects option conflicts such as TTL or partialFilterExpression drift", () => {
        const schemaIndexes = [
            [{ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 60 }],
            [{ tenantId: 1, phoneKey: 1 }, { unique: true, partialFilterExpression: { phoneKey: { $gt: "" } } }],
        ];
        const existingIndexes = [
            { name: "_id_", key: { _id: 1 } },
            { name: "createdAt_1", key: { createdAt: 1 }, expireAfterSeconds: 60 * 60 * 24 * 90 },
            {
                name: "tenantId_1_phoneKey_1",
                key: { tenantId: 1, phoneKey: 1 },
                unique: true,
                partialFilterExpression: { phoneKey: { $gt: "" } },
            },
        ];

        const plan = diffCollectionIndexes(schemaIndexes, existingIndexes, []);
        expect(plan.existing).toHaveLength(1);
        expect(plan.conflicts).toHaveLength(1);
        expect(plan.conflicts[0].current.name).toBe("createdAt_1");
    });

    it("distinguishes legacy drops from unlisted stale indexes and never drops active schema indexes", () => {
        const schemaIndexes = [[{ tenantId: 1, systemId: 1 }, { unique: true }]];
        const existingIndexes = [
            { name: "_id_", key: { _id: 1 } },
            { name: "tenantId_1_systemId_1", key: { tenantId: 1, systemId: 1 }, unique: true },
            { name: "systemId_1", key: { systemId: 1 }, unique: true },
            { name: "old_manual_idx", key: { legacyField: 1 } },
        ];

        const plan = diffCollectionIndexes(schemaIndexes, existingIndexes, [
            "systemId_1",
            "tenantId_1_systemId_1", // even if mislisted, must never drop active schema index
        ]);

        expect(plan.toDropLegacy.map((i) => i.name)).toEqual(["systemId_1"]);
        expect(plan.stale.map((i) => i.name)).toEqual(["old_manual_idx"]);
    });

    it("treats differing compound key order as distinct indexes", () => {
        const schemaIndexes = [[{ tenantId: 1, grain: 1, locationId: 1, localDate: 1 }, {}]];
        const existingIndexes = [
            { name: "_id_", key: { _id: 1 } },
            { name: "tenantId_1_grain_1_localDate_1_locationId_1", key: { tenantId: 1, grain: 1, localDate: 1, locationId: 1 } },
        ];

        const plan = diffCollectionIndexes(schemaIndexes, existingIndexes, []);
        expect(plan.toCreate).toHaveLength(1);
        expect(plan.stale).toHaveLength(1);
    });

    it("allows partial and non-partial indexes with identical keys to coexist without false conflict", () => {
        const schemaIndexes = [
            [{ tenantId: 1 }, {}],
            [
                { tenantId: 1 },
                { unique: true, partialFilterExpression: { status: "processing" }, name: "one_processing_import_per_tenant" },
            ],
        ];
        const existingIndexes = [
            { name: "_id_", key: { _id: 1 } },
            { name: "tenantId_1", key: { tenantId: 1 } },
        ];

        const plan = diffCollectionIndexes(schemaIndexes, existingIndexes, []);
        expect(plan.existing).toHaveLength(1);
        expect(plan.conflicts).toHaveLength(0);
        expect(plan.toCreate).toHaveLength(1);
        expect(plan.toCreate[0].options.name).toBe("one_processing_import_per_tenant");
    });

    it("does not double-count conflicting indexes as stale or legacy drops", () => {
        const schemaIndexes = [
            [{ tenantId: 1, systemId: 1 }, { unique: true, partialFilterExpression: { systemId: { $type: "number" } } }],
        ];
        const existingIndexes = [
            { name: "_id_", key: { _id: 1 } },
            { name: "tenantId_1_systemId_1", key: { tenantId: 1, systemId: 1 }, unique: true, sparse: true },
        ];

        const plan = diffCollectionIndexes(schemaIndexes, existingIndexes, []);
        expect(plan.conflicts).toHaveLength(1);
        expect(plan.conflicts[0].current.name).toBe("tenantId_1_systemId_1");
        expect(plan.stale).toHaveLength(0);
        expect(plan.toDropLegacy).toHaveLength(0);
    });
});

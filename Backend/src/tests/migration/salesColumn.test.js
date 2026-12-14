import { describe, it, expect, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const User = require("../../models/User");
const { TABLE_TEMPLATES } = require("../../services/migration/templateGenerator");
const { buildDraftFromWorkbook, validateStaffAssigneesForSections } = require("../../services/migration/sectionDraftBuilder");

const csv = (rows) => Buffer.from(rows.map((r) => r.map((c) => `"${c}"`).join(",")).join("\n"), "utf8");

describe("import template: Assigned Sales column", () => {
    it("reads the template's sales column and assigns each row to the matched rep", async () => {
        const spec = TABLE_TEMPLATES.contracts;
        const at = (h) => spec.headers.indexOf(h);
        const row = (name, phone, sales) => {
            const r = spec.headers.map(() => "");
            r[at("Name (Required)")] = name;
            r[at("Phone (Required)")] = phone;
            r[at("Package Name (Required)")] = "1 Month";
            r[at("Start Date (Optional)")] = "05/03/2026";
            r[at("Assigned Sales (Optional)")] = sales;
            return r;
        };
        const buffer = csv([
            spec.headers,
            row("Ahmed Ali", "01001234567", "Sara"),
            row("Mona Adel", "01001234568", "Sara"),
            row("Omar Fathy", "01001234569", "Karim Samy"),
        ]);
        const built = await buildDraftFromWorkbook({ buffer, fileName: "contracts-template.csv" });
        const section = built.sections[0];
        const salesCol = section.columns.find((c) => c.header === "Assigned Sales (Optional)");
        expect(salesCol.role).toBe("salesman");
        expect(salesCol.excluded).toBe(false);
        expect(section.rows.map((r) => r.salesman)).toEqual(["Sara", "Sara", "Karim Samy"]);
        expect(String(section.rows[0].date).slice(0, 10)).toBe("2026-03-05");

        const staff = [
            { _id: "u1", name: "Sara Nabil", role: "Sales" },
            { _id: "u2", name: "Karim Samy", role: "Sales Manager" },
        ];
        vi.spyOn(User, "findOne").mockReturnValue({ select: () => ({ lean: async () => null }) });
        vi.spyOn(User, "find").mockReturnValue({ select: () => ({ lean: async () => staff }) });
        await validateStaffAssigneesForSections(built.sections);
        expect(section.rows.map((r) => r.salesmanId)).toEqual(["u1", "u1", "u2"]);
    });
});

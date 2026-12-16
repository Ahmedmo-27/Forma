import { describe, expect, it } from "vitest";
import { filterRows } from "./filterRows.js";

const rows = [{ name: "Mona Ali", role: "Sales" }, { name: "Omar", role: "Sales" }, { name: "Mona Adel", role: "Coach" }];
const filters = [
    { key: "name", search: true, text: (row) => row.name },
    { key: "role", options: [{ value: "Sales" }, { value: "Coach" }], match: (row, role) => row.role === role },
];
const names = (values) => filterRows(rows, filters, values).shown.map((row) => row.name);

describe("filterRows", () => {
    it("shows everything when nothing is chosen", () => expect(names({ name: "  ", role: "all" })).toHaveLength(3));
    it("needs every chosen filter to match", () => expect(names({ name: "mona", role: "Sales" })).toEqual(["Mona Ali"]));
    it("ignores a choice that is no longer offered", () => expect(names({ role: "Accountant" })).toHaveLength(3));
});

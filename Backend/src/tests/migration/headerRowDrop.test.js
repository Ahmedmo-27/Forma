const { splitWorkbookSections } = require("../../services/migration/sectionSplitter");
const { detectHeaderRow, looksLikeHeaderCell, looksLikeHeaderRow } = require("../../services/migration/sheetReader");

// Regression: data rows whose cells merely *contain* a header alias ("Ismail" ⊃ "mail",
// "عبد الرحمن" ⊃ "من", "Gym Maadi" ⊃ "gym") were read as a mid-sheet header. A trailing one
// was dropped as a lone header block, so a 31-row sheet imported 30 rows.
const HEADER = ["Name", "Phone", "Offer", "Branch", "Amount"];
const NAMES = ["Ahmed Ali", "Sara Nabil", "Omar Fathy", "Mona Adel", "Karim Samy"];

function sheetWith(badIndex, badRow) {
    const rows = [];
    for (let i = 0; i < 31; i += 1) {
        rows.push([`${NAMES[i % 5]} ${i}`, `010${10000000 + i}`, "Gold", "Maadi", 1500]);
    }
    if (badIndex != null) rows[badIndex] = badRow;
    return [{ name: "Members", index: 0, matrix: [HEADER, ...rows] }];
}

function totalRows(sections) {
    return sections.reduce((n, s) => n + s.dataRows.length, 0);
}

describe("header detection never swallows data rows", () => {
    it.each([
        ["last row", 30, ["Ismail Hatem", "01011111111", "3 Months", "Maadi", 1500]],
        ["middle row", 15, ["عبد الرحمن", "01011111111", "Gold", "Gym Maadi", 1500]],
        ["first row", 0, ["Captain Ali", "01011111111", "Gold package", "Maadi", 1500]],
        ["member + months", 30, ["Member Tolba", "01011111111", "12 Months", "Maadi", 3000]],
    ])("keeps all 31 rows in one section when the %s looks header-ish", (_label, idx, row) => {
        const sections = splitWorkbookSections(sheetWith(idx, row));
        expect(sections).toHaveLength(1);
        expect(sections[0].headers).toEqual(HEADER);
        expect(totalRows(sections)).toBe(31);
    });

    it("matches aliases as whole words only", () => {
        expect(looksLikeHeaderCell("Member Name")).toBe(true);
        expect(looksLikeHeaderCell("Phone Number")).toBe(true);
        expect(looksLikeHeaderCell("Ismail Hatem")).toBe(false);
        expect(looksLikeHeaderCell("عبد الرحمن")).toBe(false);
        expect(looksLikeHeaderCell("Captain Ali")).toBe(false);
    });

    it("never treats a row holding a phone, date or number as a header", () => {
        expect(looksLikeHeaderRow(["Member", "Phone", "Package"])).toBe(true);
        expect(looksLikeHeaderRow(["Member Name", "01011111111", "Package"])).toBe(false);
        expect(looksLikeHeaderRow(["Member Name", "Branch", 1500])).toBe(false);
        expect(detectHeaderRow([["Member Ali", "01011111111", "Gold package", "Gym Maadi"]]).dataStart).toBe(0);
    });

    it("still splits genuinely stacked tables", () => {
        const matrix = [
            ["Name", "Phone"], ["Ahmed Ali", "01011111111"], ["Sara Nabil", "01022222222"],
            ["Product", "Price", "Stock"], ["Water", 10, 50], ["Protein Bar", 25, 40],
        ];
        const sections = splitWorkbookSections([{ name: "S", index: 0, matrix }]);
        expect(sections).toHaveLength(2);
        expect(totalRows(sections)).toBe(4);
    });
});

import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { parseRowDate } = require("../../services/migration/draftBuilder");

describe("import row dates", () => {
    it("reads slash dates day first, as the template writes them", () => {
        expect(parseRowDate("05/03/2026")).toBe("2026-03-05T00:00:00.000Z");
        expect(parseRowDate("5-3-26")).toBe("2026-03-05T00:00:00.000Z");
        expect(parseRowDate("05.03.2026")).toBe("2026-03-05T00:00:00.000Z");
    });

    it("still reads ISO dates and month-first rows that can't be day first", () => {
        expect(parseRowDate("2026-03-05")).toBe("2026-03-05T00:00:00.000Z");
        expect(parseRowDate("03/25/2026")).toBe("2026-03-25T00:00:00.000Z");
    });

    it("reads a two-digit year after this one as the 1900s", () => {
        expect(parseRowDate("15/04/90")).toBe("1990-04-15T00:00:00.000Z");
    });

    it("rejects impossible dates", () => {
        expect(parseRowDate("31/02/2026")).toBeNull();
    });
});

const { matchStaffCandidate } = require("../../services/migration/resolveStaffUserByLabel");

describe("import sales rep names", () => {
    const staff = [
        { _id: "1", name: "Ahmed Mostafa", username: "forma.ahmed.mostafa" },
        { _id: "2", name: "Sara Nabil", username: "forma.sara" },
        { _id: "3", name: "Ahmed Kamal", username: "forma.ahmed.kamal" },
        { _id: "4", name: "أسامة علي", username: "forma.osama" },
    ];

    it("matches a first name when only one person has it", () => {
        expect(matchStaffCandidate("sara", staff)?._id).toBe("2");
        expect(matchStaffCandidate("اسامه", staff)?._id).toBe("4");
    });

    it("refuses a first name shared by two people", () => {
        expect(matchStaffCandidate("Ahmed", staff)).toBeNull();
        expect(matchStaffCandidate("Ahmed K", staff)).toBeNull();
        expect(matchStaffCandidate("Ahmed Kam", staff)?._id).toBe("3");
    });
});

describe("matchExistingPackage", () => {
    const { matchExistingPackage } = require("../../services/migration/draftBuilder");
    const { parseOfferText } = require("../../services/migration/offerParser");
    // Both are 12-month, no-freeze packages; the older one used to win on terms alone.
    const packages = [
        { _id: "fight", name: "100 (sessions offer fight location)", duration: "12 months", freezeLimitDays: 0, isShared: false, price: 6800 },
        { _id: "hustle", name: "1 Year CrossFit Hustle Club", duration: "12 months", freezeLimitDays: 0, isShared: false, price: 6800 },
    ];
    it("picks the package with the sheet's exact name", () => {
        const name = "1 Year  CrossFit Hustle club";
        expect(matchExistingPackage(parseOfferText(name, 6800), packages, name).packageId).toBe("hustle");
    });
});

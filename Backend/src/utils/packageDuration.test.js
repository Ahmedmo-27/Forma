const {
    durationToMonths,
    formatPackageDuration,
    isValidPackageDuration,
    calcEndDate,
} = require("./packageDuration");

describe("packageDuration", () => {
    test("parses legacy and N-month strings", () => {
        expect(durationToMonths("1 month")).toBe(1);
        expect(durationToMonths("3 months")).toBe(3);
        expect(durationToMonths("6 months")).toBe(6);
        expect(durationToMonths("1 year")).toBe(12);
        expect(durationToMonths("5 months")).toBe(5);
        expect(durationToMonths("24 months")).toBe(24);
        expect(durationToMonths("0 months")).toBeNull();
        expect(durationToMonths("forever")).toBeNull();
    });

    test("formats months to canonical strings", () => {
        expect(formatPackageDuration(1)).toBe("1 month");
        expect(formatPackageDuration(2)).toBe("2 months");
        expect(formatPackageDuration(12)).toBe("12 months");
        expect(formatPackageDuration(0)).toBeNull();
    });

    test("validates 1–120 months including legacy year", () => {
        expect(isValidPackageDuration("1 month")).toBe(true);
        expect(isValidPackageDuration("1 year")).toBe(true);
        expect(isValidPackageDuration("7 months")).toBe(true);
        expect(isValidPackageDuration("120 months")).toBe(true);
        expect(isValidPackageDuration("121 months")).toBe(false);
        expect(isValidPackageDuration("")).toBe(false);
    });

    test("calcEndDate adds calendar months", () => {
        const start = new Date("2026-01-15T12:00:00.000Z");
        expect(calcEndDate(start, "2 months").toISOString()).toBe(
            new Date("2026-03-15T12:00:00.000Z").toISOString()
        );
        expect(calcEndDate(start, "1 year").toISOString()).toBe(
            new Date("2027-01-15T12:00:00.000Z").toISOString()
        );
    });
});

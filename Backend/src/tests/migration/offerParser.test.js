const {
    parseOfferText,
    packageKeyFromParsed,
    suggestPackageName,
} = require("../../services/migration/offerParser");

describe("parseOfferText", () => {
    test("parses membership with freeze", () => {
        const parsed = parseOfferText("6 months + 1 month freeze for 4800", 4800);
        expect(parsed.kind).toBe("membership");
        expect(parsed.durationMonths).toBeGreaterThanOrEqual(6);
        expect(parsed.freezeDays).toBe(30);
        expect(parsed.amountHint).toBe(4800);
        expect(parsed.confidence).toBe("high");
    });

    test("parses drop-in", () => {
        const parsed = parseOfferText("dropin 350", 350);
        expect(parsed.kind).toBe("dropin");
        expect(parsed.amountHint).toBe(350);
    });

    test("parses share offer", () => {
        const parsed = parseOfferText("7 months share  6500", 6500);
        expect(parsed.kind).toBe("membership");
        expect(parsed.shared).toBe(true);
    });

    test("parses session pack", () => {
        const parsed = parseOfferText("36 session for 3800", 3800);
        expect(parsed.kind).toBe("session_pack");
        expect(parsed.sessionLimit).toBe(36);
    });

    test("detects visa payment method", () => {
        const parsed = parseOfferText("1650 VISA (1 MONTH) + 350 dropin", 1650);
        expect(parsed.paymentMethod).toBe("card");
        expect(parsed.durationMonths).toBeGreaterThanOrEqual(1);
    });

    test("parses headerless members-file style offer", () => {
        const parsed = parseOfferText("6 month + 2 month freeze", 4800);
        expect(parsed.kind).toBe("membership");
        expect(parsed.freezeDays).toBe(60);
    });

    test("builds package key and name", () => {
        const parsed = parseOfferText("3 months + 2 weeks freeze", 4000);
        const key = packageKeyFromParsed(parsed);
        expect(key).toContain("membership");
        expect(suggestPackageName(parsed)).toMatch(/month/i);
    });
});

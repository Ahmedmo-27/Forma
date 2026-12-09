const {
    assignPackageSchema,
    updateSubscriptionSchema,
    addNoteSchema,
    createExceptionSchema,
    salesRequestSchema,
    updateMemberSchema,
    tenantSettingsSchema,
    createPackageSchema,
} = require("./schemas");

const basePayload = {
    packageId: "507f1f77bcf86cd799439011",
    name: "Gold",
    duration: "1 month",
};

describe("assignPackageSchema", () => {
    it("rejects zero pricePaid", () => {
        const result = assignPackageSchema.safeParse({ ...basePayload, pricePaid: 0 });
        expect(result.success).toBe(false);
    });

    it("accepts positive pricePaid with full payment method", () => {
        const result = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 100,
            paymentPlan: { mode: "full", method: "cash" },
        });
        expect(result.success).toBe(true);
    });

    it("requires payment method for full mode", () => {
        const missing = assignPackageSchema.safeParse({ ...basePayload, pricePaid: 100 });
        expect(missing.success).toBe(false);

        const noMethod = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 100,
            paymentPlan: { mode: "full" },
        });
        expect(noMethod.success).toBe(false);
    });

    it("rejects deposit mode with zero upfront when deposit fields are empty", () => {
        const result = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 50,
            paymentPlan: { mode: "deposit", deposit: { initialPaid: 0, initialPercent: 0 } },
        });
        expect(result.success).toBe(false);
    });

    it("accepts deposit mode with a positive initialPaid", () => {
        const result = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 200,
            paymentPlan: {
                mode: "deposit",
                method: "cash",
                deposit: { initialPaid: 200, settleByMode: "period_days", periodDays: 30 },
            },
        });
        expect(result.success).toBe(true);
    });

    it("requires payment method for deposit mode", () => {
        const result = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 200,
            paymentPlan: {
                mode: "deposit",
                deposit: { initialPaid: 200, settleByMode: "period_days", periodDays: 30 },
            },
        });
        expect(result.success).toBe(false);
    });

    it("accepts installments mode with rows and positive first payment", () => {
        const result = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 500,
            paymentPlan: {
                mode: "installments",
                method: "visa",
                listPrice: 1000,
                installmentScheduleMeta: { dueMode: "equal_splits", count: 2 },
                installments: [{ agreedPercent: 50 }, { agreedPercent: 50 }],
            },
        });
        expect(result.success).toBe(true);
    });

    it("rejects installments with zero first payment", () => {
        const result = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 0,
            paymentPlan: {
                mode: "installments",
                installmentScheduleMeta: { dueMode: "equal_splits", count: 2 },
            },
        });
        expect(result.success).toBe(false);
    });

    it("requires dayOfMonth for fixed_day_of_month installments", () => {
        const result = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 100,
            paymentPlan: {
                mode: "installments",
                installmentScheduleMeta: { dueMode: "fixed_day_of_month", count: 3 },
                installments: [{}, {}, {}],
            },
        });
        expect(result.success).toBe(false);
    });

    it("accepts a custom endDate override", () => {
        const result = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 100,
            endDate: "2026-07-31",
            paymentPlan: { mode: "full", method: "visa" },
        });
        expect(result.success).toBe(true);
        expect(result.data.endDate).toBe("2026-07-31");
    });

    it("requires sessionLimit when accessType is sessions", () => {
        const missing = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 100,
            accessType: "sessions",
            paymentPlan: { mode: "full", method: "cash" },
        });
        expect(missing.success).toBe(false);

        const ok = assignPackageSchema.safeParse({
            ...basePayload,
            pricePaid: 100,
            accessType: "sessions",
            sessionLimit: 10,
            paymentPlan: { mode: "full", method: "cash" },
        });
        expect(ok.success).toBe(true);
    });
});

describe("createPackageSchema", () => {
    it("accepts unlimited packages without sessionLimit", () => {
        const result = createPackageSchema.safeParse({
            name: "Gold",
            activityType: "gym",
            duration: "1 month",
            price: 1000,
            accessType: "unlimited",
        });
        expect(result.success).toBe(true);
    });

    it("requires sessionLimit for session packages", () => {
        const missing = createPackageSchema.safeParse({
            name: "10 Pack",
            activityType: "gym",
            duration: "1 month",
            price: 500,
            accessType: "sessions",
        });
        expect(missing.success).toBe(false);

        const ok = createPackageSchema.safeParse({
            name: "10 Pack",
            activityType: "gym",
            duration: "1 month",
            price: 500,
            accessType: "sessions",
            sessionLimit: 10,
        });
        expect(ok.success).toBe(true);
    });

    it("requires session credits when opening sessions or categories", () => {
        const missing = createPackageSchema.safeParse({
            name: "Studio",
            activityType: "gym",
            duration: "1 month",
            price: 900,
            includesOpenGym: false,
            opensCategoryIds: ["507f1f77bcf86cd799439011"],
        });
        expect(missing.success).toBe(false);

        const ok = createPackageSchema.safeParse({
            name: "Studio",
            activityType: "gym",
            duration: "1 month",
            price: 900,
            includesOpenGym: false,
            opensCategoryIds: ["507f1f77bcf86cd799439011"],
            sessionCredits: 8,
        });
        expect(ok.success).toBe(true);
    });

    it("accepts all-access Ultimate packages without session credits or category picks", () => {
        const result = createPackageSchema.safeParse({
            name: "Ultimate",
            activityType: "gym",
            duration: "1 month",
            price: 5000,
            opensAllSessions: true,
            includesOpenGym: false,
            opensSessionIds: [],
            opensCategoryIds: [],
        });
        expect(result.success).toBe(true);
    });

    it("rejects packages with neither open gym nor session access", () => {
        const result = createPackageSchema.safeParse({
            name: "Empty",
            activityType: "gym",
            duration: "1 month",
            price: 100,
            includesOpenGym: false,
            opensSessionIds: [],
            opensCategoryIds: [],
        });
        expect(result.success).toBe(false);
    });
});

describe("updateSubscriptionSchema", () => {
    it("rejects an empty body", () => {
        expect(updateSubscriptionSchema.safeParse({}).success).toBe(false);
    });

    it("accepts partial term updates including zero pricePaid", () => {
        const result = updateSubscriptionSchema.safeParse({
            freezeLimitDays: 12,
            pricePaid: 0,
            endDate: "2026-06-01",
        });
        expect(result.success).toBe(true);
        expect(result.data.freezeLimitDays).toBe(12);
        expect(result.data.pricePaid).toBe(0);
    });
});

describe("addNoteSchema", () => {
    it("strips script tags from note text", () => {
        const result = addNoteSchema.safeParse({
            text: '<script>alert("xss")</script>Hello',
        });
        expect(result.success).toBe(true);
        expect(result.data.text).toBe('alert("xss")Hello');
    });
});

describe("memberId coercion for request schemas", () => {
    const basePackageId = "507f1f77bcf86cd799439011";

    it("createExceptionSchema accepts numeric systemId", () => {
        const result = createExceptionSchema.safeParse({
            memberId: 105,
            basePackageId,
            hasException: false,
            name: "Gym",
            pricePaid: 500,
            locationId: "507f1f77bcf86cd799439011",
            paymentPlan: { mode: "full", method: "cash" },
        });
        expect(result.success).toBe(true);
        expect(result.data.memberId).toBe("105");
        expect(result.data.locationId).toBe("507f1f77bcf86cd799439011");
    });

    it("salesRequestSchema accepts numeric systemId", () => {
        const result = salesRequestSchema.safeParse({ memberId: 100 });
        expect(result.success).toBe(true);
        expect(result.data.memberId).toBe("100");
    });

    it("salesRequestSchema still accepts string systemId", () => {
        const result = salesRequestSchema.safeParse({ memberId: "100" });
        expect(result.success).toBe(true);
        expect(result.data.memberId).toBe("100");
    });
});

describe("updateMemberSchema", () => {
    it("accepts personal details and empty optional fields", () => {
        const result = updateMemberSchema.safeParse({
            name: "Nour Mahmoud",
            phones: "01000000000",
            gender: "",
            birthdate: "",
            source: "Walk in",
        });
        expect(result.success).toBe(true);
        expect(result.data.gender).toBeNull();
        expect(result.data.birthdate).toBeNull();
        expect(result.data.source).toBe("Walk in");
    });

    it("rejects a blank name", () => {
        const result = updateMemberSchema.safeParse({ name: "  ", phones: "01000000000" });
        expect(result.success).toBe(false);
    });

    it("ignores a branch on member updates (members are not tied to a branch)", () => {
        const result = updateMemberSchema.safeParse({ name: "Nour", locationId: "507f1f77bcf86cd799439011" });
        expect(result.success).toBe(true);
        expect(result.data.locationId).toBeUndefined();
        expect(updateMemberSchema.safeParse({ locationId: "507f1f77bcf86cd799439011" }).success).toBe(false);
    });

    it("requires a name when personal fields are sent", () => {
        const result = updateMemberSchema.safeParse({ gender: "male" });
        expect(result.success).toBe(false);
    });
});


describe("tenantSettingsSchema", () => {
    it("accepts top-level branding with palette", () => {
        const payload = {
            branding: {
                displayName: "Acme Gym Pro",
                palette: {
                    primary: "#123456",
                    secondary: "#654321",
                    accent: "#abcdef",
                    background: "#f0f0f0",
                    text: "#111111",
                    icon: "#445566",
                },
            },
            locale: {
                timezone: "Africa/Cairo",
                language: "en",
            },
            enabledActivities: ["gym", "crossfit"],
        };
        const result = tenantSettingsSchema.safeParse(payload);
        expect(result.success).toBe(true);
        expect(result.data.branding.palette.primary).toBe("#123456");
    });

    it("accepts nested settings.branding with palette", () => {
        const payload = {
            settings: {
                branding: {
                    displayName: "Nested Gym",
                    palette: {
                        primary: "#001122",
                        secondary: "#334455",
                    },
                },
            },
        };
        const result = tenantSettingsSchema.safeParse(payload);
        expect(result.success).toBe(true);
        expect(result.data.settings.branding.palette.primary).toBe("#001122");
    });
});

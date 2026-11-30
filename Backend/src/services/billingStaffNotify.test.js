import { createRequire } from "module";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const User = require("../models/User");
const Notification = require("../models/Notification");
const {
    notifyBillingStaff,
    notificationTypeForMailKind,
    titleForMailKind,
} = require("./billingStaffNotify");

describe("billingStaffNotify", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("maps mail kinds to notification types and titles", () => {
        expect(notificationTypeForMailKind("payment_reminder")).toBe("subscription_reminder");
        expect(notificationTypeForMailKind("payment_overdue")).toBe("subscription_overdue");
        expect(notificationTypeForMailKind("account_suspended")).toBe("subscription_overdue");
        expect(titleForMailKind("payment_reminder", 7)).toBe("Renewal in 7 days");
        expect(titleForMailKind("account_suspended")).toBe("Subscription suspended");
    });

    it("creates in-app notifications for each billing staff member with dedupe", async () => {
        const tenantId = new mongoose.Types.ObjectId();
        const ownerId = new mongoose.Types.ObjectId();
        const gmId = new mongoose.Types.ObjectId();

        const tenantStaff = [
            {
                _id: ownerId,
                role: "Owner",
                memberships: [{ tenantId, role: "Owner", status: "active" }],
            },
            {
                _id: gmId,
                role: "General Manager",
                memberships: [{ tenantId, role: "General Manager", status: "active" }],
            },
            {
                _id: new mongoose.Types.ObjectId(),
                role: "Sales",
                memberships: [{ tenantId, role: "Sales", status: "active" }],
            },
        ];
        // Tenant-scoped find({}) returns staff; platform cross-membership query returns [].
        vi.spyOn(User, "find").mockImplementation((filter = {}) => {
            const isCrossMembership = Boolean(filter?.memberships);
            const rows = isCrossMembership ? [] : tenantStaff;
            return {
                select: () => ({
                    lean: () => Promise.resolve(rows),
                }),
            };
        });

        const created = [];
        vi.spyOn(Notification, "create").mockImplementation(async (doc) => {
            if (created.some((row) => row.recipient === String(doc.recipient) && row.dedupeKey === doc.dedupeKey)) {
                const err = new Error("dup");
                err.code = 11000;
                throw err;
            }
            created.push({ recipient: String(doc.recipient), dedupeKey: doc.dedupeKey, type: doc.type });
            return doc;
        });

        const first = await notifyBillingStaff({
            tenantId,
            ownerUserId: ownerId,
            type: "subscription_reminder",
            title: "Renewal in 14 days",
            message: "Please renew soon.",
            dedupeKey: "billing:payment_reminder:2026-04-01:14",
        });
        expect(first.created).toBe(2);
        expect(created).toHaveLength(2);
        expect(created.every((row) => row.type === "subscription_reminder")).toBe(true);

        const second = await notifyBillingStaff({
            tenantId,
            ownerUserId: ownerId,
            type: "subscription_reminder",
            title: "Renewal in 14 days",
            message: "Please renew soon.",
            dedupeKey: "billing:payment_reminder:2026-04-01:14",
        });
        expect(second.created).toBe(0);
        expect(second.skipped).toBe(2);
    });
});

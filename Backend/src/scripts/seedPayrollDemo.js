/**
 * Payroll walkthrough on the showcase gym, for last month:
 *   - Payroll Rep: target 200,000, sold 190,000 (95%), plus a 500 bonus.
 *     Net 12,300; 16,100 after paying the commission as 100%.
 *   - Payroll Coach: 5 of 12 sessions of a 6,000 package, gym cut 40%, less a 200 deduction.
 *     Net 7,300.
 *
 * Local database only. Run seedShowcaseTenant.js --include-legacy first, then:
 *   MONGO_URI=mongodb://127.0.0.1:27017/forma_payroll_dev node src/scripts/seedPayrollDemo.js
 * Sign in as showcase.owner, payroll.rep, or payroll.coach with the showcase password.
 */
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const mongoose = require("mongoose");
const connectDB = require("../config/db");
const { runAsPlatform, runWithTenant } = require("../context/tenantContext");
const { hashPassword } = require("../utils/passwordUtils");
const { normalizePhone } = require("../utils/identityUniqueness");
const { SLUG, PASSWORD } = require("./seedShowcaseTenant");

function lastMonth(now = new Date()) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    return { period: date.toISOString().slice(0, 7), day: (n) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), n, 10)) };
}

async function seedPayrollDemo() {
    if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(process.env.MONGO_URI || "")) {
        throw new Error("This demo writes fake pay data. Point MONGO_URI at a local MongoDB.");
    }
    await connectDB();
    const Tenant = require("../models/Tenant");
    const tenant = await runAsPlatform(() => Tenant.findOneAndUpdate(
        { slug: SLUG },
        { $addToSet: { "featureOverrides.add": { $each: ["payroll", "staff_attendance"] } } },
        { returnDocument: "after" }
    ));
    if (!tenant) throw new Error("Run seedShowcaseTenant.js first.");
    const { period, day } = lastMonth();

    await runWithTenant({ tenantId: String(tenant._id), tenantSlug: tenant.slug }, async () => {
        const User = require("../models/User");
        const Member = require("../models/Member");
        const Package = require("../models/Package");
        const CommissionPlan = require("../models/CommissionPlan");
        const CompensationProfile = require("../models/CompensationProfile");
        const PayrollAdjustment = require("../models/PayrollAdjustment");
        const PayrollRun = require("../models/PayrollRun");
        const Payslip = require("../models/Payslip");
        const owner = await User.findOne({ username: "showcase.owner" });
        const password = await hashPassword(PASSWORD);
        const monthly = await Package.findOne({ name: "Showcase Monthly" });
        const tenantId = tenant._id;

        const staff = async (username, name, role, monthlyTarget) => {
            const user = await User.findOne({ username }) || new User({ username, tenantId });
            Object.assign(user, { name, role, monthlyTarget, password, email: `${username}@forma-showcase.test`, allowedLocationIds: owner.allowedLocationIds, canAccessAllLocations: true });
            return user.save();
        };
        const rep = await staff("payroll.rep", "Payroll Rep", "Sales", 200000);
        const coach = await staff("payroll.coach", "Payroll Coach", "Coach", 10);
        const userIds = [rep._id, coach._id];

        await Promise.all([
            PayrollRun.deleteMany({ period }),
            Payslip.deleteMany({ period }),
            PayrollAdjustment.deleteMany({ userId: { $in: userIds } }),
            CompensationProfile.deleteMany({ userId: { $in: userIds } }),
            CommissionPlan.deleteMany({ name: "Payroll demo plan" }),
            Member.deleteMany({ phones: { $in: ["01090002001", "01090002002"] } }),
        ]);

        const plan = await CommissionPlan.create({
            name: "Payroll demo plan",
            tenantId,
            tiers: [
                { minAchievementPct: 0, ratePct: 0 }, { minAchievementPct: 70, ratePct: 1 },
                { minAchievementPct: 90, ratePct: 2 }, { minAchievementPct: 100, ratePct: 4 },
            ],
        });
        const effectiveFrom = `${period}-01`;
        await CompensationProfile.create([
            { userId: rep._id, baseSalary: 8000, commissionPlanId: plan._id, effectiveFrom, tenantId },
            { userId: coach._id, baseSalary: 6000, ptGymCutPercent: 40, effectiveFrom, tenantId },
        ]);
        await PayrollAdjustment.create([
            { userId: rep._id, period, kind: "bonus", amount: 500, reason: "Best team spirit", status: "pending", createdBy: owner._id, tenantId },
            { userId: coach._id, period, kind: "deduction", amount: 200, reason: "Lost locker keys", status: "pending", createdBy: owner._id, tenantId },
        ]);

        const member = (n, name, extra) => Member.create({
            name, systemId: 9100 + n, memberId: 9100 + n, barcode: `MBR-910${n}`, phones: `0109000200${n}`, phoneKey: normalizePhone(`0109000200${n}`),
            gender: "male", status: "active", isMember: true, source: "Walk in", assignedSales: rep._id, createdBy: owner._id, tenantId, ...extra,
        });
        await member(1, "Payroll Corporate Client", {
            subscriptions: [{ subscriptionId: 9101, package: monthly._id, startDate: day(5), endDate: day(370), createdAt: day(5), pricePaid: 190000, createdBy: rep._id, salesManager: rep._id, packageSnapshot: { name: "Corporate year", activityType: "gym", duration: "12 months", price: 190000 } }],
        });
        await member(2, "Payroll PT Client", {
            current_couch: coach._id,
            used_PT_sessions: 5,
            pt_subscriptions: [{ sessions: 12, startDate: day(2), endDate: day(62), durationMonths: 2, pricePaid: 6000, createdAt: day(2), createdBy: owner._id }],
            userlog: [4, 7, 11, 14, 18].map((n) => ({ type: "pt-session", text: "PT session", coachId: coach._id, createdBy: coach._id, createdAt: day(n) })),
        });
    });
    console.log(`Payroll demo ready for ${period}. Calculate it in Management > Payroll.`);
    await mongoose.disconnect();
}

if (require.main === module) {
    seedPayrollDemo().catch((error) => { console.error("Payroll demo failed:", error.message); process.exit(1); });
}

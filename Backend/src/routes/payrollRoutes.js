const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { requireFeature } = require("../middleware/featureGating");
const { allowRoles, allowAnyFeature } = require("../middleware/accessMiddleware");
const validate = require("../middleware/validate");
const {
    profileSchema,
    commissionPlanSchema,
    bonusRuleSchema,
    attendancePolicySchema,
    adjustmentSchema,
    payslipOverrideSchema,
    paySchema,
} = require("../validation/payrollSchemas");
const payroll = require("../controllers/payrollController");

// The whole gym: rules, and calculating, approving and paying the month.
const manager = () => allowRoles("payroll", "Owner", "General Manager");
// Team leads too; the controller limits them to their own team.
const managerOrLead = () =>
    allowAnyFeature(["payroll", "payroll_team"], "Owner", "General Manager", "Sales Manager", "Head Coach");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("payroll"));

// Every staff member, own data only
router.get("/me", payroll.getMyPay);

router.get("/staff", managerOrLead(), payroll.listStaff);
router.get("/estimate/:userId", managerOrLead(), payroll.getEstimate);
router.get("/profiles/:userId", managerOrLead(), payroll.getProfile);
router.put("/profiles/:userId", managerOrLead(), validate(profileSchema), payroll.putProfile);

// Leads choose from these in a salary; only managers change them.
router.get("/commission-plans", managerOrLead(), payroll.commissionPlans.list);
router.post("/commission-plans", manager(), validate(commissionPlanSchema), payroll.commissionPlans.create);
router.put("/commission-plans/:id", manager(), validate(commissionPlanSchema), payroll.commissionPlans.update);
router.delete("/commission-plans/:id", manager(), payroll.commissionPlans.remove);

router.get("/bonus-rules", manager(), payroll.bonusRules.list);
router.post("/bonus-rules", manager(), validate(bonusRuleSchema), payroll.bonusRules.create);
router.put("/bonus-rules/:id", manager(), validate(bonusRuleSchema), payroll.bonusRules.update);
router.delete("/bonus-rules/:id", manager(), payroll.bonusRules.remove);

router.get("/attendance-policies", managerOrLead(), payroll.attendancePolicies.list);
router.post("/attendance-policies", manager(), validate(attendancePolicySchema), payroll.attendancePolicies.create);
router.put("/attendance-policies/:id", manager(), validate(attendancePolicySchema), payroll.attendancePolicies.update);
router.delete("/attendance-policies/:id", manager(), payroll.attendancePolicies.remove);

router.get("/adjustments", managerOrLead(), payroll.listAdjustments);
router.post("/adjustments", managerOrLead(), validate(adjustmentSchema), payroll.createAdjustment);
router.delete("/adjustments/:id", managerOrLead(), payroll.voidAdjustment);

router.get("/runs/:period", managerOrLead(), payroll.getRun);
router.post("/runs/:period/generate", manager(), payroll.generateRun);
router.post("/runs/:period/approve", manager(), payroll.approveRun);
router.post("/runs/:period/pay", manager(), validate(paySchema), payroll.payRun);
router.patch("/payslips/:id", managerOrLead(), validate(payslipOverrideSchema), payroll.patchPayslip);

module.exports = router;

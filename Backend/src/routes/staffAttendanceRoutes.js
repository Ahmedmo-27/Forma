const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { requireFeature } = require("../middleware/featureGating");
const { allowRoles, allowAnyFeature } = require("../middleware/accessMiddleware");
const { locationScopeOptional } = require("../middleware/locationScope");
const validate = require("../middleware/validate");
const { shiftSchema, attendanceSchema } = require("../validation/payrollSchemas");
const attendance = require("../controllers/staffAttendanceController");

const manager = () => allowRoles("staff_attendance", "Owner", "General Manager", "Accountant");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("staff_attendance"));
router.use(locationScopeOptional);

// Every staff member, own day only
router.get("/me", attendance.getMyAttendance);
router.post("/clock-in", attendance.clockIn);
router.post("/clock-out", attendance.clockOut);

// Team leads read their own team; the controller limits them.
router.get(
    "/",
    allowAnyFeature(["staff_attendance", "payroll_team"], "Owner", "General Manager", "Accountant", "Sales Manager", "Head Coach"),
    attendance.listAttendance
);
router.patch("/", manager(), validate(attendanceSchema), attendance.correctAttendance);
router.put("/shifts", manager(), validate(shiftSchema), attendance.putShift);
router.delete("/shifts/:userId", manager(), attendance.deleteShift);

module.exports = router;

const express = require("express");
const router = express.Router();
const loginLimiter = require("../middleware/loginLimiter");
const { csrfOrigin } = require("../middleware/csrfOrigin");
const { protectMember } = require("../middleware/memberAuth");
const {
    login,
    logout,
    changePassword,
    getMe,
    getAttendance,
} = require("../controllers/memberPortalController");

// Member-facing API. Staff routes live under /api/members/:memberId/portal-access.
router.use(csrfOrigin);

router.post("/login", loginLimiter, login);
router.post("/logout", logout);

router.get("/me", protectMember, getMe);
router.get("/attendance", protectMember, getAttendance);
router.post("/password", loginLimiter, protectMember, changePassword);

module.exports = router;

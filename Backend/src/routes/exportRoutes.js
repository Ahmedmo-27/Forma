const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const authorize = require("../middleware/roleMiddleware");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const { locationScopeOptional } = require("../middleware/locationScope");
const { listExportResources, exportResource } = require("../controllers/exportController");

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(authorize("Owner", "General Manager"));
router.use(locationScopeOptional);

router.get("/", listExportResources);
router.get("/:resource", exportResource);

module.exports = router;

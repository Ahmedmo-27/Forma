const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { allowRoles } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const { enforceSubscriptionStatus, enforceMemberLimit } = require("../middleware/tenantStatus");
const { uploadSpreadsheet, uploadMigrationTables } = require("../config/multer");
const { locationScopeOptional } = require("../middleware/locationScope");
const {
    analyzeMigration,
    analyzeMultiMigration,
    downloadMigrationTemplate,
    getMigrationDraft,
    patchMigrationDraft,
    confirmMigrationDraft,
    getMigrationJob,
    listAssigneeOptions,
} = require("../controllers/migrationController");

const canImport = allowRoles(
    "import_members",
    "Owner",
    "General Manager",
    "Sales Manager",
    "Sales"
);

router.use(protect);
router.use(enforceSubscriptionStatus);
router.use(requireFeature("members"));
router.use(locationScopeOptional);

router.get("/assignees", canImport, requireFeature("excel_import"), listAssigneeOptions);
router.get("/templates/:entityType", canImport, requireFeature("excel_import"), downloadMigrationTemplate);
router.post("/analyze", canImport, requireFeature("excel_import"), enforceMemberLimit, uploadSpreadsheet, analyzeMigration);
router.post("/analyze-multi", canImport, requireFeature("excel_import"), enforceMemberLimit, uploadMigrationTables, analyzeMultiMigration);
router.get("/drafts/:draftId", canImport, requireFeature("excel_import"), getMigrationDraft);
router.patch("/drafts/:draftId", canImport, requireFeature("excel_import"), patchMigrationDraft);
router.post("/drafts/:draftId/confirm", canImport, requireFeature("excel_import"), enforceMemberLimit, confirmMigrationDraft);
router.get("/jobs/:jobId", canImport, requireFeature("excel_import"), getMigrationJob);

module.exports = router;

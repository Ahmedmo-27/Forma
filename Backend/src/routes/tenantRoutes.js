const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { allowRoles } = require("../middleware/accessMiddleware");
const { requireFeature } = require("../middleware/featureGating");
const { enforceSubscriptionStatus } = require("../middleware/tenantStatus");
const validate = require("../middleware/validate");
const { tenantSettingsSchema, packageTransferFeeSchema, memberAppSettingsSchema } = require("../validation/schemas");
const { uploadSinglePhoto, uploadGalleryPhoto } = require("../config/multer");
const uploadLimiter = require("../middleware/uploadLimiter");
const { listPhotos, addPhoto, updatePhoto, deletePhoto } = require("../controllers/galleryController");
const { cacheResponse } = require("../middleware/apiCache");
const { autoInvalidate } = require("../utils/cacheInvalidator");
const {
    getMyTenant,
    getOnboarding,
    updateMyTenantSettings,
    updatePackageTransferFee,
    uploadTenantLogo,
    updateRoleAccess,
} = require("../controllers/tenantController");
const { getMemberAppSettings, updateMemberAppSettings, testOnlineConnection } = require("../controllers/memberAppSettingsController");
const tenantBillingRoutes = require("./tenantBillingRoutes");

router.use("/billing", tenantBillingRoutes);

router.use(protect);

// GET /api/tenant/me — accessible to all authenticated staff
// platform:entitlements is busted when TenantType / Plan / Feature catalog changes
// so gyms do not keep a stale effectiveFeatures list after platform enables a module.
router.get("/me", cacheResponse({ ttlSeconds: 60, tags: ["tenant", "platform:entitlements"], browserCache: false }), getMyTenant);

// GET /api/tenant/onboarding — owner setup checklist
router.get(
    "/onboarding",
    allowRoles("settings", "Owner"),
    cacheResponse({ ttlSeconds: 60, tags: ["tenant", "packages", "members", "users"], browserCache: false }),
    getOnboarding
);

// GET /api/tenant/me/member-app — owner's member app switches plus what Forma granted
router.get("/me/member-app", allowRoles("settings", "Owner"), getMemberAppSettings);

// Everything below changes gym data, so lifecycle limits (past due, expired trial) apply.
router.use(enforceSubscriptionStatus);

// PUT /api/tenant/access/:role — owner, or a general manager for roles other than their own
// Head Coach edits the Coach checklist only; updateRoleAccess enforces who may edit which role.
router.put("/access/:role", allowRoles("access_control", "Owner", "General Manager", "Sales Manager", "Head Coach"), requireFeature("access_control"), autoInvalidate(["tenant", "users"]), updateRoleAccess);

// PATCH /api/tenant/me — Owner only
router.patch("/me", allowRoles("settings", "Owner"), validate(tenantSettingsSchema), autoInvalidate(["tenant"]), updateMyTenantSettings);

// PATCH /api/tenant/me/member-app — Owner only; can switch on only what Forma granted
router.patch("/me/member-app", allowRoles("settings", "Owner"), validate(memberAppSettingsSchema), autoInvalidate(["tenant"]), updateMemberAppSettings);
// POST /api/tenant/me/member-app/online/test — check the gym's Paymob or Geidea keys
router.post("/me/member-app/online/test", allowRoles("settings", "Owner"), autoInvalidate(["tenant"]), testOnlineConnection);
// Branch photos for the member app Gallery (which branches show is in member-app settings).
const galleryEditor = [requireFeature("mobile_app"), allowRoles("settings", "Owner")];
router.get("/me/gallery", ...galleryEditor, listPhotos);
router.post("/me/gallery", ...galleryEditor, uploadLimiter, uploadGalleryPhoto, addPhoto);
router.patch("/me/gallery/:id", ...galleryEditor, updatePhoto);
router.delete("/me/gallery/:id", ...galleryEditor, deletePhoto);

// PATCH /api/tenant/package-transfer-fee — Owner, Accountant, General Manager
router.patch(
    "/package-transfer-fee",
    allowRoles("package_transfers", "Owner", "Accountant", "General Manager"),
    requireFeature("accounting"),
    validate(packageTransferFeeSchema),
    autoInvalidate(["tenant"]),
    updatePackageTransferFee
);

// POST /api/tenant/me/logo — Owner only
router.post("/me/logo", allowRoles("settings", "Owner"), uploadSinglePhoto("logoFile"), autoInvalidate(["tenant"]), uploadTenantLogo);

module.exports = router;

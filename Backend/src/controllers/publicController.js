const crypto = require("crypto");
const Plan = require("../models/Plan");
const PlanPrice = require("../models/PlanPrice");
const TenantType = require("../models/TenantType");
const { resolveTypePrice } = require("../models/TenantType");
const Tenant = require("../models/Tenant");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const ManualPayment = require("../models/ManualPayment");
const tenantContext = require("../context/tenantContext");
const { normalizeEmail, hashPassword } = require("../utils/passwordUtils");
const { tenantUsername } = require("../utils/username");
const { assertEmailAvailable } = require("../utils/identityUniqueness");
const passwordSetup = require("../services/passwordSetupService");
const mailer = require("../services/mailer");
const billingService = require("../services/billing/billingService");
const paymentAdapter = require("../services/billing/paymentAdapter");
const { BILLING_CURRENCY } = require("../config/currency");
const logger = require("../utils/logger");
const publicSiteService = require("../services/publicSiteService");
const { applyDefaultRoleAccess } = require("../utils/tenantTypeAccess");

function periodToLegacyCycle(periodMonths) {
    const months = Number(periodMonths);
    if (months === 12) return { cycle: "yearly", intervalCount: 1 };
    return { cycle: "monthly", intervalCount: months };
}

function resolveSignupPeriodMonths({ periodMonths, cycle, intervalCount }) {
    const direct = Number(periodMonths);
    if ([3, 6, 12].includes(direct)) return direct;
    if (cycle === "yearly") return 12;
    const count = Number(intervalCount);
    if ([3, 6, 12].includes(count)) return count;
    return null;
}

const RESERVED_SLUGS = new Set([
    "www",
    "api",
    "admin",
    "platform",
    "app",
    "auth",
    "support",
    "billing",
    "mail",
    "portal",
    "static",
    "dashboard",
    "leap",
    "flamefactory",
    "root",
    "sys",
    "system",
    "forma",
    "plans",
    "checkout",
    "get-started",
]);

/**
 * GET /api/public/site-config
 * Published flag for www. Optional Bearer platform JWT → canPreview for super_admin.
 */
async function getSiteConfig(req, res) {
    try {
        const site = await publicSiteService.getPublicSiteSetting();
        const { readPlatformToken } = require("../utils/authCookies");
        const { canPreview, previewAs } = await publicSiteService.resolveCanPreview(
            readPlatformToken(req)
        );
        res.json({
            published: site.published,
            message: site.message,
            canPreview,
            previewAs,
            allowAccess: site.published || canPreview,
        });
    } catch (err) {
        logger.error("public", "getSiteConfig error", { error: err.message });
        res.status(500).json({ message: "Server error", error: err.message });
    }
}

/**
 * GET /api/public/plans
 * Marketing-safe catalog: tenant types × 3/6/12 period prices (Plan fallback during rollout).
 */
async function listPublicPlans(_req, res) {
    try {
        const payload = await tenantContext.runAsPlatform(async () => {
            const types = await TenantType.find({
                isActive: true,
                visibility: { $nin: ["hidden", "archived"] },
            })
                .select("key name description features limits fairUseCaps sortOrder featured prices behavior")
                .sort({ sortOrder: 1, name: 1 })
                .lean();

            if (types.length > 0) {
                const plans = types.map((t) => ({
                    key: t.key,
                    name: t.name,
                    description: t.description || "",
                    features: t.features || [],
                    limits: t.limits || {},
                    fairUseCaps: t.fairUseCaps || {},
                    sortOrder: t.sortOrder ?? 0,
                    featured: Boolean(t.featured),
                    behavior: t.behavior || null,
                }));

                const prices = [];
                for (const t of types) {
                    for (const price of t.prices || []) {
                        if (price.isActive === false) continue;
                        const periodMonths = Number(price.periodMonths);
                        if (![3, 6, 12].includes(periodMonths)) continue;
                        const legacy = periodToLegacyCycle(periodMonths);
                        prices.push({
                            id: `${t._id}-${periodMonths}`,
                            planKey: t.key,
                            planName: t.name,
                            typeKey: t.key,
                            typeName: t.name,
                            periodMonths,
                            cycle: legacy.cycle,
                            intervalCount: legacy.intervalCount,
                            amount: price.amount,
                            currency: BILLING_CURRENCY,
                            validUntil: null,
                        });
                    }
                }

                return {
                    currency: BILLING_CURRENCY,
                    types: plans,
                    plans,
                    prices,
                };
            }

            // Legacy Plan / PlanPrice fallback.
            const [plans, planPrices] = await Promise.all([
                Plan.find({
                    isActive: true,
                    visibility: { $nin: ["hidden", "archived"] },
                })
                    .select("key name description features limits fairUseCaps sortOrder featured")
                    .sort({ sortOrder: 1, priceMonthly: 1 })
                    .lean(),
                PlanPrice.find({ isActive: true })
                    .select("planId cycle intervalCount amount validFrom validUntil maxLifetimeSeats soldLifetimeSeats")
                    .lean(),
            ]);

            const planIds = new Set(plans.map((p) => String(p._id)));
            const now = new Date();

            const activePrices = planPrices
                .filter((p) => planIds.has(String(p.planId)))
                .filter((p) => p.cycle !== "lifetime")
                .filter((p) => {
                    if (p.validFrom && new Date(p.validFrom) > now) return false;
                    if (p.validUntil && new Date(p.validUntil) <= now) return false;
                    return true;
                })
                .map((p) => {
                    const plan = plans.find((pl) => String(pl._id) === String(p.planId));
                    const intervalCount = Number(p.intervalCount) >= 1 ? Number(p.intervalCount) : 1;
                    const periodMonths =
                        p.cycle === "yearly" ? 12 : ([3, 6, 12].includes(intervalCount) ? intervalCount : null);

                    return {
                        id: p._id,
                        planKey: plan?.key,
                        planName: plan?.name,
                        typeKey: plan?.key,
                        typeName: plan?.name,
                        periodMonths,
                        cycle: p.cycle,
                        intervalCount,
                        amount: p.amount,
                        currency: BILLING_CURRENCY,
                        validUntil: p.validUntil,
                    };
                });

            return {
                currency: BILLING_CURRENCY,
                types: [],
                plans: plans.map((p) => ({
                    key: p.key,
                    name: p.name,
                    description: p.description || "",
                    features: p.features || [],
                    limits: p.limits || {},
                    fairUseCaps: p.fairUseCaps || {},
                    sortOrder: p.sortOrder ?? 0,
                    featured: Boolean(p.featured),
                })),
                prices: activePrices,
            };
        });

        res.json(payload);
    } catch (err) {
        logger.error("public", "listPublicPlans error", { error: err.message });
        res.status(500).json({ message: "Server error", error: err.message });
    }
}

/**
 * POST /api/public/signup
 * Sales-assisted signup: create trial tenant + owner invite + pending manual payment.
 */
async function publicSignup(req, res) {
    try {
        const site = await publicSiteService.getPublicSiteSetting();
        if (!site.published) {
            return res.status(403).json({
                code: "PUBLIC_SITE_UNPUBLISHED",
                message: site.message || "Public signup is not available while the site is under development.",
            });
        }

        const {
            name,
            slug,
            ownerName,
            ownerEmail,
            typeKey: rawTypeKey,
            planKey: rawPlanKey = "gym",
            periodMonths: rawPeriodMonths,
            cycle = "monthly",
            intervalCount: rawIntervalCount = 1,
            trialDays = 14,
        } = req.body;

        if (!name || !slug || !ownerName || !ownerEmail) {
            return res.status(400).json({ message: "name, slug, ownerName, and ownerEmail are required" });
        }

        const typeKey = String(rawTypeKey || rawPlanKey || "gym")
            .trim()
            .toLowerCase()
            .replace(/^academies$/, "academy")
            .replace(/^basic$|^gold$|^platinum$/, "gym");

        const periodMonths = resolveSignupPeriodMonths({
            periodMonths: rawPeriodMonths,
            cycle,
            intervalCount: rawIntervalCount,
        });
        if (!periodMonths) {
            return res.status(400).json({
                message: "periodMonths must be 3, 6, or 12 (or provide a matching cycle/intervalCount)",
            });
        }

        const legacy = periodToLegacyCycle(periodMonths);
        const cycleResolved = legacy.cycle;
        const intervalCount = legacy.intervalCount;

        const result = await tenantContext.runAsPlatform(async () => {
            const normalizedSlug = String(slug).trim().toLowerCase();
            if (!/^[a-z0-9-]+$/.test(normalizedSlug)) {
                const error = new Error("Slug must contain only lowercase alphanumeric characters and hyphens");
                error.statusCode = 400;
                throw error;
            }

            if (RESERVED_SLUGS.has(normalizedSlug)) {
                const error = new Error(`The slug '${normalizedSlug}' is reserved and cannot be used`);
                error.statusCode = 400;
                throw error;
            }

            const existingTenant = await Tenant.findOne({
                $or: [{ slug: normalizedSlug }, { "slugHistory.slug": normalizedSlug }],
            });
            if (existingTenant) {
                const error = new Error(`Slug '${normalizedSlug}' is already taken`);
                error.statusCode = 400;
                throw error;
            }

            let tenantType = await TenantType.findOne({ key: typeKey, isActive: true });
            let plan = null;
            let planPrice = null;
            let amount = 0;

            if (tenantType) {
                if (tenantType.visibility === "archived" || !tenantType.isActive) {
                    const error = new Error(`Type '${typeKey}' is not available for signup`);
                    error.statusCode = 400;
                    throw error;
                }
                if (tenantType.visibility === "hidden") {
                    const error = new Error(`Type '${typeKey}' is not available for public signup`);
                    error.statusCode = 400;
                    throw error;
                }
                const typePrice = resolveTypePrice(tenantType, periodMonths);
                if (!typePrice) {
                    const error = new Error(`No active price for '${typeKey}' / ${periodMonths} months`);
                    error.statusCode = 404;
                    error.code = "PRICE_NOT_FOUND";
                    throw error;
                }
                amount = Number(typePrice.amount) || 0;
                plan = {
                    _id: tenantType._id,
                    key: tenantType.key,
                    name: tenantType.name,
                };
                planPrice = {
                    amount,
                    cycle: cycleResolved,
                    intervalCount,
                    periodMonths,
                };
            } else {
                // Legacy Plan / PlanPrice path during rollout.
                const resolved = await billingService.resolveActivePlanPrice(
                    typeKey,
                    cycleResolved,
                    intervalCount
                );
                plan = resolved.plan;
                planPrice = resolved.planPrice;
                amount = planPrice.amount;
                if (plan.visibility === "archived" || !plan.isActive) {
                    const error = new Error(`Plan '${typeKey}' is not available for signup`);
                    error.statusCode = 400;
                    throw error;
                }
                if (plan.visibility === "hidden") {
                    const error = new Error(`Plan '${typeKey}' is not available for public signup`);
                    error.statusCode = 400;
                    throw error;
                }
            }

            const normalizedEmail = normalizeEmail(ownerEmail);
            await assertEmailAvailable(normalizedEmail);

            const now = new Date();
            const status = "trial";
            const trialEndsAt = new Date(now.getTime() + Number(trialDays) * 24 * 60 * 60 * 1000);

            const tenant = await Tenant.create({
                name: String(name).trim(),
                slug: normalizedSlug,
                status,
                tenantTypeId: tenantType?._id || undefined,
                planId: tenantType ? undefined : plan._id,
                trialEndsAt,
                currentPeriodEnd: null,
                billing: {
                    cycle: cycleResolved,
                    intervalCount,
                    periodMonths,
                    lifetime: {},
                },
                tags: ["public_signup"],
                settings: {
                    branding: {},
                    locale: {
                        currency: BILLING_CURRENCY,
                        timezone: "Africa/Cairo",
                    },
                },
            });

            if (tenantType) {
                applyDefaultRoleAccess(tenant, tenantType, { force: true });
                await tenant.save();
            }

            const temporaryPassword = crypto.randomBytes(16).toString("hex") + "A1!";
            const passwordHash = await hashPassword(temporaryPassword);

            const ownerUser = await tenantContext.runWithTenant(
                { tenantId: String(tenant._id), tenantSlug: tenant.slug },
                async () => {
                    const username = await tenantUsername(User, tenant, {
                        name: ownerName,
                        email: normalizedEmail,
                    });
                    const { membershipShape } = require("../utils/staffMembership");
                    return User.create({
                        tenantId: tenant._id,
                        name: String(ownerName).trim(),
                        email: normalizedEmail,
                        username,
                        password: passwordHash,
                        role: "Owner",
                        canAccessAllLocations: true,
                        allowedLocationIds: [],
                        memberships: [
                            membershipShape({
                                tenantId: tenant._id,
                                role: "Owner",
                                canAccessAllLocations: true,
                                allowedLocationIds: [],
                            }),
                        ],
                    });
                }
            );

            tenant.ownerUserId = ownerUser._id;
            await tenant.save();

            try {
                const { ensureMainLocation } = require("./locationController");
                await tenantContext.runWithTenant(
                    { tenantId: String(tenant._id), tenantSlug: tenant.slug },
                    () => ensureMainLocation(tenant._id)
                );
            } catch (locErr) {
                logger.warn("public", "Main location bootstrap failed during signup", {
                    tenantId: String(tenant._id),
                    error: locErr.message,
                });
            }

            const issued = await passwordSetup.issueToken({
                userId: ownerUser._id,
                tenantId: tenant._id,
                email: ownerUser.email,
                purpose: "invite",
                hours: passwordSetup.INVITE_HOURS,
            });
            const inviteUrl = passwordSetup.relativeUrl(issued.token, ownerUser.email);

            try {
                await mailer.sendInvite({
                    to: ownerUser.email,
                    name: ownerUser.name,
                    gymName: tenant.name,
                    setupUrl: passwordSetup.absoluteUrl(issued.token, ownerUser.email),
                });
            } catch (mailErr) {
                logger.warn("public", "Owner invite email failed", { error: mailErr.message });
            }

            const adapter = paymentAdapter.getPaymentAdapter("manual_transfer");
            const paymentSession = await adapter.initiatePayment({
                tenant,
                plan,
                planPrice,
                amount,
                actorId: ownerUser._id,
                metadata: {
                    source: "public_signup",
                    typeKey: plan.key,
                    periodMonths,
                    cycle: cycleResolved,
                    intervalCount,
                },
            });

            await ManualPayment.create({
                tenantId: tenant._id,
                paymentRef: paymentSession.paymentRef,
                planKey: plan.key,
                cycle: cycleResolved,
                intervalCount,
                periodMonths,
                amount,
                currency: BILLING_CURRENCY,
                status: "pending",
                submittedBy: ownerUser._id,
                notes: "Created via public signup",
            });

            try {
                await AuditLog.create({
                    tenantId: tenant._id,
                    action: "tenant_status_updated",
                    actor: ownerUser._id.toString(),
                    actorRole: "Owner",
                    targetType: "tenant",
                    targetId: tenant._id.toString(),
                    meta: {
                        action: "tenant_onboarded",
                        source: "public_signup",
                        tenantName: tenant.name,
                        slug: tenant.slug,
                        ownerEmail: ownerUser.email,
                        typeKey: plan.key,
                        planKey: plan.key,
                        periodMonths,
                        cycle: cycleResolved,
                    },
                });
            } catch (auditErr) {
                logger.error("public", "signup audit failed (response still returned)", {
                    tenantId: String(tenant._id),
                    error: auditErr.message,
                });
            }

            return {
                tenant: {
                    name: tenant.name,
                    slug: tenant.slug,
                    status: tenant.status,
                    typeKey: plan.key,
                    planKey: plan.key,
                    periodMonths,
                    cycle: cycleResolved,
                    intervalCount,
                    trialEndsAt,
                },
                owner: {
                    name: ownerUser.name,
                    email: ownerUser.email,
                },
                invite: {
                    inviteUrl,
                    expiresInHours: issued.expiresInHours,
                },
                payment: {
                    paymentRef: paymentSession.paymentRef,
                    paymentMethod: paymentSession.paymentMethod,
                    status: paymentSession.status,
                    amount: paymentSession.amount,
                    currency: paymentSession.currency,
                    periodMonths,
                    cycle: cycleResolved,
                    intervalCount,
                    instructions: paymentSession.instructions,
                },
            };
        });

        res.status(201).json({
            message: "Signup received. Complete the bank transfer using the reference below. Sales will confirm payment.",
            ...result,
        });
    } catch (err) {
        if (err.statusCode) {
            return res.status(err.statusCode).json({
                code: err.code,
                message: err.message,
            });
        }
        if (err.code === "PLAN_NOT_FOUND" || err.code === "PRICE_NOT_FOUND") {
            return res.status(404).json({ code: err.code, message: err.message });
        }
        logger.error("public", "publicSignup error", { error: err.message });
        res.status(500).json({ message: "Server error", error: err.message });
    }
}

module.exports = {
    getSiteConfig,
    listPublicPlans,
    publicSignup,
};

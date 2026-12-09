/**
 * Auto-fulfill package promotions on assign / exception approve.
 * Entitlements bump the primary subscription snapshot; packages become
 * zero-price gift subscriptions (no nested promotions); products become
 * a zero-total retail Sale with stock decrement when tracked.
 */

const Package = require("../models/Package");
const Product = require("../models/Product");
const Vendor = require("../models/Vendor");
const Sale = require("../models/Sale");
const StockMovement = require("../models/StockMovement");
const { nextSequence, nextSubscriptionId } = require("./sequence");
const { calcEndDate } = require("./packageDuration");
const { buildPackageSnapshot } = require("./packageSnapshot");
const { normalizePromotions } = require("./packagePromotions");
const { computeSaleTotals } = require("./retailMath");

function httpError(status, message, code) {
    const err = new Error(message);
    err.statusCode = status;
    if (code) err.code = code;
    return err;
}

async function releaseReserved(reserved) {
    await Promise.all(
        reserved.map((r) =>
            Product.updateOne({ _id: r.productId }, { $inc: { stockQty: r.qty } }).catch(() => {})
        )
    );
}

/**
 * Apply entitlement gifts onto a mutable packageSnapshot.
 * Returns total PT sessions to credit on the member.
 */
function applyEntitlementPromotions(snapshot, promotions) {
    if (!snapshot) return 0;
    let ptExtra = 0;
    for (const line of promotions) {
        const qty = Math.max(1, Math.floor(Number(line.quantity) || 1));
        switch (line.type) {
            case "freeze_days":
                snapshot.freezeLimitDays = (Number(snapshot.freezeLimitDays) || 0) + qty;
                break;
            case "invitations":
                snapshot.invitationLimit = (Number(snapshot.invitationLimit) || 0) + qty;
                break;
            case "session_credits":
                if (!snapshot.opensAllSessions) {
                    snapshot.sessionCredits = (Number(snapshot.sessionCredits) || 0) + qty;
                }
                break;
            case "pt_sessions":
                ptExtra += qty;
                break;
            default:
                break;
        }
    }
    return ptExtra;
}

/**
 * Create zero-price retail sales for product promotions (one sale per product branch).
 */
async function createPromotionProductSale({
    locationId: preferredLocationId,
    member,
    productLines,
    actorId,
    note,
}) {
    if (!productLines.length) return [];

    const qtyByProduct = new Map();
    for (const line of productLines) {
        const id = String(line.refId);
        qtyByProduct.set(id, (qtyByProduct.get(id) || 0) + Math.max(1, Number(line.quantity) || 1));
    }
    const productIds = [...qtyByProduct.keys()];
    const products = await Product.find({ _id: { $in: productIds } });
    if (products.length !== productIds.length) {
        throw httpError(400, "One or more promotional products were not found");
    }
    const inactive = products.find((p) => p.active === false);
    if (inactive) throw httpError(400, `${inactive.name} is no longer on sale`);

    const vendors = await Vendor.find({ _id: { $in: products.map((p) => p.vendorId) } }).lean();
    const vendorById = new Map(vendors.map((v) => [String(v._id), v]));
    const inactiveVendor = products.find((p) => !vendorById.get(String(p.vendorId))?.active);
    if (inactiveVendor) {
        throw httpError(400, `The vendor for ${inactiveVendor.name} is inactive`);
    }

    // Group lines by product branch (products are location-scoped).
    const byLocation = new Map();
    for (const product of products) {
        const loc = String(product.locationId);
        if (!byLocation.has(loc)) byLocation.set(loc, []);
        byLocation.get(loc).push({
            product,
            vendor: vendorById.get(String(product.vendorId)),
            qty: qtyByProduct.get(String(product._id)),
            unitPrice: 0,
            commissionPercent: vendorById.get(String(product.vendorId))?.commissionPercent || 0,
        });
    }

    // Prefer desk location when all products live there; otherwise sell at each product's branch.
    if (preferredLocationId && byLocation.size === 1 && !byLocation.has(String(preferredLocationId))) {
        // Products belong to another branch — still fulfill at their home branch.
    }

    const sales = [];
    for (const [locId, lines] of byLocation.entries()) {
        const totals = computeSaleTotals(lines, 0);
        const reserved = [];
        try {
            for (const line of lines) {
                if (!line.product.trackStock) continue;
                const result = await Product.updateOne(
                    {
                        _id: line.product._id,
                        locationId: locId,
                        trackStock: true,
                        stockQty: { $gte: line.qty },
                    },
                    { $inc: { stockQty: -line.qty } }
                );
                if (result.modifiedCount !== 1) {
                    throw httpError(409, `Not enough stock for ${line.product.name}`, "INSUFFICIENT_STOCK");
                }
                reserved.push({ productId: line.product._id, qty: line.qty });
            }

            const receiptNumber = await nextSequence("retailReceipt", 1);
            const sale = await Sale.create({
                locationId: locId,
                receiptNumber,
                items: lines.map((line, index) => ({
                    productId: line.product._id,
                    name: line.product.name,
                    categoryId: line.product.categoryId,
                    vendorId: line.vendor._id,
                    vendorName: line.vendor.name,
                    unitPrice: 0,
                    qty: line.qty,
                    trackedStock: line.product.trackStock === true,
                    commissionPercent: line.commissionPercent,
                    ...totals.lines[index],
                })),
                subtotal: 0,
                discount: 0,
                total: 0,
                gymShare: 0,
                vendorShare: 0,
                paymentMethod: "cash",
                memberId: member._id,
                memberName: member.name || "",
                note: note || "Package promotion",
                cashier: actorId || null,
            }).catch(async (error) => {
                await releaseReserved(reserved);
                error.__released = true;
                throw error;
            });

            if (reserved.length) {
                const balances = await Product.find({ _id: { $in: reserved.map((r) => r.productId) } })
                    .select("stockQty")
                    .lean();
                const balanceById = new Map(balances.map((p) => [String(p._id), p.stockQty]));
                await StockMovement.insertMany(
                    reserved.map((r) => ({
                        locationId: locId,
                        productId: r.productId,
                        type: "sale",
                        qty: -r.qty,
                        balanceAfter: balanceById.get(String(r.productId)) ?? null,
                        reason: `Package promotion · Receipt #${receiptNumber}`,
                        saleId: sale._id,
                        createdBy: actorId || null,
                    }))
                ).catch(() => {});
            }

            sales.push(sale);
        } catch (error) {
            if (reserved.length && !error.__released) await releaseReserved(reserved).catch(() => {});
            throw error;
        }
    }

    return sales;
}

/**
 * Create gift package subscriptions on the member (no nested promotions).
 */
async function createGiftPackageSubscriptions({
    member,
    packageLines,
    primarySubscriptionId,
    startDate,
    actorId,
    locationId = null,
}) {
    const giftedSubscriptionIds = [];
    if (!packageLines.length) return giftedSubscriptionIds;

    const packageIds = [...new Set(packageLines.map((l) => String(l.refId)))];
    const pkgs = await Package.find({
        _id: { $in: packageIds },
        isActive: true,
        hasException: { $ne: true },
    });
    const pkgById = new Map(pkgs.map((p) => [String(p._id), p]));

    for (const line of packageLines) {
        const pkg = pkgById.get(String(line.refId));
        if (!pkg) {
            throw httpError(400, `Promotional package not found or unavailable (${line.name || line.refId})`);
        }
        const qty = Math.max(1, Math.floor(Number(line.quantity) || 1));
        for (let i = 0; i < qty; i += 1) {
            const giftSubscriptionId = await nextSubscriptionId();
            // Strip promotions — one level only.
            const giftSnapshot = buildPackageSnapshot({
                ...pkg.toObject(),
                promotions: [],
            });
            const endDate = calcEndDate(startDate, pkg.duration);
            member.subscriptions.push({
                subscriptionId: giftSubscriptionId,
                package: pkg._id,
                packageSnapshot: giftSnapshot,
                startDate,
                endDate,
                locationId: locationId || null,
                pricePaid: 0,
                discountPercent: 0,
                sessionsUsed: 0,
                subscriptionStatus: "active",
                reviewStatus: "under_review",
                isRenewal: false,
                isUpgrade: false,
                createdBy: actorId,
                approvedBy: actorId,
                giftedFromSubscriptionId: primarySubscriptionId,
            });
            member.PT_sessions = (member.PT_sessions || 0) + (pkg.free_pt_sessions || 0);
            giftedSubscriptionIds.push(giftSubscriptionId);
        }
    }
    return giftedSubscriptionIds;
}

/**
 * Fulfill promotions against a member + primary subscription entry.
 * Mutates member and primarySubscription in place; caller must save.
 *
 * @returns {{ saleIds: string[], giftedSubscriptionIds: number[], ptExtra: number }}
 */
async function fulfillPackagePromotions({
    member,
    primarySubscription,
    promotions: rawPromotions,
    actorId,
    locationId,
    startDate,
    note,
}) {
    const promotions = normalizePromotions(rawPromotions);
    const result = { saleIds: [], giftedSubscriptionIds: [], ptExtra: 0 };
    if (!promotions.length || !primarySubscription) return result;

    const snap = primarySubscription.packageSnapshot
        || (primarySubscription.packageSnapshot = {});

    // Ensure snapshot carries the fulfilled promotion list
    snap.promotions = promotions;

    result.ptExtra = applyEntitlementPromotions(snap, promotions);
    if (result.ptExtra) {
        member.PT_sessions = (member.PT_sessions || 0) + result.ptExtra;
    }

    const packageLines = promotions.filter((p) => p.type === "package");
    const productLines = promotions.filter((p) => p.type === "product");

    result.giftedSubscriptionIds = await createGiftPackageSubscriptions({
        member,
        packageLines,
        primarySubscriptionId: primarySubscription.subscriptionId,
        startDate: startDate || primarySubscription.startDate || new Date(),
        actorId,
        locationId: locationId || primarySubscription.locationId || null,
    });

    const sales = await createPromotionProductSale({
        locationId,
        member,
        productLines,
        actorId,
        note,
    });
    for (const sale of sales) {
        result.saleIds.push(sale._id);
    }

    primarySubscription.promotionFulfillment = {
        saleIds: result.saleIds,
        giftedSubscriptionIds: result.giftedSubscriptionIds,
    };

    // Keep shared-group snapshot entitlements in sync with the primary subscription.
    if (primarySubscription.sharedGroupId) {
        const SharedPackageGroup = require("../models/SharedPackageGroup");
        await SharedPackageGroup.updateOne(
            { _id: primarySubscription.sharedGroupId },
            {
                $set: {
                    "packageSnapshot.freezeLimitDays": snap.freezeLimitDays,
                    "packageSnapshot.invitationLimit": snap.invitationLimit,
                    "packageSnapshot.sessionCredits": snap.sessionCredits,
                    "packageSnapshot.promotions": promotions,
                },
            }
        ).catch(() => {});
    }

    return result;
}

/**
 * Resolve denormalized names for promotion lines (package/product).
 */
async function enrichPromotionNames(promotions) {
    const list = normalizePromotions(promotions);
    if (!list.length) return list;

    const packageIds = list.filter((p) => p.type === "package" && p.refId).map((p) => p.refId);
    const productIds = list.filter((p) => p.type === "product" && p.refId).map((p) => p.refId);

    const [packages, products] = await Promise.all([
        packageIds.length
            ? Package.find({ _id: { $in: packageIds } }).select("name").lean()
            : [],
        productIds.length
            ? Product.find({ _id: { $in: productIds } }).select("name").lean()
            : [],
    ]);
    const pkgName = new Map(packages.map((p) => [String(p._id), p.name]));
    const prodName = new Map(products.map((p) => [String(p._id), p.name]));

    const entitlementLabels = {
        freeze_days: "Freeze days",
        invitations: "Guest invitations",
        pt_sessions: "PT sessions",
        session_credits: "Session credits",
    };

    return list.map((line) => {
        if (line.name) return line;
        if (line.type === "package") {
            return { ...line, name: pkgName.get(String(line.refId)) || "Package" };
        }
        if (line.type === "product") {
            return { ...line, name: prodName.get(String(line.refId)) || "Product" };
        }
        return {
            ...line,
            name: entitlementLabels[line.type] || line.type,
        };
    });
}

/**
 * Validate package/product refs exist when saving catalog promotions.
 */
async function assertPromotionRefsValid(promotions) {
    const list = normalizePromotions(promotions);
    const packageIds = list.filter((p) => p.type === "package").map((p) => p.refId);
    const productIds = list.filter((p) => p.type === "product").map((p) => p.refId);

    if (packageIds.length) {
        const found = await Package.find({
            _id: { $in: packageIds },
            hasException: { $ne: true },
        }).select("_id").lean();
        if (found.length !== new Set(packageIds.map(String)).size) {
            return "One or more promotional packages were not found";
        }
    }
    if (productIds.length) {
        const found = await Product.find({ _id: { $in: productIds } }).select("_id").lean();
        if (found.length !== new Set(productIds.map(String)).size) {
            return "One or more promotional products were not found";
        }
    }
    return null;
}

module.exports = {
    fulfillPackagePromotions,
    applyEntitlementPromotions,
    enrichPromotionNames,
    assertPromotionRefsValid,
    createPromotionProductSale,
};

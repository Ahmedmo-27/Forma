/**
 * Scheduled job (every 15 minutes): expire unpaid member app orders past their
 * hold time and close bookings for classes that ended without a check-in, so
 * held seats go back on sale. Only gyms with something open are visited.
 */
const Tenant = require("../../models/Tenant");
const SlotBooking = require("../../models/SlotBooking");
const MemberOrder = require("../../models/MemberOrder");
const { runAsPlatform, runWithTenant } = require("../../context/tenantContext");
const logger = require("../../utils/logger");
const { expireEndedBookings } = require("./booking");
const { expireUnpaidOrders } = require("./orders");

async function tenantsWithOpenItems(now) {
    return runAsPlatform(async () => {
        const [bookingTenants, orderTenants] = await Promise.all([
            SlotBooking.distinct("tenantId", { active: true, endAt: { $lt: now } }).exec(),
            MemberOrder.distinct("tenantId", { status: "pending_payment", expiresAt: { $lt: now } }).exec(),
        ]);
        const ids = [...new Set([...bookingTenants, ...orderTenants].map(String))];
        if (!ids.length) return [];
        return Tenant.find({ _id: { $in: ids } }).select("_id slug").lean().exec();
    }, { reason: "member_app_expiry_tenants" });
}

async function runMemberAppExpiry(now = new Date()) {
    const summary = { tenants: 0, ordersExpired: 0, bookingsClosed: 0 };
    const tenants = await tenantsWithOpenItems(now);
    for (const tenant of tenants) {
        summary.tenants += 1;
        try {
            await runWithTenant({ tenantId: String(tenant._id), tenantSlug: tenant.slug || null }, async () => {
                // Orders first: an expired drop-in order closes its booking too.
                summary.ordersExpired += await expireUnpaidOrders(now);
                summary.bookingsClosed += await expireEndedBookings(now);
            });
        } catch (error) {
            logger.error("member_app", "Member app expiry pass failed", {
                tenantId: String(tenant._id),
                error: error.message,
            });
        }
    }
    if (summary.ordersExpired || summary.bookingsClosed) {
        logger.info("member_app", "Member app expiry pass complete", summary);
    }
    return summary;
}

module.exports = { runMemberAppExpiry };

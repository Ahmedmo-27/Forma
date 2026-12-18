/**
 * Member app catalog endpoints (Phase 2): /api/member-portal/catalog/*.
 * Members and guests; gated by the catalog module (requireMemberAppModule).
 */
const logger = require("../utils/logger");
const Member = require("../models/Member");
const { canBuyDropIns, bookingWindowDays, PT_WINDOW_FIELDS } = require("../services/memberApp/booking");
const {
    listCatalogPackages,
    listCatalogCategories,
    pageCatalogPackages,
    listCatalogSchedule,
    listCatalogDropIns,
} = require("../services/memberApp/catalog");

function viewOptions(req) {
    const config = req.memberAppConfig || {};
    return {
        tenant: req.tenant,
        showPrices: config.catalog?.showPrices !== false,
        defaultDays: config.booking?.windowDays || 7,
    };
}

function failed(res, error, what) {
    logger.error("member_app", `Member catalog ${what} failed`, { error: error.message });
    return res.status(500).json({ message: "Could not load the gym's offers. Try again." });
}

/**
 * Without ?page: every buyable package (app builds before pagination).
 * With ?page: one page (?limit, ?category id or "none", ?q name search), plus
 * the category list on page 1 so the app can show category tiles.
 */
const getCatalogPackages = async (req, res) => {
    try {
        const { showPrices } = viewOptions(req);
        const query = req.query || {};
        if (query.page === undefined) {
            const packages = await listCatalogPackages({ showPrices });
            return res.json({ showPrices, packages });
        }
        const result = await pageCatalogPackages({
            showPrices,
            category: query.category,
            q: query.q,
            page: query.page,
            limit: query.limit,
        });
        const categories = result.page === 1 ? await listCatalogCategories({ showPrices }) : undefined;
        return res.json({ showPrices, ...result, ...(categories ? { categories } : {}) });
    } catch (error) {
        return failed(res, error, "packages");
    }
};

const getCatalogSchedule = async (req, res) => {
    try {
        const { tenant, showPrices, defaultDays } = viewOptions(req);
        const config = req.memberAppConfig || {};
        let booking = null;
        if (config.modules?.booking === true) {
            const member = await Member.findById(req.memberAuth.memberId)
                .select(`status isBlocked subscriptions ${PT_WINDOW_FIELDS}`)
                .lean()
                .exec();
            booking = {
                enabled: Boolean(member) && !member.isBlocked,
                dropIns: canBuyDropIns(config),
                windowDays: bookingWindowDays(config, member),
                // Guests have no package: they can only book drop-ins.
                member: req.memberAuth.viewer === "member" ? member : null,
            };
        }
        const schedule = await listCatalogSchedule({
            booking,
            tenant,
            memberId: req.memberAuth.memberId,
            showPrices,
            defaultDays,
            from: req.query.from,
            days: req.query.days,
            locationId: req.query.locationId,
        });
        return res.json({ showPrices, ...schedule });
    } catch (error) {
        return failed(res, error, "schedule");
    }
};

const getCatalogDropIns = async (req, res) => {
    try {
        const { tenant, showPrices } = viewOptions(req);
        const dropIns = await listCatalogDropIns({ tenant, showPrices });
        return res.json({ showPrices, ...dropIns });
    } catch (error) {
        return failed(res, error, "drop-ins");
    }
};

module.exports = { getCatalogPackages, getCatalogSchedule, getCatalogDropIns };

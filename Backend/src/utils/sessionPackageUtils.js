/**
 * Package inclusions for gym types with sessions.
 * Legacy packages (no inclusion fields) behave as open-gym only.
 *
 * A package opens sessions via:
 * - opensAllSessions (Ultimate-style: every session + open gym, unlimited credits), or
 * - opensSessionIds (specific sessions), and/or
 * - opensCategoryIds (every active session in those categories).
 */

const UNLIMITED_SESSION_CREDITS = 10000;

function packageTerms(source) {
    if (!source) return null;
    if (source.packageSnapshot && typeof source.packageSnapshot === "object") {
        return source.packageSnapshot;
    }
    if (source.package && typeof source.package === "object") {
        return source.package;
    }
    return source;
}

function opensAllSessions(source) {
    const terms = packageTerms(source);
    return Boolean(terms?.opensAllSessions);
}

function includesOpenGym(source) {
    const terms = packageTerms(source);
    if (!terms) return true;
    if (opensAllSessions(terms)) return true;
    if (terms.includesOpenGym === false) return false;
    return true;
}

function opensSessionIds(source) {
    const terms = packageTerms(source);
    if (!terms || !Array.isArray(terms.opensSessionIds)) return [];
    return terms.opensSessionIds
        .map((id) => String(id?._id || id))
        .filter(Boolean);
}

function opensCategoryIds(source) {
    const terms = packageTerms(source);
    if (!terms || !Array.isArray(terms.opensCategoryIds)) return [];
    return terms.opensCategoryIds
        .map((id) => String(id?._id || id))
        .filter(Boolean);
}

/**
 * @param {object} source subscription or package terms
 * @param {string} sessionId
 * @param {string|null} categoryId session.categoryId when known
 */
function packageOpensSession(source, sessionId, categoryId = null) {
    if (opensAllSessions(source)) return Boolean(sessionId);
    if (sessionId) {
        const needle = String(sessionId);
        if (opensSessionIds(source).includes(needle)) return true;
    }
    if (categoryId) {
        const cat = String(categoryId?._id || categoryId);
        if (cat && opensCategoryIds(source).includes(cat)) return true;
    }
    return false;
}

function sessionCreditLimit(source) {
    const terms = packageTerms(source);
    if (!terms) return 0;
    if (!hasSessionPool(terms)) return 0;
    if (opensAllSessions(terms)) return UNLIMITED_SESSION_CREDITS;
    const raw = Number(terms.sessionCredits);
    if (!Number.isFinite(raw) || raw < 1) return UNLIMITED_SESSION_CREDITS;
    return Math.floor(raw);
}

function hasSessionPool(source) {
    if (opensAllSessions(source)) return true;
    return opensSessionIds(source).length > 0 || opensCategoryIds(source).length > 0;
}

function sessionCreditsUsed(sub) {
    return Math.max(0, Number(sub?.sessionCreditsUsed) || 0);
}

function sessionCreditsLeft(sub) {
    if (!hasSessionPool(sub)) return 0;
    const limit = sessionCreditLimit(sub);
    if (limit >= UNLIMITED_SESSION_CREDITS) return UNLIMITED_SESSION_CREDITS;
    return Math.max(0, limit - sessionCreditsUsed(sub));
}

function hasSessionCreditQuota(sub) {
    if (!hasSessionPool(sub)) return false;
    const limit = sessionCreditLimit(sub);
    if (limit >= UNLIMITED_SESSION_CREDITS) return true;
    return sessionCreditsLeft(sub) > 0;
}

/** Consume one session credit; complete only when there is no open-gym access left. */
function burnSessionCredit(sub) {
    if (!hasSessionPool(sub)) {
        return { ok: false, message: "Cannot check in — this package does not open any sessions" };
    }
    if (!hasSessionCreditQuota(sub)) {
        return { ok: false, message: "Cannot check in — this package has no session credits left" };
    }
    const limit = sessionCreditLimit(sub);
    if (limit < UNLIMITED_SESSION_CREDITS) {
        sub.sessionCreditsUsed = sessionCreditsUsed(sub) + 1;
        if (sub.sessionCreditsUsed >= limit && !includesOpenGym(sub)) {
            sub.subscriptionStatus = "completed";
            return { ok: true, completed: true };
        }
    }
    return { ok: true, completed: false };
}

function normalizeSessionInclusions(body = {}) {
    const allAccess = body.opensAllSessions === true || body.opensAllSessions === "true";
    if (allAccess) {
        return {
            includesOpenGym: true,
            opensAllSessions: true,
            opensSessionIds: [],
            opensCategoryIds: [],
            sessionCredits: UNLIMITED_SESSION_CREDITS,
        };
    }

    const includesOpenGymFlag = body.includesOpenGym !== false && body.includesOpenGym !== "false";
    const rawSessionIds = Array.isArray(body.opensSessionIds) ? body.opensSessionIds : [];
    const opens = [...new Set(rawSessionIds.map((id) => String(id?._id || id).trim()).filter(Boolean))];
    const rawCategoryIds = Array.isArray(body.opensCategoryIds) ? body.opensCategoryIds : [];
    const categories = [...new Set(rawCategoryIds.map((id) => String(id?._id || id).trim()).filter(Boolean))];
    let sessionCredits = 0;
    if (opens.length || categories.length) {
        const n = Number(body.sessionCredits);
        if (!Number.isFinite(n) || n < 1) {
            return { error: "Session credits must be at least 1 when the package opens sessions or categories" };
        }
        sessionCredits = Math.floor(n);
    }
    if (!includesOpenGymFlag && !opens.length && !categories.length) {
        return { error: "Package must include open gym and/or at least one session or category" };
    }
    return {
        includesOpenGym: includesOpenGymFlag,
        opensAllSessions: false,
        opensSessionIds: opens,
        opensCategoryIds: categories,
        sessionCredits,
    };
}

/**
 * Expand category / all-access openings into concrete session IDs for desk pickers.
 */
async function expandSessionPackageOptions(sessionPackages, SessionModel) {
    if (!Array.isArray(sessionPackages) || !sessionPackages.length || !SessionModel) {
        return sessionPackages || [];
    }

    const needsAll = sessionPackages.some((pkg) => opensAllSessions(pkg));
    const categoryIds = [...new Set(
        sessionPackages.flatMap((pkg) => (opensAllSessions(pkg) ? [] : opensCategoryIds(pkg)))
    )];

    let allSessionIds = [];
    if (needsAll) {
        const all = await SessionModel.find({ isActive: true }).select("_id").lean();
        allSessionIds = all.map((c) => String(c._id));
    }

    let byCat = new Map();
    if (categoryIds.length) {
        const sessions = await SessionModel.find({
            categoryId: { $in: categoryIds },
            isActive: true,
        }).select("_id categoryId").lean();
        byCat = new Map();
        for (const cls of sessions) {
            const key = String(cls.categoryId);
            if (!byCat.has(key)) byCat.set(key, []);
            byCat.get(key).push(String(cls._id));
        }
    }

    return sessionPackages.map((pkg) => {
        if (opensAllSessions(pkg)) {
            return {
                ...pkg,
                opensAllSessions: true,
                opensSessionIds: allSessionIds,
                opensCategoryIds: [],
                unlimitedSessions: true,
            };
        }
        const fromCats = opensCategoryIds(pkg).flatMap((id) => byCat.get(String(id)) || []);
        const opens = [...new Set([...opensSessionIds(pkg), ...fromCats])];
        return {
            ...pkg,
            opensAllSessions: false,
            opensSessionIds: opens,
            opensCategoryIds: opensCategoryIds(pkg),
        };
    });
}

/**
 * The class-access terms of a catalog package, to copy onto a one-off package
 * made from it (changed price, freeze days, ...). Without them the copy, and the
 * subscription built from it, would open no classes.
 */
function classAccessTerms(basePkg) {
    if (!basePkg) return {};
    const ids = (list) => (Array.isArray(list) ? list.map((id) => id?._id || id).filter(Boolean) : []);
    const out = {
        opensAllSessions: Boolean(basePkg.opensAllSessions),
        opensSessionIds: ids(basePkg.opensSessionIds),
        opensCategoryIds: ids(basePkg.opensCategoryIds),
    };
    if (basePkg.includesOpenGym != null) out.includesOpenGym = basePkg.includesOpenGym;
    if (basePkg.sessionCredits != null) out.sessionCredits = basePkg.sessionCredits;
    return out;
}

module.exports = {
    UNLIMITED_SESSION_CREDITS,
    classAccessTerms,
    opensAllSessions,
    includesOpenGym,
    opensSessionIds,
    opensCategoryIds,
    packageOpensSession,
    sessionCreditLimit,
    hasSessionPool,
    sessionCreditsUsed,
    sessionCreditsLeft,
    hasSessionCreditQuota,
    burnSessionCredit,
    normalizeSessionInclusions,
    expandSessionPackageOptions,
};

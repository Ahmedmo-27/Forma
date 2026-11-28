/**
 * Package inclusions for Gym + Classes tenants.
 * Legacy packages (no inclusion fields) behave as open-gym only.
 *
 * A package opens classes via:
 * - opensAllClasses (Ultimate-style: every class + open gym, unlimited credits), or
 * - opensClassIds (specific classes), and/or
 * - opensCategoryIds (every active class in those categories).
 */

const UNLIMITED_CLASS_CREDITS = 10000;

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

function opensAllClasses(source) {
    const terms = packageTerms(source);
    return Boolean(terms?.opensAllClasses);
}

function includesOpenGym(source) {
    const terms = packageTerms(source);
    if (!terms) return true;
    if (opensAllClasses(terms)) return true;
    if (terms.includesOpenGym === false) return false;
    return true;
}

function opensClassIds(source) {
    const terms = packageTerms(source);
    if (!terms || !Array.isArray(terms.opensClassIds)) return [];
    return terms.opensClassIds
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
 * @param {string} classId
 * @param {string|null} categoryId class.categoryId when known
 */
function packageOpensClass(source, classId, categoryId = null) {
    if (opensAllClasses(source)) return Boolean(classId);
    if (classId) {
        const needle = String(classId);
        if (opensClassIds(source).includes(needle)) return true;
    }
    if (categoryId) {
        const cat = String(categoryId?._id || categoryId);
        if (cat && opensCategoryIds(source).includes(cat)) return true;
    }
    return false;
}

function classCreditLimit(source) {
    const terms = packageTerms(source);
    if (!terms) return 0;
    if (!hasClassPool(terms)) return 0;
    if (opensAllClasses(terms)) return UNLIMITED_CLASS_CREDITS;
    const raw = Number(terms.classCredits);
    if (!Number.isFinite(raw) || raw < 1) return UNLIMITED_CLASS_CREDITS;
    return Math.floor(raw);
}

function hasClassPool(source) {
    if (opensAllClasses(source)) return true;
    return opensClassIds(source).length > 0 || opensCategoryIds(source).length > 0;
}

function classCreditsUsed(sub) {
    return Math.max(0, Number(sub?.classCreditsUsed) || 0);
}

function classCreditsLeft(sub) {
    if (!hasClassPool(sub)) return 0;
    const limit = classCreditLimit(sub);
    if (limit >= UNLIMITED_CLASS_CREDITS) return UNLIMITED_CLASS_CREDITS;
    return Math.max(0, limit - classCreditsUsed(sub));
}

function hasClassCreditQuota(sub) {
    if (!hasClassPool(sub)) return false;
    const limit = classCreditLimit(sub);
    if (limit >= UNLIMITED_CLASS_CREDITS) return true;
    return classCreditsLeft(sub) > 0;
}

/** Consume one class credit; complete only when there is no open-gym access left. */
function burnClassCredit(sub) {
    if (!hasClassPool(sub)) {
        return { ok: false, message: "Cannot check in — this package does not open any classes" };
    }
    if (!hasClassCreditQuota(sub)) {
        return { ok: false, message: "Cannot check in — this package has no class sessions left" };
    }
    const limit = classCreditLimit(sub);
    if (limit < UNLIMITED_CLASS_CREDITS) {
        sub.classCreditsUsed = classCreditsUsed(sub) + 1;
        if (sub.classCreditsUsed >= limit && !includesOpenGym(sub)) {
            sub.subscriptionStatus = "completed";
            return { ok: true, completed: true };
        }
    }
    return { ok: true, completed: false };
}

function normalizeClassInclusions(body = {}) {
    const allAccess = body.opensAllClasses === true || body.opensAllClasses === "true";
    if (allAccess) {
        return {
            includesOpenGym: true,
            opensAllClasses: true,
            opensClassIds: [],
            opensCategoryIds: [],
            classCredits: UNLIMITED_CLASS_CREDITS,
        };
    }

    const includesOpenGymFlag = body.includesOpenGym !== false && body.includesOpenGym !== "false";
    const rawClassIds = Array.isArray(body.opensClassIds) ? body.opensClassIds : [];
    const opens = [...new Set(rawClassIds.map((id) => String(id?._id || id).trim()).filter(Boolean))];
    const rawCategoryIds = Array.isArray(body.opensCategoryIds) ? body.opensCategoryIds : [];
    const categories = [...new Set(rawCategoryIds.map((id) => String(id?._id || id).trim()).filter(Boolean))];
    let classCredits = 0;
    if (opens.length || categories.length) {
        const n = Number(body.classCredits);
        if (!Number.isFinite(n) || n < 1) {
            return { error: "Class credits must be at least 1 when the package opens classes or categories" };
        }
        classCredits = Math.floor(n);
    }
    if (!includesOpenGymFlag && !opens.length && !categories.length) {
        return { error: "Package must include open gym and/or at least one class or category" };
    }
    return {
        includesOpenGym: includesOpenGymFlag,
        opensAllClasses: false,
        opensClassIds: opens,
        opensCategoryIds: categories,
        classCredits,
    };
}

/**
 * Expand category / all-access openings into concrete class IDs for desk pickers.
 */
async function expandClassPackageOptions(classPackages, ClassModel) {
    if (!Array.isArray(classPackages) || !classPackages.length || !ClassModel) {
        return classPackages || [];
    }

    const needsAll = classPackages.some((pkg) => opensAllClasses(pkg));
    const categoryIds = [...new Set(
        classPackages.flatMap((pkg) => (opensAllClasses(pkg) ? [] : opensCategoryIds(pkg)))
    )];

    let allClassIds = [];
    if (needsAll) {
        const all = await ClassModel.find({ isActive: true }).select("_id").lean();
        allClassIds = all.map((c) => String(c._id));
    }

    let byCat = new Map();
    if (categoryIds.length) {
        const classes = await ClassModel.find({
            categoryId: { $in: categoryIds },
            isActive: true,
        }).select("_id categoryId").lean();
        byCat = new Map();
        for (const cls of classes) {
            const key = String(cls.categoryId);
            if (!byCat.has(key)) byCat.set(key, []);
            byCat.get(key).push(String(cls._id));
        }
    }

    return classPackages.map((pkg) => {
        if (opensAllClasses(pkg)) {
            return {
                ...pkg,
                opensAllClasses: true,
                opensClassIds: allClassIds,
                opensCategoryIds: [],
                unlimitedClasses: true,
            };
        }
        const fromCats = opensCategoryIds(pkg).flatMap((id) => byCat.get(String(id)) || []);
        const opens = [...new Set([...opensClassIds(pkg), ...fromCats])];
        return {
            ...pkg,
            opensAllClasses: false,
            opensClassIds: opens,
            opensCategoryIds: opensCategoryIds(pkg),
        };
    });
}

module.exports = {
    UNLIMITED_CLASS_CREDITS,
    opensAllClasses,
    includesOpenGym,
    opensClassIds,
    opensCategoryIds,
    packageOpensClass,
    classCreditLimit,
    hasClassPool,
    classCreditsUsed,
    classCreditsLeft,
    hasClassCreditQuota,
    burnClassCredit,
    normalizeClassInclusions,
    expandClassPackageOptions,
};

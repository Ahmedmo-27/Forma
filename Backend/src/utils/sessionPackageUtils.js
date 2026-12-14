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

/**
 * Optional per-session / per-category caps inside the credit pool
 * (e.g. Upper body 2, Mid 3, Lower 5). Empty = one shared pool, as before.
 */
function sessionAllocations(source) {
    const terms = packageTerms(source);
    if (!terms || opensAllSessions(terms) || !Array.isArray(terms.sessionAllocations)) return [];
    return terms.sessionAllocations
        .map((line) => ({
            refType: line?.refType === "category" ? "category" : "session",
            refId: String(line?.refId?._id || line?.refId || ""),
            credits: Math.floor(Number(line?.credits) || 0),
        }))
        .filter((line) => line.refId && line.credits > 0);
}

/** The cap line for this session: its own line wins over its category's line. */
function allocationFor(source, sessionId, categoryId = null) {
    const lines = sessionAllocations(source);
    if (!lines.length) return null;
    const sid = sessionId ? String(sessionId?._id || sessionId) : "";
    const cid = categoryId ? String(categoryId?._id || categoryId) : "";
    return lines.find((l) => l.refType === "session" && l.refId === sid)
        || lines.find((l) => l.refType === "category" && l.refId === cid)
        || null;
}

function allocationUsed(sub, refId) {
    const row = (sub?.sessionAllocationUsed || []).find((r) => String(r.refId) === String(refId));
    return Math.max(0, Number(row?.used) || 0);
}

/** Credits left for one session: min(pool left, its line left). Unlimited pool = UNLIMITED. */
function sessionCreditsLeftFor(sub, sessionId, categoryId = null) {
    const pool = sessionCreditsLeft(sub);
    const line = allocationFor(sub, sessionId, categoryId);
    if (!line) return pool;
    return Math.max(0, Math.min(pool, line.credits - allocationUsed(sub, line.refId)));
}

function bumpAllocationUsed(sub, refId, delta) {
    if (!Array.isArray(sub.sessionAllocationUsed)) sub.sessionAllocationUsed = [];
    const row = sub.sessionAllocationUsed.find((r) => String(r.refId) === String(refId));
    if (row) row.used = Math.max(0, (Number(row.used) || 0) + delta);
    else if (delta > 0) sub.sessionAllocationUsed.push({ refId, used: delta });
}

/**
 * Member-facing split of a package or subscription: [{ name, credits, used, left }].
 * `names` maps session/category id → name. used/left only when `source` is a subscription.
 */
function sessionSplitView(source, names) {
    const isSub = Boolean(source?.packageSnapshot || source?.package);
    return sessionAllocations(source).map((line) => {
        const view = { name: names.get(line.refId) || "", credits: line.credits };
        if (!isSub) return view;
        const used = allocationUsed(source, line.refId);
        return { ...view, used, left: Math.max(0, line.credits - used) };
    });
}

/** id → name for every session/category line in these packages or subscriptions. */
async function allocationNames(sources, SessionModel, CategoryModel) {
    const lines = sources.flatMap((s) => sessionAllocations(s));
    const ids = (type) => [...new Set(lines.filter((l) => l.refType === type).map((l) => l.refId))];
    const [sessions, categories] = await Promise.all([
        ids("session").length ? SessionModel.find({ _id: { $in: ids("session") } }).select("name").lean() : [],
        ids("category").length ? CategoryModel.find({ _id: { $in: ids("category") } }).select("name").lean() : [],
    ]);
    return new Map([...sessions, ...categories].map((doc) => [String(doc._id), doc.name]));
}

/** Check (no change) that this session's cap line still has room. */
function checkAllocation(sub, sessionId, categoryId) {
    const line = allocationFor(sub, sessionId, categoryId);
    if (line && allocationUsed(sub, line.refId) >= line.credits) {
        return { ok: false, message: "Cannot check in — no credits left for this session on this package" };
    }
    return { ok: true, line };
}

/** Count one use against the session's cap line (call after the pool credit was taken). */
function recordAllocationUse(sub, sessionId, categoryId) {
    const line = allocationFor(sub, sessionId, categoryId);
    if (line) bumpAllocationUsed(sub, line.refId, 1);
}

/** Give one use back to the session's cap line (check-in deleted or moved). */
function refundAllocationUse(sub, sessionId, categoryId) {
    const line = allocationFor(sub, sessionId, categoryId);
    if (line) bumpAllocationUsed(sub, line.refId, -1);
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

/** Pool has credits left; with a sessionId, that session's cap line must have room too. */
function hasSessionCreditQuota(sub, sessionId = null, categoryId = null) {
    if (!hasSessionPool(sub)) return false;
    if (sessionId && !checkAllocation(sub, sessionId, categoryId).ok) return false;
    const limit = sessionCreditLimit(sub);
    if (limit >= UNLIMITED_SESSION_CREDITS) return true;
    return sessionCreditsLeft(sub) > 0;
}

/** Consume one session credit; complete only when there is no open-gym access left. */
function burnSessionCredit(sub, sessionId = null, categoryId = null) {
    if (!hasSessionPool(sub)) {
        return { ok: false, message: "Cannot check in — this package does not open any sessions" };
    }
    const cap = checkAllocation(sub, sessionId, categoryId);
    if (!cap.ok) return cap;
    if (!hasSessionCreditQuota(sub)) {
        return { ok: false, message: "Cannot check in — this package has no session credits left" };
    }
    recordAllocationUse(sub, sessionId, categoryId);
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
            sessionAllocations: [],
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
    const alloc = normalizeAllocations(body.sessionAllocations, opens, categories);
    if (alloc.error) return alloc;
    if (alloc.lines.length) {
        if (body.isShared === true || body.isShared === "true") {
            // shortcut: shared packages pool credits on SharedPackageGroup; per-line caps would need group-level counters.
            return { error: "Per-session credits are not available on shared packages" };
        }
        sessionCredits = alloc.lines.reduce((sum, l) => sum + l.credits, 0);
    }
    return {
        includesOpenGym: includesOpenGymFlag,
        opensAllSessions: false,
        opensSessionIds: opens,
        opensCategoryIds: categories,
        sessionCredits,
        sessionAllocations: alloc.lines,
    };
}

/**
 * Per-line caps from the package form. Either none, or one per opened session and
 * category (the package total is then their sum).
 */
function normalizeAllocations(raw, opens, categories) {
    if (!Array.isArray(raw) || !raw.length) return { lines: [] };
    const opened = new Map([
        ...opens.map((id) => [`session:${id}`, true]),
        ...categories.map((id) => [`category:${id}`, true]),
    ]);
    const lines = [];
    const seen = new Set();
    for (const item of raw) {
        const refType = item?.refType === "category" ? "category" : "session";
        const refId = String(item?.refId?._id || item?.refId || "").trim();
        const key = `${refType}:${refId}`;
        if (!opened.has(key)) return { error: "Each session credit line must be for a session or category the package opens" };
        if (seen.has(key)) continue;
        const credits = Number(item?.credits);
        if (!Number.isInteger(credits) || credits < 1) return { error: "Each session or category needs at least 1 credit" };
        seen.add(key);
        lines.push({ refType, refId, credits });
    }
    if (lines.length && lines.length !== opened.size) {
        return { error: "Give a number of credits to every selected session and category, or to none" };
    }
    return { lines };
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
    const specificIds = [...new Set(sessionPackages.flatMap((pkg) => opensSessionIds(pkg)))];

    const or = [];
    if (categoryIds.length) or.push({ categoryId: { $in: categoryIds } });
    if (specificIds.length) or.push({ _id: { $in: specificIds } });
    const sessions = needsAll || or.length
        ? await SessionModel.find(needsAll ? { isActive: true } : { isActive: true, $or: or })
            .select("_id name categoryId").lean()
        : [];
    const byId = new Map(sessions.map((cls) => [String(cls._id), cls]));
    const byCat = new Map();
    for (const cls of sessions) {
        const key = String(cls.categoryId || "");
        if (!byCat.has(key)) byCat.set(key, []);
        byCat.get(key).push(String(cls._id));
    }

    // One desk choice per opened session, with what is left for it on this package.
    const choicesFor = (pkg, ids) => ids.map((id) => {
        const cls = byId.get(id);
        if (!cls) return null;
        if (pkg.unlimitedSessions) return { sessionId: id, name: cls.name, left: null, credits: null };
        const line = allocationFor(pkg, id, cls.categoryId);
        const poolLeft = Number(pkg.sessionCreditsLeft) || 0;
        if (!line) return { sessionId: id, name: cls.name, left: poolLeft, credits: pkg.sessionCredits ?? null };
        const used = allocationUsed(pkg, line.refId);
        return {
            sessionId: id,
            name: cls.name,
            left: Math.max(0, Math.min(poolLeft, line.credits - used)),
            credits: line.credits,
            sharedWithCategory: line.refType === "category",
        };
    }).filter(Boolean);

    return sessionPackages.map((pkg) => {
        if (opensAllSessions(pkg)) {
            const all = sessions.map((cls) => String(cls._id));
            return {
                ...pkg,
                opensAllSessions: true,
                opensSessionIds: all,
                opensCategoryIds: [],
                unlimitedSessions: true,
                sessionChoices: choicesFor({ ...pkg, unlimitedSessions: true }, all),
            };
        }
        const fromCats = opensCategoryIds(pkg).flatMap((id) => byCat.get(String(id)) || []);
        const opens = [...new Set([...opensSessionIds(pkg), ...fromCats])];
        return {
            ...pkg,
            opensAllSessions: false,
            opensSessionIds: opens,
            opensCategoryIds: opensCategoryIds(pkg),
            sessionChoices: choicesFor(pkg, opens),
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
    const lines = sessionAllocations(basePkg);
    if (lines.length) out.sessionAllocations = lines;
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
    sessionAllocations,
    allocationFor,
    allocationUsed,
    sessionCreditsLeftFor,
    sessionSplitView,
    allocationNames,
    recordAllocationUse,
    refundAllocationUse,
    hasSessionCreditQuota,
    burnSessionCredit,
    normalizeSessionInclusions,
    expandSessionPackageOptions,
};

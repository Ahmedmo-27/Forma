const mongoose = require("mongoose");
const TenantMetricSnapshot = require("../models/TenantMetricSnapshot");
const Objective = require("../models/Objective");
const ObjectiveProgress = require("../models/ObjectiveProgress");
const Insight = require("../models/Insight");
const { getEffectiveFeatures } = require("../models/Tenant");
const { writeAudit } = require("../utils/audit");
const { NotFoundError, ValidationError, ConflictError, ForbiddenError } = require("../utils/errors");
const { localDateKey, addLocalDays } = require("../services/bi/time");
const {
    METRICS,
    TEMPLATES,
    windowRates,
    suggestTarget,
    forecastFrom,
    quietHourShare,
    MIN_RATE_SAMPLE,
} = require("../services/bi/metrics");
const { snapshotTenant, ensureBranchSnapshots, snapshotsRebuilding } = require("../services/bi/snapshotJob");
const logger = require("../utils/logger");
const { dateRangeError } = require("../utils/revenueUtils");

function toObjectId(id) {
    if (id == null || id === "") return null;
    if (id instanceof mongoose.Types.ObjectId) return id;
    const s = String(id);
    if (!mongoose.Types.ObjectId.isValid(s)) return null;
    return new mongoose.Types.ObjectId(s);
}

function toObjectIdList(ids) {
    if (!Array.isArray(ids)) return [];
    return ids.map(toObjectId).filter(Boolean);
}

const ROLE_OK = {
    members: ["Owner", "General Manager", "Accountant", "Sales Manager", "Sales", "Receptionist", "Coach", "Head Coach"],
    checkin: ["Owner", "General Manager", "Receptionist", "Sales Manager", "Sales"],
    pt_tracking: ["Owner", "General Manager", "Sales Manager", "Coach", "Head Coach", "Accountant"],
    accounting: ["Owner", "General Manager", "Accountant", "Sales Manager"],
    funnels: ["Owner", "General Manager", "Sales Manager", "Sales", "Accountant"],
    exec_analytics: ["Owner", "General Manager", "Accountant", "Sales Manager", "Head Coach"],
    business_intelligence: ["Owner", "General Manager", "Accountant", "Sales Manager", "Head Coach"],
};

function featuresOf(req) {
    return getEffectiveFeatures(req.tenant, req.plan);
}

function canSee(role, feature, features) {
    return features.includes(feature) && (ROLE_OK[feature] || []).includes(role);
}

function privateCache(res) {
    res.set("Cache-Control", "private, max-age=60");
}

function medianOf(values) {
    if (!values?.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2) return sorted[mid];
    return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function sumNumericFields(target, source) {
    for (const [key, value] of Object.entries(source || {})) {
        if (typeof value === "number") target[key] = (Number(target[key]) || 0) + value;
        else if (target[key] == null) target[key] = value;
    }
    return target;
}

function mergeNamedRows(lists) {
    const map = new Map();
    for (const row of lists || []) {
        if (!row || row.key == null) continue;
        const id = String(row.key);
        const current = map.get(id);
        if (!current) {
            map.set(id, { ...row });
            continue;
        }
        sumNumericFields(current, row);
    }
    return [...map.values()];
}

function mergeMemberLists(left, right, cap = 200) {
    const seen = new Set();
    const rows = [];
    for (const row of [...(left || []), ...(right || [])]) {
        const id = String(row?.id || row?.systemId || "");
        if (id && seen.has(id)) continue;
        if (id) seen.add(id);
        rows.push(row);
        if (rows.length >= cap) break;
    }
    return rows;
}

/** Navbar scope → which snapshot rows to read. Never substitutes the gym-wide rollup for a branch. */
function locationKeyFromScope(locationScope) {
    if (locationScope?.mode === "one" && locationScope.locationId) return String(locationScope.locationId);
    if (locationScope?.mode === "subset" && locationScope.locationIds?.length) {
        return locationScope.locationIds.map(String).sort().join(",");
    }
    return "all";
}

function scopeFromLocationKey(key) {
    if (!key || key === "all") return { mode: "unrestricted", selected: "all" };
    if (String(key).includes(",")) {
        return { mode: "subset", selected: "all", locationIds: String(key).split(",").filter(Boolean) };
    }
    return { mode: "one", selected: String(key), locationId: String(key) };
}

function insightLocationClause(locationScope) {
    if (locationScope?.mode === "one" && locationScope.locationId) {
        const oid = toObjectId(locationScope.locationId);
        return { locationId: oid || { $in: [] } };
    }
    if (locationScope?.mode === "subset" && locationScope.locationIds?.length) {
        return { locationId: { $in: toObjectIdList(locationScope.locationIds) } };
    }
    return { $or: [{ locationId: null }, { locationId: { $exists: false } }] };
}

function insightMatchesScope(row, locationScope) {
    const clause = insightLocationClause(locationScope);
    if (clause.$or) return row?.locationId == null;
    if (clause.locationId?.$in) {
        return clause.locationId.$in.some((id) => String(id) === String(row?.locationId));
    }
    return String(row?.locationId || "") === String(clause.locationId || "");
}

function objectiveMatchesScope(objective, locationScope) {
    const key = locationKeyFromScope(locationScope);
    const stored = objective?.locationKey || "all";
    return key === "all" ? stored === "all" : stored === key;
}

function mergeBranchSnapshotDays(rows, limit) {
    const byDate = new Map();
    for (const row of rows) {
        const key = row.localDate;
        const existing = byDate.get(key);
        if (!existing) {
            byDate.set(key, {
                ...row,
                locationId: null,
                metrics: { ...(row.metrics || {}) },
                hours: Array.isArray(row.hours) ? [...row.hours] : [],
                samples: {
                    firstNoteHours: [...(row.samples?.firstNoteHours || [])],
                    renewalPiasters: [...(row.samples?.renewalPiasters || [])],
                },
                segments: {
                    byActivity: [...(row.segments?.byActivity || [])],
                    byPackage: [...(row.segments?.byPackage || [])],
                    byAssignee: [...(row.segments?.byAssignee || [])],
                    byCoach: [...(row.segments?.byCoach || [])],
                },
                lists: { ...(row.lists || {}) },
                pending: { ...(row.pending || {}) },
                quality: { ...(row.quality || {}) },
            });
            continue;
        }
        sumNumericFields(existing.metrics, row.metrics);
        sumNumericFields(existing.pending, row.pending);
        sumNumericFields(existing.quality, row.quality);
        if (Array.isArray(row.hours)) {
            const len = Math.max(existing.hours.length, row.hours.length);
            existing.hours = Array.from({ length: len }, (_, i) =>
                (Number(existing.hours[i]) || 0) + (Number(row.hours[i]) || 0)
            );
        }
        existing.samples.firstNoteHours = [...existing.samples.firstNoteHours, ...(row.samples?.firstNoteHours || [])].slice(0, 500);
        existing.samples.renewalPiasters = [...existing.samples.renewalPiasters, ...(row.samples?.renewalPiasters || [])].slice(0, 500);
        existing.segments.byActivity = mergeNamedRows([...(existing.segments.byActivity || []), ...(row.segments?.byActivity || [])]);
        existing.segments.byPackage = mergeNamedRows([...(existing.segments.byPackage || []), ...(row.segments?.byPackage || [])]);
        existing.segments.byAssignee = mergeNamedRows([...(existing.segments.byAssignee || []), ...(row.segments?.byAssignee || [])]);
        existing.segments.byCoach = mergeNamedRows([...(existing.segments.byCoach || []), ...(row.segments?.byCoach || [])]);
        const lists = existing.lists || {};
        for (const name of ["expiring", "atRisk", "declining", "dormant", "ptExpiring", "frozenDue"]) {
            lists[name] = mergeMemberLists(lists[name], row.lists?.[name]);
        }
        existing.lists = lists;
    }
    return [...byDate.values()]
        .sort((a, b) => String(a.localDate).localeCompare(String(b.localDate)))
        .slice(-limit)
        .map((day) => {
            day.metrics.medianHoursToNote = medianOf(day.samples?.firstNoteHours);
            day.metrics.medianRenewalPiasters = medianOf(day.samples?.renewalPiasters);
            return day;
        });
}

async function latestDays(filter, limit) {
    const rows = await TenantMetricSnapshot.find(filter).sort({ localDate: -1 }).limit(limit).lean();
    return rows.reverse();
}

function branchScopeNeedsRows(locationScope) {
    return (locationScope?.mode === "one" && locationScope.locationId)
        || (locationScope?.mode === "subset" && locationScope.locationIds?.length);
}

async function backfillBranchSnapshots(locationScope) {
    const { getTenantId } = require("../context/tenantContext");
    const tenantId = getTenantId();
    if (!tenantId) return;
    const Tenant = require("../models/Tenant");
    const tenant = await Tenant.findById(tenantId).select("name settings");
    if (!tenant) return;
    await ensureBranchSnapshots(tenant, locationScope);
}

async function loadDays(limit = 120, locationScope = null) {
    if (branchScopeNeedsRows(locationScope) && !snapshotsRebuilding()) {
        try {
            await backfillBranchSnapshots(locationScope);
        } catch (error) {
            logger.error("bi", "Branch snapshot backfill failed", { error: error.message });
        }
    }
    const grain = { grain: "day" };
    if (locationScope?.mode === "one" && locationScope.locationId) {
        const oid = toObjectId(locationScope.locationId);
        if (!oid) return [];
        return latestDays({ ...grain, locationId: oid }, limit);
    }
    if (locationScope?.mode === "subset" && Array.isArray(locationScope.locationIds) && locationScope.locationIds.length) {
        const oids = toObjectIdList(locationScope.locationIds);
        if (!oids.length) return [];
        const rows = await TenantMetricSnapshot.find({
            ...grain,
            locationId: { $in: oids },
        }).sort({ localDate: 1 }).lean();
        return mergeBranchSnapshotDays(rows, limit);
    }
    return latestDays({
        ...grain,
        $or: [{ locationId: null }, { locationId: { $exists: false } }],
    }, limit);
}

/** Merge per-branch cohort docs: sum sizes, weighted-average retention cells. */
function mergeCohorts(cohortLists) {
    const byKey = new Map();
    for (const list of cohortLists) {
        for (const row of list || []) {
            if (!row?.cohort) continue;
            const cur = byKey.get(row.cohort) || { cohort: row.cohort, size: 0, weighted: [] };
            const size = Number(row.size) || 0;
            cur.size += size;
            (row.cells || []).forEach((cell, i) => {
                if (!cur.weighted[i]) cur.weighted[i] = { num: 0, den: 0 };
                if (cell != null && size > 0) {
                    cur.weighted[i].num += cell * size;
                    cur.weighted[i].den += size;
                }
            });
            byKey.set(row.cohort, cur);
        }
    }
    return [...byKey.values()]
        .sort((a, b) => String(a.cohort).localeCompare(String(b.cohort)))
        .map((row) => ({
            cohort: row.cohort,
            size: row.size,
            cells: row.weighted.map((w) => (w && w.den ? w.num / w.den : null)),
        }));
}

async function loadCohortDoc(locationScope) {
    if (branchScopeNeedsRows(locationScope) && !snapshotsRebuilding()) {
        try {
            await backfillBranchSnapshots(locationScope);
        } catch (error) {
            logger.error("bi", "Branch snapshot backfill failed", { error: error.message });
        }
    }
    if (locationScope?.mode === "one" && locationScope.locationId) {
        const oid = toObjectId(locationScope.locationId);
        if (!oid) return null;
        return TenantMetricSnapshot.findOne({
            grain: "cohort",
            localDate: "cohort",
            locationId: oid,
        }).lean();
    }
    if (locationScope?.mode === "subset" && Array.isArray(locationScope.locationIds) && locationScope.locationIds.length) {
        const oids = toObjectIdList(locationScope.locationIds);
        const rows = await TenantMetricSnapshot.find({
            grain: "cohort",
            localDate: "cohort",
            locationId: { $in: oids },
        }).lean();
        if (!rows.length) return null;
        const asOf = rows.reduce((latest, row) => {
            const t = row.computedAt ? new Date(row.computedAt).getTime() : 0;
            return t > latest ? t : latest;
        }, 0);
        return {
            computedAt: asOf ? new Date(asOf) : null,
            cohorts: mergeCohorts(rows.map((r) => r.cohorts || [])),
        };
    }
    return TenantMetricSnapshot.findOne({
        grain: "cohort",
        localDate: "cohort",
        $or: [{ locationId: null }, { locationId: { $exists: false } }],
    }).lean();
}

function sum(days, key) {
    return days.reduce((total, day) => total + (Number(day.metrics?.[key]) || 0), 0);
}

function delta(current, previous) {
    if (previous == null || current == null) return null;
    return current - previous;
}

function kpi(key, value, previous, extra = {}) {
    const def = METRICS[key] || {};
    return {
        key,
        name: def.name || key,
        meaning: def.meaning || "",
        formula: def.formula || "",
        source: def.source || "",
        grain: def.grain || "day",
        unit: def.unit || extra.unit || "count",
        value,
        previous,
        delta: delta(value, previous),
        ...extra,
    };
}

function sliceWindow(days, from, to) {
    return days.filter((day) => (!from || day.localDate >= from) && (!to || day.localDate <= to));
}

/** Optional from/to, with prevFrom/prevTo to compare against. Null without them. */
function dashboardRange({ from, to, prevFrom, prevTo }) {
    if (!from && !to && !prevFrom && !prevTo) return null;
    const error = dateRangeError(from, to) || ((prevFrom || prevTo) ? dateRangeError(prevFrom, prevTo) : null);
    if (error) throw new ValidationError(error);
    return { from, to, prevFrom: prevFrom || null, prevTo: prevTo || null };
}

async function getDashboard(req, res, next) {
    try {
        const range = dashboardRange(req.query || {});
        privateCache(res);
        const role = req.user.role;
        const features = featuresOf(req);
        const timeZone = req.tenant?.settings?.locale?.timezone || "Africa/Cairo";
        const today = localDateKey(new Date(), timeZone);
        const yesterday = addLocalDays(today, -1);
        const days = await loadDays(180, req.locationScope);
        if (!days.length) {
            return res.json({
                empty: true,
                stale: true,
                timezone: timeZone,
                asOf: null,
                message: "Not enough data yet. The daily snapshot runs after the gym's local midnight. Nothing here is estimated.",
                kpis: [],
                definitions: METRICS,
            });
        }
        const latest = days[days.length - 1];
        const stale = latest.localDate < yesterday;
        const monthStart = `${today.slice(0, 7)}-01`;
        const month = range
            ? sliceWindow(days, range.from, range.to)
            : days.filter((day) => day.localDate >= monthStart && day.localDate <= today);
        const priorStart = addLocalDays(monthStart, -30);
        const prior = range
            ? (range.prevFrom ? sliceWindow(days, range.prevFrom, range.prevTo) : [])
            : days.filter((day) => day.localDate >= priorStart && day.localDate < monthStart);
        const rates = windowRates(month);
        const kpis = [];
        if (canSee(role, "members", features)) {
            kpis.push(kpi("activeMembers", latest.metrics?.statusActive ?? latest.metrics?.coveredMembers ?? 0, null));
            kpis.push(kpi("newJoins", sum(month, "newJoins"), sum(prior, "newJoins")));
        }
        if (["Owner", "General Manager", "Accountant", "Sales Manager"].includes(role) && features.includes("members")) {
            kpis.push(kpi("membershipSalesPiasters", sum(month, "membershipSalesPiasters"), sum(prior, "membershipSalesPiasters")));
        }
        if (canSee(role, "checkin", features) || role === "Receptionist") {
            const todayRow = days.find((day) => day.localDate === today);
            kpis.push(range
                ? kpi("checkIns", sum(month, "checkIns"), sum(prior, "checkIns"))
                : kpi("checkIns", todayRow?.metrics?.checkIns || 0, days.find((day) => day.localDate === yesterday)?.metrics?.checkIns || 0));
            // Stored per day, so someone who came on two days cannot be told apart over a longer range.
            if (range) kpis.push(kpi("distinctVisitors", month.length === 1 && range.from === range.to ? sum(month, "distinctVisitors") : null, null));
        }
        if (canSee(role, "pt_tracking", features)) {
            kpis.push(kpi("ptSessionsSold", sum(month, "ptSessionsSold"), sum(prior, "ptSessionsSold")));
            kpis.push(kpi("ptSessionsUsed", sum(month, "ptSessionsUsed"), sum(prior, "ptSessionsUsed")));
            kpis.push(kpi("ptSalesPiasters", sum(month, "ptSalesPiasters"), sum(prior, "ptSalesPiasters")));
        }
        if (canSee(role, "accounting", features)) {
            kpis.push(kpi("refundsPiasters", sum(month, "refundsPiasters"), sum(prior, "refundsPiasters")));
            kpis.push(kpi("discountGapPiasters", sum(month, "discountGapPiasters"), range ? sum(prior, "discountGapPiasters") : null, { rate: rates.discountShare }));
        }
        if (canSee(role, "funnels", features)) {
            kpis.push(kpi("peopleAdded", sum(month, "peopleAdded"), sum(prior, "peopleAdded")));
            kpis.push(kpi("peopleConverted", sum(month, "peopleConverted"), sum(prior, "peopleConverted"), { rate: rates.conversionRate }));
        }
        if (canSee(role, "exec_analytics", features)) {
            const recent = days.filter((day) => day.localDate > addLocalDays(today, -90));
            const renewal = range ? rates.renewalRate : windowRates(recent).renewalRate;
            kpis.push(kpi("renewalRate", renewal.value, range ? windowRates(prior).renewalRate.value : null, { rate: renewal }));
            kpis.push(kpi("churnEvents", sum(month, "churnEvents"), sum(prior, "churnEvents")));
        }

        const operational = role === "Receptionist";
        const leadership = ["Owner", "General Manager", "Accountant", "Sales Manager"].includes(role);
        res.json({
            // How many daily counts each window really has, so a gap is not read as zero.
            ...(range && { range: { ...range, firstDay: days[0].localDate, days: month.length, prevDays: prior.length } }),
            empty: false,
            stale,
            timezone: timeZone,
            asOf: latest.computedAt,
            localDate: latest.localDate,
            jobStatus: latest.jobStatus,
            quality: latest.quality || {},
            kpis: operational
                ? kpis.filter((row) => row.key === "checkIns" || row.key === "activeMembers")
                : kpis,
            series: operational ? {} : {
                membershipSalesPiasters: days.slice(-30).map((day) => ({ date: day.localDate, value: day.metrics?.membershipSalesPiasters || 0 })),
                checkIns: days.slice(-30).map((day) => ({ date: day.localDate, value: day.metrics?.checkIns || 0 })),
                newJoins: days.slice(-30).map((day) => ({ date: day.localDate, value: day.metrics?.newJoins || 0 })),
            },
            segments: canSee(role, "accounting", features) ? latest.segments : { byActivity: [], byPackage: [] },
            funnel: canSee(role, "funnels", features) ? rates : null,
            lists: operational
                ? { frozenDue: latest.lists?.frozenDue || [], expiring: (latest.lists?.expiring || []).slice(0, 20) }
                : {
                    expiring: latest.lists?.expiring || [],
                    atRisk: canSee(role, "exec_analytics", features) ? (latest.lists?.atRisk || []) : [],
                    declining: canSee(role, "exec_analytics", features) ? (latest.lists?.declining || []) : [],
                    ptExpiring: canSee(role, "pt_tracking", features) ? (latest.lists?.ptExpiring || []) : [],
                    ...(range && leadership && features.includes("members") && { frozenDue: latest.lists?.frozenDue || [] }),
                },
            pending: canSee(role, "accounting", features) || role === "Owner" ? latest.pending : null,
            forecast: canSee(role, "exec_analytics", features) ? forecastFrom(latest, days.filter((day) => day.localDate > addLocalDays(today, -90))) : null,
            definitions: METRICS,
            minSample: MIN_RATE_SAMPLE,
        });
    } catch (error) {
        next(error);
    }
}

async function getCohorts(req, res, next) {
    try {
        privateCache(res);
        const doc = await loadCohortDoc(req.locationScope);
        if (!doc) {
            return res.json({ empty: true, message: "No cohort snapshot yet.", cohorts: [], definition: METRICS.renewalRate });
        }
        res.json({ empty: false, asOf: doc.computedAt, cohorts: doc.cohorts || [], definition: METRICS.renewalRate });
    } catch (error) {
        next(error);
    }
}

async function getHeatmap(req, res, next) {
    try {
        privateCache(res);
        const days = (await loadDays(40, req.locationScope)).slice(-28);
        const heat = quietHourShare(days);
        res.json({
            empty: heat.total === 0,
            days: days.length,
            total: heat.total,
            share: heat.total >= 200 ? heat.share : null,
            insufficient: heat.total < 200,
            grid: heat.grid || [],
            definition: METRICS.checkIns,
            asOf: days.at(-1)?.computedAt || null,
        });
    } catch (error) {
        next(error);
    }
}

async function getForecast(req, res, next) {
    try {
        privateCache(res);
        const timeZone = req.tenant?.settings?.locale?.timezone || "Africa/Cairo";
        const today = localDateKey(new Date(), timeZone);
        const days = await loadDays(120, req.locationScope);
        const latest = days.at(-1);
        res.json({
            forecast: latest ? forecastFrom(latest, days.filter((day) => day.localDate > addLocalDays(today, -90))) : { revenuePiasters: null, insufficient: true },
            definition: "Expiring memberships on the latest list × this gym's 90-day renewal rate × the median renewal amount in piasters. Hidden below 20 ended memberships.",
            asOf: latest?.computedAt || null,
        });
    } catch (error) {
        next(error);
    }
}

async function getFunnel(req, res, next) {
    try {
        privateCache(res);
        const { from, to } = req.query;
        const days = sliceWindow(await loadDays(400, req.locationScope), from, to);
        const rates = windowRates(days);
        const byAssignee = new Map();
        for (const day of days) {
            for (const row of day.segments?.byAssignee || []) {
                const cur = byAssignee.get(row.key) || { key: row.key, added: 0, converted: 0 };
                cur.added += row.added || 0;
                cur.converted += row.converted || 0;
                byAssignee.set(row.key, cur);
            }
        }
        const mine = req.user.role === "Sales" ? String(req.user.id) : null;
        res.json({
            empty: sum(days, "peopleAdded") === 0,
            from: days[0]?.localDate || null,
            to: days.at(-1)?.localDate || null,
            added: sum(days, "peopleAdded"),
            converted: sum(days, "peopleConverted"),
            rate: rates.conversionRate,
            guestCheckIns: sum(days, "guestCheckIns"),
            medianHoursToNote: rates.medianHoursToNote,
            byAssignee: [...byAssignee.values()].filter((row) => !mine || row.key === mine),
            definition: METRICS.peopleConverted,
            note: "Assignee groups are the current owner of the person, for follow-up. Revenue is not credited to a rep.",
        });
    } catch (error) {
        next(error);
    }
}

async function getInsights(req, res, next) {
    try {
        privateCache(res);
        const rows = await Insight.find({
            role: { $in: [req.user.role, "Owner"] },
            status: { $ne: "dismissed" },
            ...insightLocationClause(req.locationScope),
        })
            .sort({ impact: -1 })
            .limit(20)
            .lean();
        const visible = req.user.role === "Owner" || req.user.role === "General Manager"
            ? rows
            : rows.filter((row) => row.role === req.user.role || row.role === "Owner");
        res.json({ insights: visible });
    } catch (error) {
        next(error);
    }
}

async function dismissInsight(req, res, next) {
    try {
        const row = await Insight.findById(req.params.id);
        if (!row || !insightMatchesScope(row, req.locationScope)) throw new NotFoundError("Insight not found");
        row.status = "dismissed";
        row.dismissReason = String(req.body?.reason || "").slice(0, 300);
        await row.save();
        res.json({ insight: row });
    } catch (error) {
        next(error);
    }
}

async function listObjectives(req, res, next) {
    try {
        privateCache(res);
        const key = locationKeyFromScope(req.locationScope);
        const locationClause = key === "all"
            ? { $or: [{ locationKey: "all" }, { locationKey: null }, { locationKey: { $exists: false } }] }
            : { locationKey: key };
        const objectives = await Objective.find({ archived: false, ...locationClause }).sort({ deadline: 1 }).lean();
        const objectiveIds = objectives.map((row) => row._id);
        const progress = objectiveIds.length
            ? await ObjectiveProgress.find({ objectiveId: { $in: objectiveIds } }).sort({ localDate: -1 }).limit(500).lean()
            : [];
        res.json({ objectives, progress });
    } catch (error) {
        next(error);
    }
}

function baselineFrom(template, days) {
    const rates = windowRates(days);
    if (template.metric === "renewalRate") return rates.renewalRate.insufficient ? null : rates.renewalRate.value;
    if (template.metric === "conversionRate") return rates.conversionRate.insufficient ? null : rates.conversionRate.value;
    if (template.metric === "refundRate") return rates.refundRate.insufficient ? null : rates.refundRate.value;
    if (template.metric === "ptUtilization") return rates.ptUtilization.insufficient ? null : rates.ptUtilization.value;
    if (template.metric === "medianHoursToNote") return rates.medianHoursToNote.insufficient ? null : rates.medianHoursToNote.value;
    if (template.metric === "quietHourShare") {
        const heat = quietHourShare(days);
        return heat.total >= 200 ? heat.share : null;
    }
    if (template.metric === "churnRate") {
        const covered = days[0]?.metrics?.coveredMembers || 0;
        const churned = sum(days, "churnEvents");
        if (covered < MIN_RATE_SAMPLE) return null;
        return churned / covered;
    }
    if (template.metric === "membershipSalesPiasters") return sum(days, "membershipSalesPiasters");
    return null;
}

async function suggestObjectives(req, res, next) {
    try {
        const days = await loadDays(120, req.locationScope);
        if (days.length < 14) {
            return res.json({
                suggestions: [],
                message: "Not enough history yet. At least 14 daily snapshots are required before a target is suggested.",
            });
        }
        const latest = days[days.length - 1];
        const suggestions = [];
        for (const template of TEMPLATES) {
            const window = days.filter((day) => day.localDate > addLocalDays(latest.localDate, -template.window));
            const baseline = baselineFrom(template, window);
            if (baseline == null) continue;
            if (template.linked) {
                const target = latest.metrics?.targetsSumPiasters || 0;
                if (!target) continue;
                suggestions.push({
                    ...template,
                    baseline,
                    target,
                    band: "custom",
                    targetSource: "user.monthlyTarget",
                    why: `The target is the sum of the sales quotas already stored on each rep (${target} piasters). Recent membership sales were ${baseline} piasters. Sales are not split by person.`,
                });
                continue;
            }
            const bands = suggestTarget(baseline, template.kind);
            suggestions.push({
                ...template,
                baseline,
                achievable: bands.achievable,
                stretch: bands.stretch,
                why: `${template.name}: the baseline over ${template.window} days is ${baseline}. Achievable follows the published band. You can type a different target.`,
            });
        }
        res.json({ suggestions });
    } catch (error) {
        next(error);
    }
}

async function createObjective(req, res, next) {
    try {
        const template = TEMPLATES.find((row) => row.key === req.body?.templateKey);
        const metricKey = template?.metric || req.body?.metricKey;
        if (!metricKey) throw new ValidationError("Choose a metric.");
        const days = await loadDays(120, req.locationScope);
        if (days.length < 14) throw new ValidationError("At least 14 daily snapshots are required.");
        const latest = days[days.length - 1];
        const windowDays = template?.window || 30;
        const window = days.filter((day) => day.localDate > addLocalDays(latest.localDate, -windowDays));
        const baseline = baselineFrom(template || { metric: metricKey, kind: "count", window: windowDays }, window);
        if (baseline == null) throw new ValidationError("There is not enough of this gym's history to set that target.");
        const deadline = String(req.body?.deadline || "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline)) throw new ValidationError("Deadline must be YYYY-MM-DD.");
        let target = Number(req.body?.target);
        let targetSource = null;
        if (template?.linked) {
            target = latest.metrics?.targetsSumPiasters || 0;
            targetSource = "user.monthlyTarget";
            if (!target) throw new ValidationError("Set rep quotas on the team page first. This goal uses that sum.");
        }
        if (!Number.isFinite(target)) throw new ValidationError("Enter a target.");
        const objective = await Objective.create({
            templateKey: template?.key || null,
            metricKey,
            name: template?.name || String(req.body?.name || metricKey),
            direction: template?.direction || (req.body?.direction === "down" ? "down" : "up"),
            kind: template?.kind || "count",
            baseline,
            baselineWindowDays: windowDays,
            target,
            band: req.body?.band || "custom",
            why: String(req.body?.why || template?.name || ""),
            startDate: latest.localDate,
            deadline,
            ownerRole: req.body?.ownerRole || req.user.role,
            cadence: req.body?.cadence === "monthly" ? "monthly" : "weekly",
            targetSource,
            locationKey: locationKeyFromScope(req.locationScope),
            status: "on_track",
        });
        res.status(201).json({ objective });
    } catch (error) {
        next(error);
    }
}

async function updateObjective(req, res, next) {
    try {
        const objective = await Objective.findById(req.params.id);
        if (!objective || !objectiveMatchesScope(objective, req.locationScope)) throw new NotFoundError("Objective not found");
        if (req.body?.target != null) {
            if (objective.targetSource) {
                throw new ConflictError("This goal follows the rep quotas. Change those on the team page.");
            }
            const target = Number(req.body.target);
            if (!Number.isFinite(target)) throw new ValidationError("Enter a target.");
            objective.target = target;
            objective.band = "custom";
        }
        if (req.body?.deadline) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(req.body.deadline)) throw new ValidationError("Deadline must be YYYY-MM-DD.");
            objective.deadline = req.body.deadline;
        }
        if (req.body?.archived === true) {
            objective.archived = true;
            objective.status = "archived";
        }
        await objective.save();
        res.json({ objective });
    } catch (error) {
        next(error);
    }
}

async function insightToObjective(req, res, next) {
    try {
        const row = await Insight.findById(req.params.id);
        if (!row || !insightMatchesScope(row, req.locationScope)) throw new NotFoundError("Insight not found");
        const templateByHref = {
            expiring: "grow_renewals",
            heatmap: "fill_quiet_hours",
            funnel: "raise_conversion",
            pt: "raise_pt_utilization",
            accounting: "cut_refunds",
            pending: "cut_refunds",
        };
        req.body = { ...(req.body || {}), templateKey: req.body?.templateKey || templateByHref[row.href] || "grow_renewals" };
        const days = await loadDays(120, req.locationScope);
        if (days.length < 14) throw new ValidationError("At least 14 daily snapshots are required.");
        row.status = "actioned";
        await row.save();
        return createObjective(req, res, next);
    } catch (error) {
        next(error);
    }
}

async function exportMetric(req, res, next) {
    try {
        const key = String(req.query.metric || "membershipSalesPiasters");
        const allowed = ["membershipSalesPiasters", "newJoins", "checkIns", "refundsPiasters", "peopleAdded", "peopleConverted", "ptSessionsUsed", "churnEvents"];
        if (!allowed.includes(key)) throw new ForbiddenError("AUTH_FORBIDDEN", "That export is not available.");
        const days = await loadDays(400, req.locationScope);
        const header = "date,value";
        const lines = days.slice(0, 2000).map((day) => `${day.localDate},${Number(day.metrics?.[key]) || 0}`);
        await writeAudit({
            action: "bi_exported",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "other",
            targetId: key,
            meta: { metric: key, rows: lines.length },
            req,
        });
        res.set("Content-Type", "text/csv; charset=utf-8");
        res.set("Content-Disposition", `attachment; filename="forma-${key}.csv"`);
        res.set("Cache-Control", "private, no-store");
        res.send([header, ...lines].join("\n"));
    } catch (error) {
        next(error);
    }
}

async function rebuild(req, res, next) {
    try {
        if (!["Owner", "General Manager"].includes(req.user.role)) {
            throw new ForbiddenError("AUTH_FORBIDDEN", "Only the owner can rebuild snapshots.");
        }
        const result = await snapshotTenant(req.tenant, { now: new Date() });
        res.json({ ok: true, days: result.days.length, timezone: result.timeZone });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    getDashboard,
    getCohorts,
    getHeatmap,
    getForecast,
    getFunnel,
    getInsights,
    dismissInsight,
    listObjectives,
    suggestObjectives,
    createObjective,
    updateObjective,
    insightToObjective,
    exportMetric,
    rebuild,
    canSee,
    loadDays,
    locationKeyFromScope,
    scopeFromLocationKey,
    insightLocationClause,
    mergeBranchSnapshotDays,
};

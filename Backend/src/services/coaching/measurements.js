const BodyMeasurement = require("../../models/BodyMeasurement");
const storageService = require("../storageService");
const auditLog = require("../../utils/audit");
const { canCoachMember, ptPeriods, activePtSubscription, staffMeasurementFilter } = require("../../utils/coachingAccess");
const { getTenantContext } = require("../../context/tenantContext");
const { httpError, assertObjectId, loadMember, coachingOptions } = require("./planLifecycle");

/**
 * InBody / body measurements recorded on the dashboard (coaching phase C4, docs/COACHING_PLANS_PLAN.md §3.5, §6.3).
 *
 * Who may do what on one member's measurements:
 *   - Receptionist: add and view (entry rights only, no plan access). Edits and deletes only their own entries.
 *   - Coach (the member's current_couch), Head Coach: add, view, comment, edit and delete any entry.
 *   - Owner, General Manager: add, view, comment, edit and delete.
 *   - Another coach's client, other roles: nothing.
 * Staff entries never notify the member (coachingNotify.measurementRecorded is for app entries, C6/C7).
 */

const ENTRY_ROLES = new Set(["Receptionist"]);
const MANAGER_ROLES = new Set(["Owner", "General Manager"]);
const COACH_ROLES = new Set(["Coach", "Head Coach"]);

/** Top-level numeric fields that get deltas and charts. */
const TRACKED_FIELDS = [
    "weightKg",
    "skeletalMuscleMassKg",
    "bodyFatMassKg",
    "bodyFatPct",
    "bmi",
    "visceralFatLevel",
    "bmrKcal",
    "totalBodyWaterL",
    "proteinKg",
    "mineralKg",
    "inbodyScore",
];
const VALUE_FIELDS = [...TRACKED_FIELDS, "segmentalLean", "circumferences", "notes"];

function idOf(value) {
    if (value == null) return null;
    return String(value._id || value);
}

/** What `user` may do with this member's measurements. Pure; `member` needs current_couch and pt_subscriptions. */
function measurementAccess(user, member, options = {}) {
    const role = user?.role;
    if (ENTRY_ROLES.has(role)) {
        return { canView: true, canAdd: true, canComment: false, canManageAll: false, reason: null };
    }
    const coach = canCoachMember(user, member, options);
    if (!coach.canView) {
        return { canView: false, canAdd: false, canComment: false, canManageAll: false, reason: coach.reason || "not_coaching_role" };
    }
    const managesAll = COACH_ROLES.has(role) || MANAGER_ROLES.has(role);
    return { canView: true, canAdd: true, canComment: managesAll, canManageAll: managesAll, reason: null };
}

/** Whether `user` may change values / delete this entry. */
function canModifyEntry(user, entry, access) {
    if (!access?.canView) return false;
    if (access.canManageAll) return true;
    return entry?.recordedBy?.kind === "staff" && idOf(entry.recordedBy.userId) === idOf(user?.id || user?._id);
}

const REFUSALS = {
    not_assigned_coach: "This member is not your PT client",
    not_coaching_role: "You can't open this member's progress",
};

function assertAccess(access, what) {
    if (!access[what]) {
        const reason = access.reason || "not_coaching_role";
        throw httpError(403, REFUSALS[reason] || "Not allowed", `COACHING_${String(reason).toUpperCase()}`);
    }
}

async function loadMemberAccess(user, memberId) {
    const member = await loadMember(memberId);
    const options = await coachingOptions(user.tenantId);
    return { member, access: measurementAccess(user, member, options) };
}

function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
}

function endOfDay(date) {
    const d = new Date(date);
    d.setHours(23, 59, 59, 999);
    return d;
}

function round(value, digits = 2) {
    const f = 10 ** digits;
    return Math.round(value * f) / f;
}

function isNum(v) {
    return typeof v === "number" && Number.isFinite(v);
}

/**
 * For entries sorted oldest first: each tracked field's change against the previous entry that had that field.
 * Returns an array of `{ field: delta | null }` aligned with `entries`.
 */
function computeDeltas(entries) {
    const last = {};
    return entries.map((entry) => {
        const delta = {};
        for (const field of TRACKED_FIELDS) {
            const v = entry[field];
            if (isNum(v) && isNum(last[field])) delta[field] = round(v - last[field]);
            else delta[field] = null;
            if (isNum(v)) last[field] = v;
        }
        return delta;
    });
}

/** Each field's first and latest value in `entries` (oldest first) and the change between them. */
function periodChange(entries) {
    const change = {};
    for (const field of TRACKED_FIELDS) {
        const withValue = entries.filter((e) => isNum(e[field]));
        if (withValue.length === 0) {
            change[field] = null;
            continue;
        }
        const first = withValue[0][field];
        const latest = withValue[withValue.length - 1][field];
        change[field] = { first, latest, delta: withValue.length > 1 ? round(latest - first) : null };
    }
    return change;
}

/**
 * Groups measurements into the member's PT periods (refunded ones skipped), oldest period first. An entry belongs
 * to every period whose dates cover it (overlapping renewals). Entries outside every period are counted, not lost:
 * the charts still show them.
 * @param {object[]} entries  oldest first, with `id` and `measuredAt`
 * @param {object[]} ptSubscriptions  PT periods from coachingAccess.ptPeriods (PT purchases and packages with PT)
 */
function groupIntoPeriods(entries, ptSubscriptions = [], now = new Date()) {
    const periods = (ptSubscriptions || [])
        .filter((pt) => pt && !pt.refunded && pt.startDate && pt.endDate)
        .map((pt) => ({ pt, start: startOfDay(pt.startDate), end: endOfDay(pt.endDate) }))
        .filter((p) => !Number.isNaN(p.start.getTime()) && !Number.isNaN(p.end.getTime()))
        .sort((a, b) => a.start - b.start);
    const covered = new Set();
    const out = periods.map(({ pt, start, end }) => {
        const inside = entries.filter((e) => {
            const t = new Date(e.measuredAt);
            return t >= start && t <= end;
        });
        inside.forEach((e) => covered.add(e.id));
        return {
            id: pt._id ? String(pt._id) : null,
            startDate: pt.startDate,
            endDate: pt.endDate,
            sessions: pt.sessions ?? null,
            active: start <= now && now <= end,
            measurementIds: inside.map((e) => e.id),
            count: inside.length,
            change: periodChange(inside),
        };
    });
    return { periods: out, outsideCount: entries.filter((e) => !covered.has(e.id)).length };
}

function plainNested(value) {
    if (!value) return null;
    const v = value.toObject ? value.toObject() : value;
    const out = {};
    let any = false;
    for (const [k, n] of Object.entries(v)) {
        if (k === "_id") continue;
        out[k] = isNum(n) ? n : null;
        if (isNum(n)) any = true;
    }
    return any ? out : null;
}

function serializeMeasurement(entry, { user, access, delta } = {}) {
    const e = entry.toObject ? entry.toObject() : entry;
    const recorder = e.recordedBy?.userId;
    const out = {
        id: String(e._id),
        memberId: String(e.memberId),
        measuredAt: e.measuredAt,
        recordedBy: {
            kind: e.recordedBy?.kind || "staff",
            userId: idOf(recorder),
            name: recorder && typeof recorder === "object" && recorder.name ? recorder.name : null,
        },
        segmentalLean: plainNested(e.segmentalLean),
        circumferences: plainNested(e.circumferences),
        hasPhoto: Boolean(e.photoKey),
        notes: e.notes || "",
        coachComment: e.coachComment || "",
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
    };
    for (const field of TRACKED_FIELDS) out[field] = isNum(e[field]) ? e[field] : null;
    if (delta) out.delta = delta;
    if (access) {
        const modify = canModifyEntry(user, e, access);
        out.canEdit = modify;
        out.canDelete = modify;
        out.canComment = Boolean(access.canComment);
    }
    return out;
}

function audit(user, action, entry, meta = {}) {
    return auditLog.writeAudit({
        action,
        actor: user.id,
        actorRole: user.role,
        targetType: "body_measurement",
        targetId: entry._id,
        meta: { memberId: String(entry.memberId), measuredAt: entry.measuredAt, ...meta },
    });
}

function pickValues(body) {
    const values = {};
    for (const field of VALUE_FIELDS) {
        if (body[field] !== undefined) values[field] = body[field] === null && field === "notes" ? "" : body[field];
    }
    return values;
}

/** POST — a staff entry. */
async function createMeasurement(user, body) {
    const { member, access } = await loadMemberAccess(user, body.memberId);
    assertAccess(access, "canAdd");
    const values = pickValues(body);
    const entry = new BodyMeasurement({
        memberId: member._id,
        measuredAt: body.measuredAt,
        recordedBy: { kind: "staff", userId: user.id },
        weightKg: body.weightKg,
        ...values,
        coachComment: access.canComment && body.coachComment ? body.coachComment : "",
    });
    await entry.save();
    await audit(user, "body_measurement_recorded", entry, { weightKg: entry.weightKg });
    return serializeMeasurement(entry, { user, access });
}

/** GET — every live entry, newest first, with deltas and PT periods. */
async function listForMember(user, memberId) {
    const { member, access } = await loadMemberAccess(user, memberId);
    assertAccess(access, "canView");
    const rows = await BodyMeasurement.find({ memberId: member._id, deletedAt: null, ...staffMeasurementFilter([member]) })
        .sort({ measuredAt: 1, createdAt: 1 })
        .populate("recordedBy.userId", "name")
        .lean();
    const deltas = computeDeltas(rows);
    const ascending = rows.map((row, i) => serializeMeasurement(row, { user, access, delta: deltas[i] }));
    const { periods, outsideCount } = groupIntoPeriods(ascending, ptPeriods(member));
    return {
        member: { id: String(member._id), name: member.name, memberId: member.memberId ?? null },
        access: {
            canAdd: access.canAdd,
            canComment: access.canComment,
            canManageAll: access.canManageAll,
        },
        measurements: ascending.reverse(),
        periods,
        outsideCount,
    };
}

async function loadEntry(user, id) {
    assertObjectId(id, "measurement id");
    const entry = await BodyMeasurement.findById(id);
    if (!entry || entry.deletedAt) throw httpError(404, "Measurement not found");
    const { member, access } = await loadMemberAccess(user, entry.memberId);
    assertAccess(access, "canView");
    if (entry.selfLogged && !activePtSubscription(member)) throw httpError(404, "Measurement not found");
    return { entry, member, access };
}

/** PATCH — values (recorder, coaches, managers) and/or the coach comment (coaches, managers). */
async function updateMeasurement(user, id, body) {
    const { entry, access } = await loadEntry(user, id);
    const values = pickValues(body);
    if (body.measuredAt !== undefined) values.measuredAt = body.measuredAt;
    if (body.weightKg !== undefined) values.weightKg = body.weightKg;
    const valueKeys = Object.keys(values);
    const commenting = body.coachComment !== undefined;
    if (valueKeys.length && !canModifyEntry(user, entry, access)) {
        throw httpError(403, "Only the person who recorded this measurement, the member's coach or a manager can change it", "COACHING_MEASUREMENT_NOT_YOURS");
    }
    if (commenting && !access.canComment) throw httpError(403, "Only coaches and managers can comment on measurements", "COACHING_COMMENT_NOT_ALLOWED");
    Object.assign(entry, values);
    if (commenting) entry.coachComment = body.coachComment || "";
    await entry.save();
    const fields = [...valueKeys, ...(commenting ? ["coachComment"] : [])];
    await audit(user, "body_measurement_updated", entry, { fields });
    return serializeMeasurement(entry, { user, access });
}

/** DELETE — soft delete. The printout photo is kept with the row for the audit trail. */
async function deleteMeasurement(user, id) {
    const { entry, access } = await loadEntry(user, id);
    if (!canModifyEntry(user, entry, access)) {
        throw httpError(403, "Only the person who recorded this measurement, the member's coach or a manager can delete it", "COACHING_MEASUREMENT_NOT_YOURS");
    }
    entry.deletedAt = new Date();
    await entry.save();
    await audit(user, "body_measurement_deleted", entry);
    return { ok: true };
}

function tenantIdOf(user, entry) {
    return String(entry?.tenantId || getTenantContext()?.tenantId || user.tenantId);
}

/** POST /:id/photo — stores (or replaces) the printout photo. */
async function setPhoto(user, id, file) {
    if (!file) throw httpError(400, "Choose a picture to upload");
    const { entry, access } = await loadEntry(user, id);
    if (!canModifyEntry(user, entry, access)) {
        throw httpError(403, "Only the person who recorded this measurement, the member's coach or a manager can change it", "COACHING_MEASUREMENT_NOT_YOURS");
    }
    const tenantId = tenantIdOf(user, entry);
    const previous = entry.photoKey;
    const filename = await storageService.persistUpload(tenantId, file);
    entry.photoKey = filename;
    try {
        await entry.save();
    } catch (error) {
        await storageService.deleteFile(tenantId, filename);
        throw error;
    }
    if (previous) await storageService.deleteFile(tenantId, previous).catch(() => {});
    await audit(user, "body_measurement_updated", entry, { fields: ["photo"] });
    return serializeMeasurement(entry, { user, access });
}

/** DELETE /:id/photo */
async function removePhoto(user, id) {
    const { entry, access } = await loadEntry(user, id);
    if (!canModifyEntry(user, entry, access)) {
        throw httpError(403, "Only the person who recorded this measurement, the member's coach or a manager can change it", "COACHING_MEASUREMENT_NOT_YOURS");
    }
    if (entry.photoKey) {
        const key = entry.photoKey;
        entry.photoKey = null;
        await entry.save();
        await storageService.deleteFile(tenantIdOf(user, entry), key).catch(() => {});
        await audit(user, "body_measurement_updated", entry, { fields: ["photo"], removed: true });
    }
    return serializeMeasurement(entry, { user, access });
}

/** GET /:id/photo — the raw object for an authorised viewer, or null. */
async function readPhoto(user, id) {
    const { entry } = await loadEntry(user, id);
    if (!entry.photoKey) throw httpError(404, "No photo for this measurement");
    const obj = await storageService.readObject(tenantIdOf(user, entry), entry.photoKey);
    if (!obj) throw httpError(404, "No photo for this measurement");
    return obj;
}

module.exports = {
    TRACKED_FIELDS,
    measurementAccess,
    canModifyEntry,
    computeDeltas,
    periodChange,
    groupIntoPeriods,
    serializeMeasurement,
    createMeasurement,
    listForMember,
    updateMeasurement,
    deleteMeasurement,
    setPhoto,
    removePhoto,
    readPhoto,
};

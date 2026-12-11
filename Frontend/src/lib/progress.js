/**
 * Pure helpers for the member Progress tab (coaching phase C4): measurement fields, the entry form, chart
 * geometry and delta formatting. Labels are tr() markers; components translate them with t().
 */
import { tr } from '../i18n/translate';

/**
 * Top-level numeric fields. `better` says which direction is progress (for colouring deltas); null = neutral.
 * Ranges mirror Backend/src/validation/coachingProgressSchemas.js.
 */
export const MEASUREMENT_FIELDS = [
  { key: 'weightKg', label: tr('Weight'), unit: 'kg', min: 20, max: 400, step: 0.1, digits: 1, better: null, required: true },
  { key: 'skeletalMuscleMassKg', label: tr('Skeletal muscle mass'), unit: 'kg', min: 0, max: 200, step: 0.1, digits: 1, better: 'up' },
  { key: 'bodyFatMassKg', label: tr('Body fat mass'), unit: 'kg', min: 0, max: 300, step: 0.1, digits: 1, better: 'down' },
  { key: 'bodyFatPct', label: tr('Body fat %'), unit: '%', min: 0, max: 80, step: 0.1, digits: 1, better: 'down' },
  { key: 'bmi', label: tr('BMI'), unit: '', min: 5, max: 100, step: 0.1, digits: 1, better: null },
  { key: 'visceralFatLevel', label: tr('Visceral fat level'), unit: '', min: 0, max: 60, step: 1, digits: 0, better: 'down' },
  { key: 'bmrKcal', label: tr('BMR'), unit: 'kcal', min: 0, max: 6000, step: 1, digits: 0, better: null },
  { key: 'totalBodyWaterL', label: tr('Total body water'), unit: 'L', min: 0, max: 150, step: 0.1, digits: 1, better: null },
  { key: 'proteinKg', label: tr('Protein'), unit: 'kg', min: 0, max: 100, step: 0.1, digits: 1, better: null },
  { key: 'mineralKg', label: tr('Minerals'), unit: 'kg', min: 0, max: 50, step: 0.01, digits: 2, better: null },
  { key: 'inbodyScore', label: tr('InBody score'), unit: '', min: 0, max: 120, step: 1, digits: 0, better: 'up' },
];

export const SEGMENT_FIELDS = [
  { key: 'leftArm', label: tr('Left arm'), max: 100 },
  { key: 'rightArm', label: tr('Right arm'), max: 100 },
  { key: 'trunk', label: tr('Trunk'), max: 200 },
  { key: 'leftLeg', label: tr('Left leg'), max: 100 },
  { key: 'rightLeg', label: tr('Right leg'), max: 100 },
];

export const CIRCUMFERENCE_FIELDS = [
  { key: 'waist', label: tr('Waist'), max: 400 },
  { key: 'hip', label: tr('Hip'), max: 400 },
  { key: 'chest', label: tr('Chest'), max: 400 },
  { key: 'arm', label: tr('Arm'), max: 200 },
  { key: 'thigh', label: tr('Thigh'), max: 200 },
];

/** The charts the tab draws, in order. */
export const CHART_FIELDS = ['weightKg', 'skeletalMuscleMassKg', 'bodyFatPct', 'bodyFatMassKg', 'visceralFatLevel'];

/** The deltas shown on each entry and period summary. */
export const SUMMARY_FIELDS = ['weightKg', 'skeletalMuscleMassKg', 'bodyFatPct', 'bodyFatMassKg'];

export const fieldMeta = (key) => MEASUREMENT_FIELDS.find((f) => f.key === key) || null;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** `YYYY-MM-DD` in local time, for <input type="date">. */
export function toDateInput(value) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function emptyMeasurementForm() {
  const form = { measuredAt: toDateInput(), notes: '', coachComment: '', segmentalLean: {}, circumferences: {} };
  for (const f of MEASUREMENT_FIELDS) form[f.key] = '';
  return form;
}

export function measurementToForm(m) {
  const form = emptyMeasurementForm();
  if (!m) return form;
  form.measuredAt = toDateInput(m.measuredAt);
  form.notes = m.notes || '';
  form.coachComment = m.coachComment || '';
  for (const f of MEASUREMENT_FIELDS) form[f.key] = isNum(m[f.key]) ? String(m[f.key]) : '';
  for (const f of SEGMENT_FIELDS) form.segmentalLean[f.key] = isNum(m.segmentalLean?.[f.key]) ? String(m.segmentalLean[f.key]) : '';
  for (const f of CIRCUMFERENCE_FIELDS) form.circumferences[f.key] = isNum(m.circumferences?.[f.key]) ? String(m.circumferences[f.key]) : '';
  return form;
}

function parseNumber(text) {
  const s = String(text ?? '').trim().replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** Field errors as tr() keys; empty object when the form is valid. */
export function validateMeasurementForm(form, now = new Date()) {
  const errors = {};
  if (!form.measuredAt) errors.measuredAt = tr('Pick the measurement date');
  else {
    const d = new Date(`${form.measuredAt}T12:00:00`);
    if (Number.isNaN(d.getTime())) errors.measuredAt = tr('Pick the measurement date');
    else if (d.getTime() > now.getTime() + 24 * 60 * 60 * 1000) errors.measuredAt = tr("The date can't be in the future");
  }
  for (const f of MEASUREMENT_FIELDS) {
    const v = parseNumber(form[f.key]);
    if (v === null) {
      if (f.required) errors[f.key] = tr('Weight is required');
      continue;
    }
    if (Number.isNaN(v) || v < f.min || v > f.max) errors[f.key] = tr('Out of range');
  }
  for (const [group, fields] of [['segmentalLean', SEGMENT_FIELDS], ['circumferences', CIRCUMFERENCE_FIELDS]]) {
    for (const f of fields) {
      const v = parseNumber(form[group]?.[f.key]);
      if (v !== null && (Number.isNaN(v) || v < 0 || v > f.max)) errors[`${group}.${f.key}`] = tr('Out of range');
    }
  }
  return errors;
}

function nestedPayload(values, fields) {
  const out = {};
  let any = false;
  for (const f of fields) {
    const v = parseNumber(values?.[f.key]);
    out[f.key] = Number.isNaN(v) ? null : v;
    if (out[f.key] !== null) any = true;
  }
  return any ? out : null;
}

/**
 * The request body. `measuredAt` is sent at local noon so the day never shifts across time zones.
 * `includeComment` only for users who may comment (the API refuses it otherwise).
 */
export function formToPayload(form, { includeComment = false } = {}) {
  const body = { measuredAt: new Date(`${form.measuredAt}T12:00:00`).toISOString(), notes: (form.notes || '').trim() };
  for (const f of MEASUREMENT_FIELDS) {
    const v = parseNumber(form[f.key]);
    body[f.key] = Number.isNaN(v) ? null : v;
  }
  body.segmentalLean = nestedPayload(form.segmentalLean, SEGMENT_FIELDS);
  body.circumferences = nestedPayload(form.circumferences, CIRCUMFERENCE_FIELDS);
  if (includeComment) body.coachComment = (form.coachComment || '').trim();
  return body;
}

/** `+1.2` / `-0.5` / `0`, or '' when there is no delta. */
export function formatDelta(delta, digits = 1) {
  if (!isNum(delta)) return '';
  const rounded = Number(delta.toFixed(digits));
  if (rounded === 0) return '0';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(digits)}`;
}

/** 'good' | 'bad' | 'neutral' for colouring a delta of `field`. */
export function deltaTone(field, delta) {
  const meta = fieldMeta(field);
  if (!meta?.better || !isNum(delta) || delta === 0) return 'neutral';
  return (delta > 0) === (meta.better === 'up') ? 'good' : 'bad';
}

/** Points for one field, oldest first: [{ id, t (ms), v }]. */
export function chartSeries(measurements, field) {
  return (measurements || [])
    .filter((m) => isNum(m?.[field]) && m.measuredAt)
    .map((m) => ({ id: m.id, t: new Date(m.measuredAt).getTime(), v: m[field] }))
    .filter((p) => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t);
}

function dayStart(value) {
  const d = new Date(value);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dayEnd(value) {
  const d = new Date(value);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

/**
 * Chart geometry for one series and the PT periods (shaded bands). The time axis spans the points and every
 * period that overlaps them, so renewals read as one history.
 * @returns {null | { points: [{id,x,y,t,v}], bands: [{x1,x2,active,id}], yMin, yMax, tMin, tMax, path }}
 */
export function chartGeometry(series, periods = [], { width = 600, height = 180, pad = { top: 12, right: 12, bottom: 22, left: 40 } } = {}) {
  if (!series?.length) return null;
  const spans = (periods || [])
    .filter((p) => p?.startDate && p?.endDate)
    .map((p) => ({ id: p.id, start: dayStart(p.startDate), end: dayEnd(p.endDate), active: Boolean(p.active) }));
  let tMin = series[0].t;
  let tMax = series[series.length - 1].t;
  for (const s of spans) {
    // Only periods that touch the measured range widen the axis, so an old renewal far away doesn't squash it.
    if (s.end >= tMin && s.start <= tMax) {
      tMin = Math.min(tMin, s.start);
      tMax = Math.max(tMax, s.end);
    }
  }
  if (tMax === tMin) { tMin -= 86400000; tMax += 86400000; }
  const values = series.map((p) => p.v);
  let yMin = Math.min(...values);
  let yMax = Math.max(...values);
  const spread = yMax - yMin || Math.max(Math.abs(yMax) * 0.05, 1);
  yMin -= spread * 0.15;
  yMax += spread * 0.15;
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const x = (t) => pad.left + ((t - tMin) / (tMax - tMin)) * innerW;
  const y = (v) => pad.top + (1 - (v - yMin) / (yMax - yMin)) * innerH;
  const points = series.map((p) => ({ ...p, x: x(p.t), y: y(p.v) }));
  const bands = spans
    .filter((s) => s.end >= tMin && s.start <= tMax)
    .map((s) => ({ id: s.id, active: s.active, x1: x(Math.max(s.start, tMin)), x2: x(Math.min(s.end, tMax)) }));
  return {
    points,
    bands,
    yMin,
    yMax,
    tMin,
    tMax,
    width,
    height,
    pad,
    path: points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
  };
}

/** Client list flags, most urgent first. */
export const CLIENT_FLAGS = [
  { key: 'pt_expired_visible', label: tr('PT ended, plans still visible'), tone: 'red' },
  { key: 'pt_ending', label: tr('PT ends within 7 days'), tone: 'amber' },
  { key: 'no_plan', label: tr('No plan yet'), tone: 'amber' },
  { key: 'draft_unpublished', label: tr('Draft not published'), tone: 'blue' },
];

/**
 * The member's PT state from `pt_subscriptions` (same rule as the backend's activePtSubscription: refunded
 * periods don't count, a period runs through its whole end date).
 * @returns {{ active: object|null, latest: object|null, hadPt: boolean }}
 */
export function memberPtState(member, now = new Date()) {
  const today = dayStart(now);
  let active = null;
  let latest = null;
  for (const pt of member?.pt_subscriptions || []) {
    if (!pt || pt.refunded || !pt.startDate || !pt.endDate) continue;
    const start = dayStart(pt.startDate);
    const end = dayStart(pt.endDate);
    if (start > today) continue;
    if (!latest || new Date(pt.startDate) > new Date(latest.startDate)) latest = pt;
    if (today <= end && (!active || new Date(pt.endDate) > new Date(active.endDate))) active = pt;
  }
  return { active, latest, hadPt: Boolean(latest) };
}

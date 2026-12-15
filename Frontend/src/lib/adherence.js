/**
 * Helpers for the coach Adherence page (pages/coach/CoachAdherence.jsx). The numbers come from
 * GET /api/coaching/oversight (backend services/coaching/adherence.js); this file only sorts, formats and lays out.
 */

export const PERIODS = [7, 14, 30, 90];
export const FLAG_ORDER = ['no_logs_4d', 'low_adherence_14d', 'weight_against_goal'];

/** Ratio 0..1 → "73%", or "—" when there is nothing to measure. */
export function pctText(ratio) {
  if (ratio == null || !Number.isFinite(Number(ratio))) return '—';
  return `${Math.round(Number(ratio) * 100)}%`;
}

/** Colour for a ratio: green from 80%, amber from 50%, red below. */
export function pctTone(ratio) {
  if (ratio == null) return 'var(--t4)';
  if (ratio >= 0.8) return 'var(--green)';
  if (ratio >= 0.5) return 'var(--amber)';
  return 'var(--red)';
}

/** Colour of a flag pill. */
export function flagTone(flag) {
  if (flag === 'no_logs_4d') return 'var(--red)';
  if (flag === 'low_adherence_14d') return 'var(--amber)';
  return 'var(--sky)';
}

/** "+1.2" / "-0.8" / "0" with one decimal, or null. */
export function signedKg(delta) {
  if (delta == null || !Number.isFinite(Number(delta))) return null;
  const n = Math.round(Number(delta) * 10) / 10;
  if (n === 0) return '0';
  return n > 0 ? `+${n}` : `${n}`;
}

const SORTERS = {
  name: (r) => (r.name || '').toLocaleLowerCase(),
  coach: (r) => (r.coach?.name || '').toLocaleLowerCase(),
  workout: (r) => r.workout?.adherencePct,
  sets: (r) => r.workout?.setsPct,
  nutrition: (r) => r.nutrition?.adherencePct,
  streak: (r) => Math.max(r.streaks?.workout?.current ?? 0, r.streaks?.nutrition?.current ?? 0),
  lastActivity: (r) => r.lastActivity,
  weight: (r) => r.weight?.deltaKg,
  flags: (r) => r.flags?.length ?? 0,
};
export const SORT_KEYS = Object.keys(SORTERS);

/**
 * Sorted copy of the summary rows. Missing values always go last, whatever the direction; ties fall back to name.
 * @param {object[]} rows
 * @param {string} key   one of SORT_KEYS
 * @param {'asc'|'desc'} dir
 */
export function sortRows(rows, key = 'flags', dir = 'desc') {
  const get = SORTERS[key] || SORTERS.flags;
  const sign = dir === 'asc' ? 1 : -1;
  return [...(rows || [])].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    const missA = va == null || va === '';
    const missB = vb == null || vb === '';
    if (missA !== missB) return missA ? 1 : -1;
    if (!missA && va !== vb) return (va < vb ? -1 : 1) * sign;
    return SORTERS.name(a) < SORTERS.name(b) ? -1 : SORTERS.name(a) > SORTERS.name(b) ? 1 : 0;
  });
}

/** Rows whose name or member number contains the search text. */
export function filterRows(rows, search) {
  const q = String(search || '').trim().toLocaleLowerCase();
  if (!q) return rows || [];
  return (rows || []).filter((r) => (r.name || '').toLocaleLowerCase().includes(q) || String(r.memberCode ?? '').includes(q));
}

/** Headline numbers for the cards above the table. */
export function summarize(rows) {
  const list = rows || [];
  const avg = (pick) => {
    const vals = list.map(pick).filter((v) => v != null);
    return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  };
  return {
    clients: list.length,
    flagged: list.filter((r) => (r.flags || []).length).length,
    workout: avg((r) => r.workout?.adherencePct),
    nutrition: avg((r) => r.nutrition?.adherencePct),
  };
}

/** Whole days from a "YYYY-MM-DD" day to another. */
export function daysBetween(from, to) {
  if (!from || !to) return null;
  const toUtc = (k) => {
    const [y, m, d] = k.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(to) - toUtc(from)) / 86400000);
}

/**
 * Each exercise's best working set per logged workout, oldest first, for the progress chart. The heaviest weight, or the
 * most reps when the exercise never carries weight. A set ticked without numbers counts as done at its planned numbers.
 * Warm-ups are left out, and so are exercises we can't identify. Most-trained exercise first.
 * @param {object[]} workouts  `workouts` from GET /coaching/oversight/member/:id
 * @returns {{ id: string, nameSnapshot: object, unit: 'kg'|'reps', points: { id: string, t: number, v: number }[] }[]}
 */
export function exerciseProgress(workouts) {
  const byId = new Map();
  for (const w of [...(workouts || [])].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    for (const ex of w.exercises) {
      if (!ex.exerciseId) continue;
      if (!byId.has(ex.exerciseId)) byId.set(ex.exerciseId, { kg: new Map(), reps: new Map() });
      const entry = byId.get(ex.exerciseId);
      entry.nameSnapshot = ex.nameSnapshot;
      const keep = (best, value) => { if (value > 0) best.set(w.date, Math.max(value, best.get(w.date) ?? 0)); };
      for (const s of ex.sets) {
        if (s.target?.type === 'warmup') continue;
        keep(entry.kg, s.actualWeightKg ?? (s.done ? s.target?.targetWeightKg : null));
        keep(entry.reps, s.actualReps ?? (s.done ? s.target?.reps : null));
      }
    }
  }
  return [...byId]
    .map(([id, e]) => {
      const unit = e.kg.size ? 'kg' : 'reps';
      const points = [...e[unit]].map(([date, v]) => ({ id: date, t: new Date(`${date}T12:00:00`).getTime(), v }));
      return { id, nameSnapshot: e.nameSnapshot, unit, points };
    })
    .filter((e) => e.points.length)
    .sort((a, b) => b.points.length - a.points.length);
}

/**
 * Bar geometry for a daily ratio series (0..1 or null). x is in viewBox units, left to right in time.
 * @returns {{ date: string, x: number, width: number, height: number, value: number|null }[]}
 */
export function barLayout(series, key, { width = 600, height = 120 } = {}) {
  const list = series || [];
  const step = list.length ? width / list.length : width;
  const barW = Math.max(1, step * 0.7);
  return list.map((d, i) => {
    const v = d[key];
    const value = v == null ? null : Math.max(0, Math.min(1, Number(v)));
    return { date: d.date, x: i * step + (step - barW) / 2, width: barW, height: value == null ? 0 : value * height, value };
  });
}

/**
 * Line geometry for weight points [{ date, weightKg }] across the period [from, to].
 * @returns {{ points: {x:number,y:number,date:string,weightKg:number}[], min: number, max: number } | null}
 */
export function weightLayout(points, from, to, { width = 600, height = 120, pad = 8 } = {}) {
  const list = (points || []).filter((p) => p && Number.isFinite(Number(p.weightKg)));
  if (!list.length) return null;
  const span = Math.max(1, daysBetween(from, to) || 1);
  const weights = list.map((p) => Number(p.weightKg));
  let min = Math.min(...weights);
  let max = Math.max(...weights);
  if (max - min < 1) {
    min -= 0.5;
    max += 0.5;
  }
  const y = (w) => pad + (1 - (w - min) / (max - min)) * (height - pad * 2);
  return {
    min,
    max,
    points: list.map((p) => ({
      date: p.date,
      weightKg: Number(p.weightKg),
      x: Math.max(0, Math.min(width, ((daysBetween(from, p.date) || 0) / span) * width)),
      y: y(Number(p.weightKg)),
    })),
  };
}

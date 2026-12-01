/** Marketing helpers for plan duration SKUs (cycle unit + intervalCount). */

export function normalizeIntervalCount(intervalCount) {
  const n = Number(intervalCount);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

export function formatDurationLabel(cycle, intervalCount = 1) {
  const count = normalizeIntervalCount(intervalCount);
  if (cycle === "lifetime") return "Lifetime";
  if (cycle === "yearly") return count === 1 ? "1 year" : `${count} years`;
  return count === 1 ? "1 month" : `${count} months`;
}

export function durationKey(cycle, intervalCount = 1) {
  return `${cycle}:${normalizeIntervalCount(intervalCount)}`;
}

export function periodMonths(cycle, intervalCount = 1) {
  const count = normalizeIntervalCount(intervalCount);
  if (cycle === "lifetime") return null;
  if (cycle === "yearly") return count * 12;
  return count;
}

/**
 * Unique duration options from public prices, sorted by total months ascending.
 * Returns [{ id, cycle, intervalCount, label, months }]
 */
export function buildDurationOptions(prices = []) {
  const map = new Map();
  for (const p of prices) {
    if (p?.cycle === "lifetime") continue;
    const months =
      [3, 6, 12].includes(Number(p.periodMonths))
        ? Number(p.periodMonths)
        : periodMonths(p.cycle, p.intervalCount);
    if (!months || ![3, 6, 12].includes(months)) continue;
    const cycle = months === 12 ? "yearly" : "monthly";
    const intervalCount = months === 12 ? 1 : months;
    const id = durationKey(cycle, intervalCount);
    if (map.has(id)) continue;
    map.set(id, {
      id,
      cycle,
      intervalCount,
      periodMonths: months,
      label: months === 12 ? "1 year" : `${months} months`,
      months,
    });
  }
  return Array.from(map.values()).sort((a, b) => a.months - b.months);
}

/**
 * Savings % vs 3-month price prorated for longer periods (no monthly SKU).
 */
export function durationSavingsPercent(prices, planKey, cycle, intervalCount) {
  const months =
    [3, 6, 12].includes(Number(intervalCount)) && cycle === "monthly"
      ? Number(intervalCount)
      : periodMonths(cycle, intervalCount);
  if (!months || months <= 3) return null;

  const baseline = prices.find(
    (p) =>
      (p.planKey === planKey || p.typeKey === planKey) &&
      (Number(p.periodMonths) === 3 ||
        (p.cycle === "monthly" && normalizeIntervalCount(p.intervalCount) === 3)) &&
      !p.isSoldOut
  );
  const selected = prices.find(
    (p) =>
      (p.planKey === planKey || p.typeKey === planKey) &&
      (Number(p.periodMonths) === months ||
        (p.cycle === cycle &&
          normalizeIntervalCount(p.intervalCount) === normalizeIntervalCount(intervalCount))) &&
      !p.isSoldOut
  );
  if (!baseline?.amount || !selected?.amount) return null;
  const full = (baseline.amount / 3) * months;
  if (full <= selected.amount) return null;
  return Math.round((1 - selected.amount / full) * 100);
}

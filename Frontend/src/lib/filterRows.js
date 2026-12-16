/**
 * Rows that pass every chosen filter. Each filter is {key, all, options, match(row, value)},
 * or {key, search: true, text(row)} for a search box. A choice that is no longer in the
 * options (another month, another tab) is ignored until it is there again.
 */
export function filterRows(rows, filters, values) {
  const active = filters.filter((f) => (f.search ? values[f.key]?.trim() : f.options.some((o) => o.value === values[f.key])));
  const passes = (row, f) => (f.search
    ? String(f.text(row) || '').toLowerCase().includes(values[f.key].trim().toLowerCase())
    : f.match(row, values[f.key]));
  return { active, shown: active.length ? rows.filter((row) => active.every((f) => passes(row, f))) : rows };
}

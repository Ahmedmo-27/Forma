/* eslint-disable react-refresh/only-export-components -- the hook and its bar live together */
import { useState } from 'react';
import { Btn, EmptyState, MenuSelect, SearchInput } from '../../components/ui';
import { useI18n } from '../../i18n/useI18n';
import { filterRows } from '../../lib/filterRows';
import { pickValue } from '../retail/retailShared';

const ALL = 'all';

/** Role choices of the people in a list. */
export const roleOptions = (roles, t) => [...new Set(roles)].filter(Boolean).sort().map((role) => ({ value: role, label: t(role) }));

/** Combinable filters for a list that is already loaded. Put `bar` above the list. */
export function useFilters(rows, filters) {
  const { t } = useI18n();
  const [values, setValues] = useState({});
  const { active, shown } = filterRows(rows, filters, values);
  const isActive = (f) => active.includes(f);
  const set = (key, value) => setValues((prev) => ({ ...prev, [key]: value }));
  const filtered = active.length > 0;

  const bar = rows.length > 0 && (
    <div role="group" aria-label={t('Filters')} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 14 }}>
      {filters.map((f) => (f.search ? (
        <SearchInput key={f.key} value={values[f.key] || ''} onChange={(v) => set(f.key, v)} placeholder={t('Search by name')} width={200} />
      ) : (
        <div key={f.key} style={{ flex: '1 1 145px', minWidth: 0, maxWidth: 210 }}>
          <MenuSelect
            aria-label={f.all} value={isActive(f) ? values[f.key] : ALL} onChange={(e) => set(f.key, pickValue(e))}
            options={[{ value: ALL, label: f.all }, ...f.options]}
          />
        </div>
      )))}
      {filtered && (
        <>
          <Btn variant="ghost" size="sm" onClick={() => setValues({})}>{t('Clear filters')}</Btn>
          <span aria-live="polite" style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Showing {shown} of {total}', { shown: shown.length, total: rows.length })}</span>
        </>
      )}
    </div>
  );
  return { shown, filtered, bar };
}

export function NoMatches() {
  const { t } = useI18n();
  return <EmptyState message={t('Nothing matches these filters')} />;
}

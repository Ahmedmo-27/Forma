/* eslint-disable react-refresh/only-export-components -- shared package-form helpers are imported by pages from this module */
import { useEffect, useState } from 'react';
import { Input, Select, Textarea, Switch } from './ui';
import { useTenant } from '../context/TenantContext';
import { useLocationScope, ALL_LOCATIONS } from '../context/LocationContext';
import { listLocations, getClasses, getClassCategories } from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';
import { tr } from '../i18n/translate';
import {
  MAX_DURATION_MONTHS,
  durationToMonths,
  formatPackageDuration,
  isValidPackageDuration,
} from '../lib/packageDuration';
import PackagePromotionsEditor, {
  promotionsToForm,
  promotionsFormToPayload,
} from './PackagePromotionsEditor';

export const ACTIVITY_TYPES = ['gym', 'classes'];
/** @deprecated Prefer free-form months via formatPackageDuration — kept for older imports. */
export const DURATIONS = ['1 month', '3 months', '6 months', '1 year'];
export const ACCESS_TYPES = ['unlimited', 'sessions'];

// Display labels for the option values above (the values themselves are sent to the API).
const ACTIVITY_LABELS = {
  gym: tr('gym'),
  classes: tr('classes'),
};
const ACCESS_TYPE_LABELS = {
  unlimited: tr('Unlimited check-ins'),
  sessions: tr('Session-based'),
};

export const EMPTY_PACKAGE_FORM = {
  name: '',
  activityType: 'gym',
  categoryId: '',
  duration: '1 month',
  accessType: 'unlimited',
  sessionLimit: '',
  price: '',
  freezeLimitDays: '0',
  invitationLimit: '0',
  renewalDiscountPercent: '0',
  description: '',
  isShared: false,
  sharedMemberCount: '2',
  includesOpenGym: true,
  opensAllClasses: false,
  opensClassIds: [],
  opensCategoryIds: [],
  classCredits: '',
  locationScope: 'all',
  eligibleLocationIds: [],
  promotions: [],
};

/** True when the package opens a limited class/category pool (not all-access). */
export function packageFormHasClassPool(form) {
  if (!form || form.opensAllClasses) return false;
  const opens = form.opensClassIds || [];
  const categories = form.opensCategoryIds || [];
  return opens.length > 0 || categories.length > 0;
}

export function packageToForm(pkg) {
  const ids = (pkg?.eligibleLocationIds || []).map((loc) => String(loc?._id || loc));
  const opensAllClasses = Boolean(pkg?.opensAllClasses);
  const classIds = opensAllClasses ? [] : (pkg?.opensClassIds || []).map((cls) => String(cls?._id || cls));
  const categoryIds = opensAllClasses ? [] : (pkg?.opensCategoryIds || []).map((cat) => String(cat?._id || cat));
  const accessType = pkg.accessType === 'sessions' ? 'sessions' : 'unlimited';
  const hasPool = classIds.length > 0 || categoryIds.length > 0;
  const includesOpenGym = opensAllClasses ? true : pkg.includesOpenGym !== false;
  const activityType = pkg.activityType === 'classes' ? 'classes' : 'gym';
  // When classes are included, Session Limit is the single count (also stored as classCredits).
  const sessionLimitValue = hasPool
    ? String(pkg.classCredits || pkg.sessionLimit || '')
    : (accessType === 'sessions' ? String(pkg.sessionLimit ?? '') : '');
  return {
    name: pkg.name || '',
    activityType,
    categoryId: activityType === 'classes'
      ? String(pkg.categoryId?._id || pkg.categoryId || '')
      : '',
    duration: pkg.duration || '1 month',
    accessType,
    sessionLimit: sessionLimitValue,
    price: String(pkg.price ?? ''),
    freezeLimitDays: String(pkg.freezeLimitDays ?? 0),
    invitationLimit: String(pkg.invitationLimit ?? 0),
    renewalDiscountPercent: String(pkg.renewalDiscountPercent ?? 0),
    description: pkg.description ?? '',
    isShared: Boolean(pkg.isShared),
    sharedMemberCount: String(Math.min(10, Math.max(2, Number(pkg.sharedMemberCount) || 2))),
    includesOpenGym,
    opensAllClasses,
    opensClassIds: classIds,
    opensCategoryIds: categoryIds,
    classCredits: '',
    locationScope: pkg.locationScope === 'branches' ? 'branches' : 'all',
    eligibleLocationIds: ids,
    promotions: promotionsToForm(pkg.promotions),
  };
}

// Returns source (English) messages; PackageForm translates them with t() when it renders them.
export function validatePackageForm(form) {
  const e = {};
  const nameTrim = form.name?.trim() || '';
  if (!nameTrim) {
    e.name = tr('Name is required');
  } else if (nameTrim.length > 120) {
    e.name = tr('Name must not exceed 120 characters');
  }

  const p = Number(form.price);
  if (form.price === '' || form.price === null || form.price === undefined || isNaN(p) || p <= 0) {
    e.price = tr('Price must be greater than 0');
  }

  const freeze = Number(form.freezeLimitDays);
  if (form.freezeLimitDays !== '' && form.freezeLimitDays !== null && form.freezeLimitDays !== undefined) {
    if (isNaN(freeze) || !Number.isInteger(freeze) || freeze < 0) {
      e.freezeLimitDays = tr('Must be a non-negative integer');
    }
  }

  const inv = Number(form.invitationLimit);
  if (form.invitationLimit !== '' && form.invitationLimit !== null && form.invitationLimit !== undefined) {
    if (isNaN(inv) || !Number.isInteger(inv) || inv < 0) {
      e.invitationLimit = tr('Must be a non-negative integer');
    }
  }

  const d = Number(form.renewalDiscountPercent);
  if (form.renewalDiscountPercent !== '' && form.renewalDiscountPercent !== null && form.renewalDiscountPercent !== undefined) {
    if (isNaN(d) || d < 0 || d > 100) {
      e.renewalDiscountPercent = tr('Must be 0–100');
    }
  }

  if (form.description && form.description.trim().length > 1000) {
    e.description = tr('Description must not exceed 1000 characters');
  }

  if (form.isShared) {
    const count = Number(form.sharedMemberCount);
    if (
      form.sharedMemberCount === ''
      || form.sharedMemberCount == null
      || isNaN(count)
      || !Number.isInteger(count)
      || count < 2
      || count > 10
    ) {
      e.sharedMemberCount = tr('Shared member count must be between 2 and 10');
    }
  }

  if (form.locationScope === 'branches' && !(form.eligibleLocationIds || []).length) {
    e.eligibleLocationIds = tr('Select at least one branch');
  }

  if (!isValidPackageDuration(form.duration)) {
    e.duration = tr('Enter a valid duration in months');
  }

  if (form.activityType === 'classes' && !form.categoryId) {
    e.categoryId = tr('Category is required when activity type is classes');
  }

  const hasPool = packageFormHasClassPool(form);

  if (form.accessType === 'sessions' || hasPool) {
    const sessions = Number(form.sessionLimit);
    if (form.sessionLimit === '' || form.sessionLimit == null || isNaN(sessions) || !Number.isInteger(sessions) || sessions < 1) {
      e.sessionLimit = hasPool
        ? tr('Class credits must be at least 1')
        : tr('Session limit must be at least 1');
    }
  }

  if (!form.opensAllClasses) {
    const opens = form.opensClassIds || [];
    const categories = form.opensCategoryIds || [];
    const poolSelected = opens.length > 0 || categories.length > 0;
    if (form.includesOpenGym === false && !poolSelected) {
      e.includesOpenGym = tr('Package must include open gym and/or at least one class or category');
    }
  }

  const promotions = form.promotions || [];
  for (let i = 0; i < promotions.length; i += 1) {
    const line = promotions[i];
    const qty = Number(line.quantity);
    if (line.quantity === '' || line.quantity == null || isNaN(qty) || !Number.isInteger(qty) || qty < 1) {
      e.promotions = tr('Each promotional gift needs a quantity of at least 1');
      break;
    }
    if ((line.type === 'package' || line.type === 'product') && !line.refId) {
      e.promotions = tr('Select a package or product for each gift line');
      break;
    }
  }

  return e;
}

export function packageFormToPayload(form) {
  const locationScope = form.locationScope === 'branches' ? 'branches' : 'all';
  const opensAllClasses = Boolean(form.opensAllClasses);
  const opensClassIds = opensAllClasses ? [] : (form.opensClassIds || []);
  const opensCategoryIds = opensAllClasses ? [] : (form.opensCategoryIds || []);
  const hasPool = opensClassIds.length > 0 || opensCategoryIds.length > 0;
  const includesOpenGym = opensAllClasses ? true : form.includesOpenGym !== false;
  const accessType = form.accessType === 'sessions' ? 'sessions' : 'unlimited';
  const activityType = form.activityType === 'classes' ? 'classes' : 'gym';
  // One Session Limit field drives class credits when a class pool is selected.
  const limitCount = Number(form.sessionLimit) || 0;
  return {
    name: form.name.trim(),
    activityType,
    categoryId: activityType === 'classes' ? (form.categoryId || null) : null,
    duration: formatPackageDuration(durationToMonths(form.duration)) || form.duration,
    accessType,
    sessionLimit: accessType === 'sessions' ? limitCount : 0,
    price: Number(form.price),
    freezeLimitDays: Number(form.freezeLimitDays),
    invitationLimit: Number(form.invitationLimit),
    renewalDiscountPercent: Number(form.renewalDiscountPercent),
    description: form.description.trim() || null,
    isShared: Boolean(form.isShared),
    sharedMemberCount: form.isShared
      ? Math.min(10, Math.max(2, Number(form.sharedMemberCount) || 2))
      : 2,
    includesOpenGym,
    opensAllClasses,
    opensClassIds,
    opensCategoryIds,
    classCredits: opensAllClasses ? 0 : (hasPool ? limitCount : 0),
    locationScope,
    eligibleLocationIds: locationScope === 'branches' ? (form.eligibleLocationIds || []) : [],
    promotions: promotionsFormToPayload(form.promotions),
  };
}

/** Pass the `t` from useI18n() to get a translated label. */
export function packageEligibilityLabel(pkg, t = (text) => text) {
  if (!pkg || pkg.locationScope !== 'branches') return t(tr('All branches'));
  const names = (pkg.eligibleLocationIds || [])
    .map((loc) => loc?.name || loc?.locationId || null)
    .filter(Boolean);
  if (!names.length) return t(tr('Selected branches'));
  if (names.length === 1) return names[0];
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

export default function PackageForm({ form, onChange, errors, packageId = null }) {
  const { t } = useI18n();
  const { selectedLocationId } = useLocationScope();
  const productLocationId = selectedLocationId && selectedLocationId !== ALL_LOCATIONS
    ? selectedLocationId
    : null;
  const set = (k, v) => onChange({ ...form, [k]: v });
  // Validation messages arrive as English source strings; server messages pass through untouched.
  const err = (key) => (errors?.[key] ? t(errors[key]) : errors?.[key]);
  const [locations, setLocations] = useState([]);
  const [classes, setClasses] = useState([]);
  const [categories, setCategories] = useState([]);
  let activities = ACTIVITY_TYPES;
  let currency = 'EGP';
  let isGymClassesMode = false;
  let canSharePackages = false;
  try {
    const tenantCtx = useTenant();
    if (tenantCtx?.enabledActivities?.length) {
      activities = tenantCtx.enabledActivities.filter((a) => ACTIVITY_TYPES.includes(a));
      if (!activities.length) activities = ACTIVITY_TYPES;
    }
    if (tenantCtx?.currency) currency = tenantCtx.currency;
    if (tenantCtx?.isGymClassesMode) isGymClassesMode = true;
    if (tenantCtx?.hasFeature?.('shared_packages')) canSharePackages = true;
  } catch {
    // fallback if outside TenantProvider
  }

  useEffect(() => {
    let cancelled = false;
    listLocations()
      .then((res) => {
        if (!cancelled) setLocations(res.data?.locations || []);
      })
      .catch(() => {
        if (!cancelled) setLocations([]);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getClassCategories({ limit: 200 })
      .then((catRes) => {
        if (!cancelled) setCategories(catRes.data?.categories || []);
      })
      .catch(() => {
        if (!cancelled) setCategories([]);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!isGymClassesMode) {
      setClasses([]);
      return undefined;
    }
    let cancelled = false;
    getClasses({ limit: 200 })
      .then((clsRes) => {
        if (!cancelled) setClasses(clsRes.data?.classes || []);
      })
      .catch(() => {
        if (!cancelled) setClasses([]);
      });
    return () => { cancelled = true; };
  }, [isGymClassesMode]);

  const toggleLocation = (id, checked) => {
    const setIds = new Set(form.eligibleLocationIds || []);
    if (checked) setIds.add(id);
    else setIds.delete(id);
    onChange({
      ...form,
      locationScope: 'branches',
      eligibleLocationIds: [...setIds],
    });
  };

  const hasClassPool = packageFormHasClassPool(form);
  const showSessionLimit = form.accessType === 'sessions' || hasClassPool;

  const syncSessionLimitForPool = (opensClassIds, opensCategoryIds) => {
    const hasPool = opensClassIds.length > 0 || opensCategoryIds.length > 0;
    if (hasPool) return form.sessionLimit || form.classCredits || '';
    return form.accessType === 'sessions' ? (form.sessionLimit || '') : '';
  };

  const toggleClass = (id, checked) => {
    const setIds = new Set(form.opensClassIds || []);
    if (checked) setIds.add(id);
    else setIds.delete(id);
    const opensClassIds = [...setIds];
    const opensCategoryIds = form.opensCategoryIds || [];
    onChange({
      ...form,
      opensClassIds,
      classCredits: '',
      sessionLimit: syncSessionLimitForPool(opensClassIds, opensCategoryIds),
    });
  };

  const toggleCategory = (id, checked) => {
    const setIds = new Set(form.opensCategoryIds || []);
    if (checked) setIds.add(id);
    else setIds.delete(id);
    const opensCategoryIds = [...setIds];
    const opensClassIds = form.opensClassIds || [];
    onChange({
      ...form,
      opensCategoryIds,
      classCredits: '',
      sessionLimit: syncSessionLimitForPool(opensClassIds, opensCategoryIds),
    });
  };

  return (
    <div data-walkthrough="new-package-form" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <Input
        label={t('Package Name *')} value={form.name} error={err('name')}
        onChange={e => set('name', e.target.value)} placeholder={t('e.g. Gold Membership')}
      />
      <div className="grid-2">
        <Select
          label={t('Activity Type')}
          value={form.activityType}
          onChange={(e) => {
            const activityType = e.target.value === 'classes' ? 'classes' : 'gym';
            onChange({
              ...form,
              activityType,
              categoryId: activityType === 'classes' ? (form.categoryId || '') : '',
            });
          }}
        >
          {activities.map(a => <option key={a} value={a}>{t(ACTIVITY_LABELS[a] ?? a)}</option>)}
        </Select>
        <Input
          label={t('Duration (months) *')}
          type="number"
          min="1"
          max={String(MAX_DURATION_MONTHS)}
          step="1"
          value={durationToMonths(form.duration) ?? (form.duration === '' ? '' : form.duration)}
          error={err('duration')}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === '') {
              set('duration', '');
              return;
            }
            const months = Number(raw);
            set('duration', formatPackageDuration(months) || raw);
          }}
          placeholder="1"
          hint={t('Any whole number of months (e.g. 1, 2, 5, 12)')}
        />
      </div>
      {form.activityType === 'classes' && (
        <Select
          label={t('Category *')}
          value={form.categoryId || ''}
          error={err('categoryId')}
          onChange={(e) => set('categoryId', e.target.value)}
        >
          <option value="">{t('Select category')}</option>
          {categories.filter((c) => c.isActive !== false).map((cat) => (
            <option key={cat._id} value={cat._id}>{cat.name}</option>
          ))}
        </Select>
      )}
      <div className="grid-2">
        <Select
          label={isGymClassesMode ? t('Open gym access type') : t('Access Type')}
          value={form.accessType || 'unlimited'}
          onChange={(e) => {
            const accessType = e.target.value === 'sessions' ? 'sessions' : 'unlimited';
            // Class-pool packages keep Session Limit as the credit count even on "unlimited".
            const keepLimit = accessType === 'sessions' || hasClassPool;
            onChange({
              ...form,
              accessType,
              sessionLimit: keepLimit ? (form.sessionLimit || '') : '',
            });
          }}
        >
          {ACCESS_TYPES.map((type) => (
            <option key={type} value={type}>{t(ACCESS_TYPE_LABELS[type] ?? type)}</option>
          ))}
        </Select>
        {showSessionLimit ? (
          <Input
            label={t('Session Limit *')}
            type="number"
            min="1"
            value={form.sessionLimit}
            error={err('sessionLimit')}
            onChange={(e) => set('sessionLimit', e.target.value)}
            placeholder="10"
            hint={hasClassPool
              ? (form.accessType === 'sessions' && form.includesOpenGym !== false
                ? t('Shared limit for open-gym check-ins and class attendances')
                : t('Number of class attendances included'))
              : (isGymClassesMode
                ? t('Max open-gym check-ins before floor access is used up')
                : t('Max check-ins before the package is completed'))}
          />
        ) : (
          <div />
        )}
      </div>
      <Input
        label={t('Price ({currency}) *', { currency })} type="number" min="0" value={form.price} error={err('price')}
        onChange={e => set('price', e.target.value)} placeholder="0"
      />
      <div className="grid-3">
        <Input
          label={t('Freeze Limit (days)')} type="number" min="0"
          value={form.freezeLimitDays} error={err('freezeLimitDays')}
          onChange={e => set('freezeLimitDays', e.target.value)}
          hint={t('Max freeze days')}
        />
        <Input
          label={t('Invitation Slots')} type="number" min="0"
          value={form.invitationLimit} error={err('invitationLimit')}
          onChange={e => set('invitationLimit', e.target.value)}
        />
        <Input
          label={t('Renewal Discount %')} type="number" min="0" max="100"
          value={form.renewalDiscountPercent} error={err('renewalDiscountPercent')}
          onChange={e => set('renewalDiscountPercent', e.target.value)}
        />
      </div>
      <Textarea
        label={t('Description')} value={form.description} error={err('description')}
        onChange={e => set('description', e.target.value)}
        placeholder={t('Optional notes…')} rows={3}
      />

      <PackagePromotionsEditor
        value={form.promotions || []}
        onChange={(promotions) => onChange({ ...form, promotions })}
        excludePackageId={packageId}
        locationId={productLocationId}
      />
      {err('promotions') && (
        <p style={{ fontSize: 12, color: 'var(--red)', margin: '4px 0 0' }}>{err('promotions')}</p>
      )}

      <div style={{ marginTop: 8, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
        <Switch
          label={t('Shared package')}
          checked={Boolean(form.isShared)}
          onChange={(checked) => {
            if (!canSharePackages) return;
            const next = Boolean(checked);
            onChange({
              ...form,
              isShared: next,
              sharedMemberCount: next
                ? (form.sharedMemberCount || '2')
                : '2',
            });
          }}
          disabled={!canSharePackages}
          hint={!canSharePackages
            ? t('Enable the Shared Packages feature for this gym to use shared packages.')
            : form.accessType === 'sessions'
              ? t('Sessions: holders share one visit pool for the full package period.')
              : t('Unlimited: membership length is split equally across shared members (same start).')}
        />
        {canSharePackages && form.isShared && (
          <div style={{ marginTop: 12, maxWidth: 220 }}>
            <Input
              label={t('Shared with (people)')}
              type="number"
              min="2"
              max="10"
              value={form.sharedMemberCount}
              error={err('sharedMemberCount')}
              onChange={(e) => set('sharedMemberCount', e.target.value)}
              hint={form.accessType === 'sessions'
                ? t('Total members including the buyer (2–10). Full period, shared visits.')
                : t('Total members including the buyer (2–10). Duration ÷ members.')}
            />
          </div>
        )}
      </div>

      {isGymClassesMode && (
        <div data-walkthrough="package-class-access" style={{ marginTop: 8, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 8 }}>
            {t('What this package includes')}
          </div>
          <label
            style={{
              display: 'flex', alignItems: 'flex-start', gap: 10,
              padding: '10px 12px', borderRadius: 8, marginBottom: 8,
              border: '1px solid var(--border)', cursor: 'pointer',
              background: form.opensAllClasses
                ? 'color-mix(in srgb, var(--navy) 8%, var(--card))'
                : 'var(--card)',
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(form.opensAllClasses)}
              onChange={(e) => onChange({
                ...form,
                opensAllClasses: e.target.checked,
                includesOpenGym: e.target.checked ? true : form.includesOpenGym,
                opensClassIds: e.target.checked ? [] : (form.opensClassIds || []),
                opensCategoryIds: e.target.checked ? [] : (form.opensCategoryIds || []),
                classCredits: '',
                sessionLimit: e.target.checked
                  ? (form.accessType === 'sessions' ? (form.sessionLimit || '') : '')
                  : form.sessionLimit,
              })}
              style={{ marginTop: 2 }}
            />
            <span style={{ flex: 1 }}>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 700 }}>{t('All-access (Ultimate)')}</span>
              <span style={{ display: 'block', fontSize: 12, color: 'var(--t3)', marginTop: 2, lineHeight: 1.4 }}>
                {t('Open gym plus every class for the full package period. No credit limits.')}
              </span>
            </span>
          </label>

          {!form.opensAllClasses && (
            <>
              <label
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '8px 10px', borderRadius: 8, marginBottom: 8,
                  border: '1px solid var(--border)', cursor: 'pointer',
                  background: form.includesOpenGym !== false
                    ? 'color-mix(in srgb, var(--navy) 6%, var(--card))'
                    : 'var(--card)',
                }}
              >
                <input
                  type="checkbox"
                  checked={form.includesOpenGym !== false}
                  onChange={(e) => set('includesOpenGym', e.target.checked)}
                />
                <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{t('Open gym access')}</span>
              </label>
              {err('includesOpenGym') && (
                <p style={{ fontSize: 12, color: 'var(--red)', margin: '0 0 8px' }}>{err('includesOpenGym')}</p>
              )}
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--t3)', marginBottom: 8 }}>
                {t('Opens categories')}
              </div>
              <p style={{ fontSize: 12, color: 'var(--t4)', margin: '0 0 8px' }}>
                {t('Credits apply to every class in the selected categories.')}
              </p>
              {categories.length === 0 ? (
                <p style={{ fontSize: 12, color: 'var(--t3)', margin: '0 0 8px' }}>
                  {t('No categories yet. Add them under Management → Class categories.')}
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                  {categories.map((cat) => {
                    const id = String(cat._id);
                    const checked = (form.opensCategoryIds || []).includes(id);
                    return (
                      <label
                        key={id}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          padding: '8px 10px', borderRadius: 8,
                          border: '1px solid var(--border)', cursor: 'pointer',
                          background: checked ? 'color-mix(in srgb, var(--navy) 6%, var(--card))' : 'var(--card)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => toggleCategory(id, e.target.checked)}
                        />
                        <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{cat.name}</span>
                        <span style={{ fontSize: 11, color: 'var(--t4)' }}>
                          {t('{count} classes', { count: cat.classCount ?? 0 })}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--t3)', marginBottom: 8 }}>
                {t('Opens specific classes (optional)')}
              </div>
              {classes.length === 0 ? (
                <p style={{ fontSize: 12, color: 'var(--t3)', margin: '0 0 8px' }}>
                  {t('No classes yet. Add classes under Management → Classes.')}
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 8 }}>
                  {classes.map((cls) => {
                    const id = String(cls._id);
                    const checked = (form.opensClassIds || []).includes(id);
                    const categoryName = cls.categoryId?.name || null;
                    return (
                      <label
                        key={id}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          padding: '8px 10px', borderRadius: 8,
                          border: '1px solid var(--border)', cursor: 'pointer',
                          background: checked ? 'color-mix(in srgb, var(--navy) 6%, var(--card))' : 'var(--card)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => toggleClass(id, e.target.checked)}
                        />
                        <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{cls.name}</span>
                        {categoryName && (
                          <span style={{ fontSize: 11, color: 'var(--t4)' }}>{categoryName}</span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div style={{ marginTop: 8, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 8 }}>
          {t('Branch eligibility')}
        </div>
        <Select
          label={t('Available at')}
          value={form.locationScope || 'all'}
          error={err('eligibleLocationIds')}
          onChange={(e) => {
            const locationScope = e.target.value === 'branches' ? 'branches' : 'all';
            onChange({
              ...form,
              locationScope,
              eligibleLocationIds: locationScope === 'all' ? [] : (form.eligibleLocationIds || []),
            });
          }}
        >
          <option value="all">{t('All branches')}</option>
          <option value="branches">{t('Selected branches only')}</option>
        </Select>
        {form.locationScope === 'branches' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {locations.length === 0 && (
              <p style={{ fontSize: 12, color: 'var(--t3)', margin: 0 }}>
                {t('No locations yet. Add branches in Settings → Locations.')}
              </p>
            )}
            {locations.map((loc) => {
              const id = String(loc._id);
              const checked = (form.eligibleLocationIds || []).includes(id);
              return (
                <label
                  key={id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 10px', borderRadius: 8,
                    border: '1px solid var(--border)', cursor: 'pointer',
                    background: checked ? 'color-mix(in srgb, var(--navy) 6%, var(--card))' : 'var(--card)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => toggleLocation(id, e.target.checked)}
                  />
                  <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>{loc.name}</span>
                  <span dir="ltr" style={{ fontSize: 11, color: 'var(--t3)', unicodeBidi: 'isolate' }}>{loc.locationId}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

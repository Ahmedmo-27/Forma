import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Btn, Card, CardHeader, EmptyState, Spinner } from '../../components/ui';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { packageDurationLabel } from '../../lib/packageDuration';
import {
  getCatalogDropIns,
  getCatalogPackages,
  getCatalogSchedule,
  isMemberAuthError,
  memberApiError,
} from '../../api/memberPortal';

const GYM_ZONE = 'Africa/Cairo';

/** Loads one catalog endpoint; signs the person out on an auth error. */
function useCatalog(fetcher, onAuthError, fallbackMessage) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await fetcher());
    } catch (err) {
      if (isMemberAuthError(err)) onAuthError();
      else setError(memberApiError(err, fallbackMessage));
    } finally {
      setLoading(false);
    }
  }, [fetcher, onAuthError, fallbackMessage]);

  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load };
}

function Price({ value }) {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  if (value == null) return null;
  return (
    <span style={{ fontSize: 18, fontWeight: 800, color: 'var(--navy)', whiteSpace: 'nowrap' }}>
      {t('{amount} EGP', { amount: fmtNumber(value) })}
    </span>
  );
}

/** Buying in the app comes later; for now members go to reception or message the gym. */
export function VisitReception({ appConfig }) {
  const { t } = useI18n();
  const phone = appConfig?.catalog?.contactWhatsapp;
  const waUrl = phone ? `https://wa.me/${String(phone).replace(/[^\d]/g, '')}` : null;
  return (
    <Card style={{ background: 'var(--bg-2, var(--card))' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <p style={{ margin: 0, fontSize: 14, color: 'var(--t2)', lineHeight: 1.5, flex: '1 1 240px' }}>
          {t('To subscribe or book, visit reception.')}
        </p>
        {waUrl && (
          <Btn variant="success" onClick={() => window.open(waUrl, '_blank', 'noopener')}>
            {t('Message the gym on WhatsApp')}
          </Btn>
        )}
      </div>
    </Card>
  );
}

function includedLines(t, pkg) {
  const lines = [];
  if (pkg.accessType === 'sessions' && pkg.sessionLimit) {
    lines.push(t('{count} gym visits', { count: pkg.sessionLimit }));
  } else if (pkg.includesOpenGym) {
    lines.push(t('Unlimited gym access'));
  }
  if (pkg.opensAllSessions) lines.push(t('All classes'));
  const classes = [...(pkg.sessions || []), ...(pkg.sessionCategories || [])];
  if (classes.length) lines.push(t('Classes: {names}', { names: classes.join(', ') }));
  if (pkg.sessionCredits > 0) lines.push(t('{count} class credits', { count: pkg.sessionCredits }));
  for (const line of pkg.sessionSplit || []) {
    lines.push(t('{name}: {count} classes', { name: line.name, count: line.credits }));
  }
  if (pkg.ptSessions > 0) lines.push(t('{count} free PT sessions', { count: pkg.ptSessions }));
  if (pkg.freezeLimitDays > 0) lines.push(t('Freeze up to {count} days', { count: pkg.freezeLimitDays }));
  if (pkg.invitationLimit > 0) lines.push(t('{count} guest invitations', { count: pkg.invitationLimit }));
  if (pkg.shared) lines.push(t('Shared by {count} people', { count: pkg.shared.members }));
  for (const promo of pkg.promotions || []) {
    if (promo.type === 'freeze_days') lines.push(t('Gift: {count} extra freeze days', { count: promo.quantity }));
    else if (promo.type === 'invitations') lines.push(t('Gift: {count} extra invitations', { count: promo.quantity }));
    else if (promo.type === 'pt_sessions') lines.push(t('Gift: {count} PT sessions', { count: promo.quantity }));
    else if (promo.type === 'session_credits') lines.push(t('Gift: {count} class credits', { count: promo.quantity }));
    else if (promo.name) lines.push(t('Gift: {name}', { name: promo.quantity > 1 ? `${promo.quantity} × ${promo.name}` : promo.name }));
  }
  return lines;
}

function PackageCard({ pkg }) {
  const { t } = useI18n();
  const lines = includedLines(t, pkg);
  return (
    <Card style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--t1)' }}>{pkg.name}</div>
          <div style={{ fontSize: 12, color: 'var(--t4)', marginTop: 2 }}>
            {packageDurationLabel(t, pkg.duration)}
            {pkg.category ? ` · ${pkg.category}` : ''}
          </div>
        </div>
        <Price value={pkg.price} />
      </div>
      {pkg.description && (
        <p style={{ margin: 0, fontSize: 13, color: 'var(--t3)', lineHeight: 1.5 }}>{pkg.description}</p>
      )}
      {lines.length > 0 && (
        <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 13, color: 'var(--t2)', lineHeight: 1.7 }}>
          {lines.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}
      {pkg.branches?.length > 0 && (
        <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Branches: {names}', { names: pkg.branches.join(', ') })}</div>
      )}
    </Card>
  );
}

function DropInList({ dropIns }) {
  const { t } = useI18n();
  const rows = [
    ...(dropIns.openGym || []).map((o) => ({
      key: `gym-${o.locationId}`,
      name: dropIns.openGym.length > 1 ? t('Gym day pass · {branch}', { branch: o.name }) : t('Gym day pass'),
      price: o.price,
    })),
    ...(dropIns.sessions || []).map((s) => ({ key: `class-${s.sessionId}`, name: s.name, sub: s.description, price: s.price })),
  ];
  if (!rows.length) return null;
  return (
    <Card>
      <CardHeader title={t('Drop-ins')} sub={t('Pay for one visit, no membership needed.')} />
      <div style={{ display: 'grid', gap: 8 }}>
        {rows.map((row) => (
          <div key={row.key} style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
            paddingBottom: 8, borderBottom: '1px solid var(--border)',
          }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--t1)' }}>{row.name}</div>
              {row.sub && <div style={{ fontSize: 12, color: 'var(--t4)' }}>{row.sub}</div>}
            </div>
            <Price value={row.price} />
          </div>
        ))}
      </div>
    </Card>
  );
}

export function ShopTab({ appConfig, onAuthError }) {
  const { t } = useI18n();
  const hasDropIns = appConfig?.catalog?.hasDropIns !== false;
  const fetcher = useCallback(
    () => Promise.all([getCatalogPackages(), hasDropIns ? getCatalogDropIns() : null]),
    [hasDropIns],
  );
  const { data, error, loading, reload } = useCatalog(fetcher, onAuthError, t("Could not load the gym's offers"));

  if (loading && !data) return <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}><Spinner /></div>;
  if (error) {
    return (
      <div>
        <Alert type="error">{error}</Alert>
        <Btn variant="outline" onClick={reload}>{t('Try again')}</Btn>
      </div>
    );
  }
  const [packagesData, dropIns] = data || [];
  const packages = packagesData?.packages || [];
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <VisitReception appConfig={appConfig} />
      {packages.length === 0 ? (
        <Card><EmptyState message={t('No packages to show yet.')} /></Card>
      ) : (
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
          {packages.map((pkg) => <PackageCard key={pkg.id} pkg={pkg} />)}
        </div>
      )}
      {dropIns?.enabled && <DropInList dropIns={dropIns} />}
    </div>
  );
}

function gymDayKey(value) {
  return new Date(value).toLocaleDateString('en-CA', { timeZone: GYM_ZONE });
}

function SlotRow({ slot }) {
  const { t } = useI18n();
  const { fmtTime, fmtNumber } = useFormat();
  const full = slot.seatsLeft <= 0;
  return (
    <div style={{
      display: 'flex', gap: 14, alignItems: 'center',
      paddingBottom: 10, borderBottom: '1px solid var(--border)',
    }}>
      <div style={{ width: 64, flexShrink: 0, fontSize: 14, fontWeight: 700, color: 'var(--navy)', direction: 'ltr', textAlign: 'start' }}>
        {fmtTime(slot.startAt, { hour: 'numeric', minute: '2-digit', timeZone: GYM_ZONE })}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--t1)' }}>{slot.name}</div>
        <div style={{ fontSize: 12, color: 'var(--t4)' }}>
          {[slot.coaches?.join(', '), slot.location?.name].filter(Boolean).join(' · ')}
        </div>
      </div>
      <div style={{ textAlign: 'end', flexShrink: 0 }}>
        {slot.mine ? (
          <div style={{ fontSize: 12, fontWeight: 700, color: '#047857' }}>{t("You're in")}</div>
        ) : (
          <div style={{ fontSize: 12, fontWeight: 600, color: full ? '#B91C1C' : 'var(--t3)' }}>
            {full ? t('Full') : t('{count} seats left', { count: fmtNumber(slot.seatsLeft) })}
          </div>
        )}
        {slot.dropIn?.price != null && (
          <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Drop-in {amount} EGP', { amount: fmtNumber(slot.dropIn.price) })}</div>
        )}
      </div>
    </div>
  );
}

export function ScheduleTab({ appConfig, onAuthError }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const [locationId, setLocationId] = useState('');
  const fetcher = useCallback(
    () => getCatalogSchedule(locationId ? { locationId } : {}),
    [locationId],
  );
  const { data, error, loading, reload } = useCatalog(fetcher, onAuthError, t('Could not load the class schedule'));

  const days = useMemo(() => {
    const groups = new Map();
    for (const slot of data?.slots || []) {
      const key = gymDayKey(slot.startAt);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(slot);
    }
    return [...groups.entries()];
  }, [data]);

  if (loading && !data) return <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}><Spinner /></div>;
  if (error) {
    return (
      <div>
        <Alert type="error">{error}</Alert>
        <Btn variant="outline" onClick={reload}>{t('Try again')}</Btn>
      </div>
    );
  }

  const locations = data?.locations || [];
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <VisitReception appConfig={appConfig} />
      {locations.length > 1 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[{ id: '', name: t('All branches') }, ...locations].map((loc) => (
            <Btn
              key={loc.id || 'all'}
              size="sm"
              variant={locationId === loc.id ? 'primary' : 'outline'}
              onClick={() => setLocationId(loc.id)}
            >
              {loc.name}
            </Btn>
          ))}
        </div>
      )}
      {days.length === 0 ? (
        <Card><EmptyState message={t('No classes in the next {count} days.', { count: data?.days || 7 })} /></Card>
      ) : days.map(([key, slots]) => (
        <Card key={key}>
          <CardHeader title={fmtDate(slots[0].startAt, { weekday: 'long', day: 'numeric', month: 'long', timeZone: GYM_ZONE })} />
          <div style={{ display: 'grid', gap: 10 }}>
            {slots.map((slot) => <SlotRow key={slot.id} slot={slot} />)}
          </div>
        </Card>
      ))}
    </div>
  );
}

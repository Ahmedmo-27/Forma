import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { BellRing, Users } from 'lucide-react';
import Layout from '../../components/Layout';
import usePageTitle from '../../hooks/usePageTitle';
import {
  PageHeader, Card, CardHeader, Btn, Spinner, Table, EmptyState, Tabs, Input, Textarea, ConfirmDialog, Alert, Pagination,
  fmtDate, fmtDateTime,
} from '../../components/ui';
import { getAppNotificationOverview, getAppNotifications, sendAppNotification } from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import PhonePreview, { NotificationCard } from './PhonePreview';
import { StatusPill } from '../../components/PushTracker';
import { trackSend, usePushTracker, useCountdown, formatCountdown, toLocalTime } from '../../lib/pushTracker';

const DEFAULT_LIMITS = { title: 65, body: 240, perDay: 20, usedToday: 0, cooldownMinutes: 10 };
const EMPTY = { en: { title: '', body: '' }, ar: { title: '', body: '' } };
const cell = { padding: '10px 14px', fontSize: 13, color: 'var(--t2)', verticalAlign: 'top' };

function useAudienceLabels() {
  const { t } = useI18n();
  return {
    all: [t('Everyone with an app login'), t('Members and guests')],
    members: [t('Members'), t('Anyone with a member ID')],
    active: [t('Active members'), t('Members with a running package')],
    frozen: [t('Frozen members'), t('Members on a freeze')],
    expired: [t('Expired members'), t('Good for renewal offers')],
    guests: [t('Guests'), t('Signed in without a member ID yet')],
  };
}

function useOpensLabels() {
  const { t } = useI18n();
  return {
    home: t('Home'),
    shop: t('Shop'),
    schedule: t('Schedule'),
    packages: t('My packages'),
    bookings: t('My bookings'),
    orders: t('My orders'),
  };
}

function Counter({ value, max }) {
  const over = value > max;
  return <span style={{ color: over ? 'var(--red, #B91C1C)' : 'var(--t4)' }}>{value}/{max}</span>;
}

function AudiencePicker({ value, onChange, audiences, keys }) {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  const labels = useAudienceLabels();
  return (
    <fieldset style={{ border: 0, padding: 0, margin: '0 0 16px' }}>
      <legend style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)', marginBottom: 8 }}>{t('Who gets it')}</legend>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8 }}>
        {keys.map((key) => {
          const count = audiences?.[key] || { members: 0, devices: 0 };
          const selected = value === key;
          const [title, sub] = labels[key] || [key, ''];
          return (
            <label
              key={key}
              style={{
                display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer',
                padding: '10px 12px', borderRadius: 10,
                border: `1px solid ${selected ? 'var(--navy)' : 'var(--border)'}`,
                background: selected ? 'color-mix(in srgb, var(--navy) 6%, transparent)' : 'var(--surface, #fff)',
              }}
            >
              <input type="radio" name="audience" value={key} checked={selected} onChange={() => onChange(key)} style={{ marginTop: 3 }} />
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{title}</span>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--t3)' }}>{sub}</span>
                <span style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 11, color: count.members ? 'var(--t2)' : 'var(--t4)', marginTop: 4 }}>
                  <Users size={12} aria-hidden />
                  {t('{people} people · {phones} phones', { people: fmtNumber(count.members), phones: fmtNumber(count.devices) })}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function OpensPicker({ value, onChange, options }) {
  const { t } = useI18n();
  const labels = useOpensLabels();
  return (
    <div style={{ marginBottom: 16 }}>
      <div id="opens-label" style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)', marginBottom: 8 }}>{t('Tapping it opens')}</div>
      <div role="radiogroup" aria-labelledby="opens-label" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {options.map((key) => {
          const selected = value === key;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(key)}
              style={{
                fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: 999, cursor: 'pointer',
                border: `1px solid ${selected ? 'var(--navy)' : 'var(--border)'}`,
                background: selected ? 'var(--navy)' : 'transparent',
                color: selected ? '#fff' : 'var(--t2)',
              }}
            >
              {labels[key] || key}
            </button>
          );
        })}
      </div>
      <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 6 }}>{t('Shop and Schedule show only when the gym turned them on in the app.')}</div>
    </div>
  );
}

function History({ refreshKey }) {
  const { t, lang } = useI18n();
  const { fmtNumber } = useFormat();
  const audienceLabels = useAudienceLabels();
  const opensLabels = useOpensLabels();
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ notifications: [], pagination: null });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getAppNotifications({ page, limit: 10 })
      .then((res) => { if (alive) setData(res.data || { notifications: [] }); })
      .catch(() => { if (alive) toast.error(t('Could not load sent notifications')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [page, refreshKey, t]);

  const rows = data.notifications || [];
  const pg = data.pagination;
  return (
    <Card noPad>
      <div style={{ padding: '16px 18px 4px' }}>
        <CardHeader title={t('Sent notifications')} sub={t('The last notifications your gym sent')} />
      </div>
      {!loading && rows.length === 0 ? (
        <EmptyState icon={BellRing} message={t('Nothing sent yet')} sub={t('Notifications you send show up here.')} />
      ) : (
        <Table headers={[t('Sent'), t('Notification'), t('Who'), t('Reached'), t('By')]} loading={loading}>
          {rows.map((n) => (
            <tr key={n._id} style={{ borderTop: '1px solid var(--border)' }}>
              <td style={{ ...cell, whiteSpace: 'nowrap' }}>{fmtDateTime(n.createdAt, lang)}</td>
              <td style={{ ...cell, minWidth: 240, maxWidth: 360 }}>
                <NotificationCard compact title={n.en?.title} body={n.en?.body} nowLabel={fmtDate(n.createdAt, lang)} />
                {n.ar?.title && (
                  <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 6 }}>{t('Also in Arabic')}</div>
                )}
              </td>
              <td style={cell}>
                <div style={{ fontWeight: 600, color: 'var(--t1)' }}>{audienceLabels[n.audience]?.[0] || n.audience}</div>
                <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Opens {place}', { place: opensLabels[n.opens] || n.opens })}</div>
              </td>
              <td style={cell}>
                <StatusPill status={n.status} />
                <div style={{ fontSize: 11, color: 'var(--t3)', marginTop: 4 }}>
                  {t('{delivered} of {devices} phones', { delivered: fmtNumber(n.stats?.delivered || 0), devices: fmtNumber(n.stats?.devices || 0) })}
                </div>
                <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t('{people} people', { people: fmtNumber(n.stats?.members || 0) })}</div>
              </td>
              <td style={cell}>{n.sentByName || '—'}</td>
            </tr>
          ))}
        </Table>
      )}
      {pg && pg.totalPages > 1 && (
        <div style={{ padding: '8px 14px 14px' }}>
          <Pagination page={pg.page} totalPages={pg.totalPages} total={pg.total} pageSize={pg.limit} onPageChange={setPage} />
        </div>
      )}
    </Card>
  );
}

export default function AppNotifications() {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  usePageTitle(t('App notifications'));

  const [overview, setOverview] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState(EMPTY);
  const [writing, setWriting] = useState('en');
  const [audience, setAudience] = useState('all');
  const [opens, setOpens] = useState('home');
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);

  const loadOverview = useCallback(() => {
    getAppNotificationOverview()
      .then((res) => {
        setOverview(res.data);
        setLoadError('');
        // Another staff member's send (or one from before a reload) still sending or cooling down.
        const { latest, cooldownUntil: until, serverNow } = res.data || {};
        if (latest && (latest.status === 'sending' || until)) {
          trackSend({ notification: latest, cooldownUntil: toLocalTime(until, serverNow) });
        }
      })
      .catch((err) => setLoadError(err?.response?.data?.message || t('Could not load the app audience')));
  }, [t]);
  useEffect(() => { loadOverview(); }, [loadOverview]);

  const tracker = usePushTracker();
  const cooldownLeft = useCountdown(tracker?.cooldownUntil);
  const coolingDown = cooldownLeft > 0;
  // When the tracked send finishes, show its final numbers in the history.
  const trackedStatus = tracker?.notification?.status;
  useEffect(() => {
    if (trackedStatus && trackedStatus !== 'sending') setHistoryKey((k) => k + 1);
  }, [trackedStatus, tracker?.id]);

  const limits = { ...DEFAULT_LIMITS, ...(overview?.limits || {}) };
  const keys = overview?.audienceKeys || ['all', 'members', 'active', 'frozen', 'expired', 'guests'];
  const opensOptions = overview?.opens || ['home', 'shop', 'schedule', 'packages', 'bookings', 'orders'];
  const reach = overview?.audiences?.[audience] || { members: 0, devices: 0 };

  const set = (langKey, field) => (e) => setDraft((d) => ({ ...d, [langKey]: { ...d[langKey], [field]: e.target.value } }));
  const en = { title: draft.en.title.trim(), body: draft.en.body.trim() };
  const ar = { title: draft.ar.title.trim(), body: draft.ar.body.trim() };
  const arStarted = Boolean(ar.title || ar.body);

  const problem = useMemo(() => {
    if (!en.title || !en.body) return t('Write a title and a message.');
    if (en.title.length > limits.title || ar.title.length > limits.title) return t('Keep the title under {n} characters.', { n: limits.title });
    if (en.body.length > limits.body || ar.body.length > limits.body) return t('Keep the message under {n} characters.', { n: limits.body });
    if (arStarted && (!ar.title || !ar.body)) return t('The Arabic version needs both a title and a message, or leave both empty.');
    if (!reach.members) return t('No one in this group has an app login yet.');
    if (coolingDown) return t('Wait for the cooldown: one notification every {n} minutes.', { n: limits.cooldownMinutes });
    if (limits.usedToday >= limits.perDay) return t('Your gym can send up to {n} notifications a day. Try again tomorrow.', { n: limits.perDay });
    return '';
  }, [en.title, en.body, ar.title, ar.body, arStarted, limits.title, limits.body, limits.usedToday, limits.perDay, reach.members, coolingDown, limits.cooldownMinutes, t]);

  // The phone shows the version being written; Arabic falls back to English until written.
  const showArabic = writing === 'ar' && arStarted;
  const preview = showArabic ? ar : en;

  const onSend = async () => {
    setSending(true);
    try {
      const res = await sendAppNotification({ en, ar: arStarted ? ar : null, audience, opens });
      const n = res.data?.notification;
      trackSend({ notification: n, cooldownUntil: toLocalTime(res.data?.cooldownUntil, res.data?.serverNow) });
      toast.success(t('Sending to {devices} phones. Follow it in the tracker.', { devices: fmtNumber(n?.stats?.devices || 0) }));
      setDraft(EMPTY);
      setWriting('en');
      setConfirming(false);
      setHistoryKey((k) => k + 1);
      loadOverview();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Could not send the notification'));
      setConfirming(false);
      // Refused for the cooldown or the daily limit: refresh, so the tracker and button show why.
      loadOverview();
    } finally {
      setSending(false);
    }
  };

  const today = new Date();
  const previewLabels = {
    now: showArabic ? 'الآن' : 'now',
    placeholderTitle: t('Notification title'),
    placeholderBody: t('Your message shows here, as members will see it.'),
    date: today.toLocaleDateString(showArabic ? 'ar-EG' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' }),
    caption: showArabic ? t('Preview for phones using the app in Arabic') : t('Preview on a member\'s Android phone'),
  };

  return (
    <Layout>
      <PageHeader title={t('App notifications')} backTo="/management" backLabel={t('Management')} />
      <div className="page-wrap" style={{ paddingTop: 20, paddingBottom: 40 }}>
        <p style={{ fontSize: 13, color: 'var(--t3)', margin: '0 0 16px', display: 'flex', gap: 8, alignItems: 'center' }}>
          <BellRing size={16} aria-hidden />
          {t('Send a push notification to members\' phones: new classes, holiday hours, offers. It arrives like a message from the gym app.')}
        </p>

        {loadError && <Alert type="error">{loadError}</Alert>}
        {overview && !overview.configured && (
          <Alert type="warning">{t('Push notifications are not set up on the server yet. Ask Forma support to turn them on.')}</Alert>
        )}

        {!overview && !loadError ? (
          <div style={{ display: 'grid', placeItems: 'center', padding: 60 }}><Spinner /></div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 20, alignItems: 'start', marginBottom: 24 }}>
            <Card>
              <CardHeader title={t('Write the notification')} sub={t('Short and clear works best: phones cut long text.')} />
              <Tabs
                tabs={[{ id: 'en', label: t('English') }, { id: 'ar', label: t('Arabic (optional)') }]}
                active={writing}
                onChange={setWriting}
              />
              {writing === 'ar' && (
                <p style={{ fontSize: 12, color: 'var(--t3)', margin: '-8px 0 12px' }}>
                  {t('Phones using the app in Arabic get this version. Leave it empty to send English to everyone.')}
                </p>
              )}
              <div dir={writing === 'ar' ? 'rtl' : undefined}>
                <Input
                  label={t('Title')}
                  value={draft[writing].title}
                  onChange={set(writing, 'title')}
                  maxLength={limits.title + 20}
                  placeholder={writing === 'ar' ? 'حصص جديدة هذا الأسبوع' : t('New classes this week')}
                  hint={<Counter value={draft[writing].title.trim().length} max={limits.title} />}
                />
                <Textarea
                  label={t('Message')}
                  value={draft[writing].body}
                  onChange={set(writing, 'body')}
                  maxLength={limits.body + 40}
                  rows={4}
                  placeholder={writing === 'ar' ? 'يوجا كل اثنين الساعة ٧ مساءً. احجز مكانك من التطبيق.' : t('Yoga every Monday at 7pm. Book your place in the app.')}
                  hint={<Counter value={draft[writing].body.trim().length} max={limits.body} />}
                />
              </div>

              <AudiencePicker value={audience} onChange={setAudience} audiences={overview?.audiences} keys={keys} />
              <OpensPicker value={opens} onChange={setOpens} options={opensOptions} />

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 14 }}>
                <div style={{ fontSize: 12, color: problem ? 'var(--t3)' : 'var(--t2)', flex: '1 1 220px' }}>
                  {problem || t('Saved in the app\'s News for {people} people, and sent to {phones} phones.', { people: fmtNumber(reach.members), phones: fmtNumber(reach.devices) })}
                  <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 2 }}>
                    {t('{used} of {max} sent in the last 24 hours', { used: fmtNumber(limits.usedToday), max: fmtNumber(limits.perDay) })}
                  </div>
                </div>
                <Btn onClick={() => setConfirming(true)} disabled={Boolean(problem) || !overview?.configured || sending}>
                  {cooldownLeft > 0
                    ? t('Next send in {time}', { time: formatCountdown(cooldownLeft) })
                    : t('Send notification')}
                </Btn>
              </div>
            </Card>

            <div style={{ position: 'sticky', top: 16 }}>
              <PhonePreview title={preview.title} body={preview.body} rtl={showArabic} labels={previewLabels} />
              {writing === 'ar' && !arStarted && (
                <p style={{ fontSize: 11, color: 'var(--t4)', textAlign: 'center', marginTop: 6 }}>{t('Showing English until the Arabic version is written.')}</p>
              )}
            </div>
          </div>
        )}

        <History refreshKey={historyKey} />
      </div>

      <ConfirmDialog
        open={confirming}
        onClose={() => !sending && setConfirming(false)}
        onConfirm={onSend}
        loading={sending}
        title={t('Send this notification?')}
        message={t('"{title}" is saved in the app\'s News for {people} people and sent to {phones} phones right away. It cannot be taken back.', {
          title: en.title,
          people: fmtNumber(reach.members),
          phones: fmtNumber(reach.devices),
        })}
        confirmLabel={t('Send now')}
      />
    </Layout>
  );
}

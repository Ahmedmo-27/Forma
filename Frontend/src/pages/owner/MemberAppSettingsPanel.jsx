import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CheckCircle2, Lock } from 'lucide-react';
import { getMemberAppSettings, testMemberAppOnline, updateMemberAppSettings } from '../../api/endpoints';
import { Alert, Btn, Card, CardHeader, Input, Select, Spinner, Switch, Textarea } from '../../components/ui';
import { useI18n } from '../../i18n/useI18n';

const MODULE_ORDER = ['catalog', 'booking', 'purchases', 'requests', 'coaching', 'training'];
const TRAINING_PARTS = ['records', 'measurements', 'insights', 'ptPreview'];
// Format examples, not prose: the same in every language.
const IPA_EXAMPLE = 'yourgym@instapay';
const LINK_EXAMPLE = 'https://ipn.eg/S/...';
const SECRET_KEY_EXAMPLE = 'egy_sk_live_...';
const PUBLIC_KEY_EXAMPLE = 'egy_pk_live_...';
const INTEGRATION_EXAMPLE = '4567890';
const PROVIDER_NAMES = { paymob: 'Paymob', geidea: 'Geidea' };

function useLabels() {
  const { t } = useI18n();
  return {
    modules: {
      catalog: { label: t('Catalog'), hint: t('Members and guests see your packages, class schedule and drop-in prices') },
      booking: { label: t('Class booking'), hint: t('Members book places in scheduled classes') },
      purchases: { label: t('Purchases'), hint: t('Members buy or renew packages and drop-ins. Needs a payment mode') },
      requests: { label: t('Freeze and PT requests'), hint: t('Members ask for a freeze or a PT session; staff approve it') },
      coaching: { label: t('Coaching plans'), hint: t('PT members see their workout and nutrition plans, tick them off and log InBody results') },
      training: { label: t('My training'), hint: t('Every member logs their own workouts, with or without PT. Coaches see them only while the member has PT') },
    },
    training: {
      records: { label: t('Records and streaks'), hint: t('Best sets, weekly streak and visit milestones') },
      measurements: { label: t('Body measurements'), hint: t('Members log their weight and InBody results') },
      insights: { label: t('Automatic tips'), hint: t('For example: a lift that has not improved for 3 weeks') },
      ptPreview: { label: t('PT preview'), hint: t('Coach profiles, a sample plan and the "I\'m interested in PT" button') },
    },
    payments: {
      at_gym: t('Pay at the gym'),
      instapay: t('InstaPay / bank transfer'),
      online: t('Online card payment'),
    },
  };
}

/**
 * Owner settings for the member app and web portal: which modules members get,
 * guest sign-in, catalog and booking rules. Switches Forma did not grant are
 * locked; the server refuses them too.
 */
export default function MemberAppSettingsPanel({ isOwner }) {
  const { t } = useI18n();
  const labels = useLabels();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  // Secrets are write-only: typed here, sent once, never read back.
  const [secrets, setSecrets] = useState({ secretKey: '', hmacSecret: '', apiPassword: '' });

  const load = useCallback(async () => {
    try {
      const res = await getMemberAppSettings();
      setData(res.data);
      setForm(res.data.settings);
      setError('');
    } catch (err) {
      setError(err?.response?.data?.message || t('Could not load member app settings'));
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  if (error) {
    return (
      <Card>
        <Alert type="error">{error}</Alert>
        <Btn variant="outline" onClick={load}>{t('Try again')}</Btn>
      </Card>
    );
  }
  if (!data || !form) {
    return <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}><Spinner /></div>;
  }

  const entitled = data.entitlements || {};
  const set = (section, key, value) => setForm((prev) => ({ ...prev, [section]: { ...prev[section], [key]: value } }));
  const setAtGym = (key, value) => setForm((prev) => ({
    ...prev,
    payments: { ...prev.payments, atGym: { ...prev.payments?.atGym, [key]: value } },
  }));
  const atGymAllowed = Boolean(entitled.paymentModes?.at_gym);
  const setInstapay = (key, value) => setForm((prev) => ({
    ...prev,
    payments: { ...prev.payments, instapay: { ...prev.payments?.instapay, [key]: value } },
  }));
  const instapayAllowed = Boolean(entitled.paymentModes?.instapay);
  const instapay = form.payments?.instapay || {};
  const instapayHasDestination = Boolean(
    String(instapay.ipa || '').trim() || String(instapay.mobile || '').trim() || String(instapay.paymentLink || '').trim()
  );
  const onlineAllowed = Boolean(entitled.paymentModes?.online);
  const online = form.payments?.online || {};
  const provider = online.provider === 'geidea' ? 'geidea' : 'paymob';
  const providerName = PROVIDER_NAMES[provider];
  const paymob = online.paymob || {};
  const geidea = online.geidea || {};
  const setOnline = (key, value) => setForm((prev) => ({
    ...prev,
    payments: { ...prev.payments, online: { ...prev.payments?.online, [key]: value } },
  }));
  const setPaymob = (key, value) => setOnline('paymob', { ...paymob, [key]: value });
  const setGeidea = (key, value) => setOnline('geidea', { ...geidea, [key]: value });
  const integrationText = Array.isArray(paymob.integrationIds) ? paymob.integrationIds.join(', ') : String(paymob.integrationIds || '');
  const onlineKeysComplete = provider === 'geidea'
    ? Boolean(String(geidea.publicKey || '').trim() && (geidea.apiPasswordSet || secrets.apiPassword.trim()))
    : Boolean(
      (paymob.secretKeySet || secrets.secretKey.trim())
      && String(paymob.publicKey || '').trim()
      && (paymob.hmacSecretSet || secrets.hmacSecret.trim())
      && integrationText.trim()
    );
  const savedOnline = data.settings?.payments?.online || {};
  // Test only what is saved, for the provider that is saved.
  const savedKeysComplete = savedOnline.provider === provider && (provider === 'geidea'
    ? Boolean(savedOnline.geidea?.publicKey && savedOnline.geidea?.apiPasswordSet)
    : Boolean(
      savedOnline.paymob?.secretKeySet && savedOnline.paymob?.publicKey && savedOnline.paymob?.hmacSecretSet
      && (savedOnline.paymob?.integrationIds || []).length
    ));

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        modules: Object.fromEntries(MODULE_ORDER.map((m) => [m, Boolean(form.modules[m])])),
        training: Object.fromEntries([...TRAINING_PARTS, 'ownCoachOnly'].map((p) => [p, Boolean(form.training?.[p])])),
        guests: { enabled: Boolean(form.guests.enabled) },
        catalog: {
          showPrices: Boolean(form.catalog.showPrices),
          contactWhatsapp: String(form.catalog.contactWhatsapp || '').trim(),
        },
        booking: {
          windowDays: Number(form.booking.windowDays),
          cancelCutoffHours: Number(form.booking.cancelCutoffHours),
          maxActiveBookings: Number(form.booking.maxActiveBookings),
          ptCancelCutoffHours: Number(form.booking.ptCancelCutoffHours ?? 12),
          ptPriorityDays: Number(form.booking.ptPriorityDays ?? 2),
        },
        payments: {
          atGym: {
            enabled: Boolean(entitled.paymentModes?.at_gym && form.payments?.atGym?.enabled),
            holdHours: Number(form.payments?.atGym?.holdHours) || 48,
          },
          instapay: {
            enabled: Boolean(instapayAllowed && instapay.enabled),
            ipa: String(instapay.ipa || '').trim(),
            mobile: String(instapay.mobile || '').trim(),
            accountName: String(instapay.accountName || '').trim(),
            paymentLink: String(instapay.paymentLink || '').trim(),
            instructions: String(instapay.instructions || '').trim(),
            proofWithinHours: Number(instapay.proofWithinHours) || 24,
          },
          online: {
            enabled: Boolean(onlineAllowed && online.enabled),
            provider,
            ...(provider === 'geidea'
              ? {
                geidea: {
                  publicKey: String(geidea.publicKey || '').trim(),
                  ...(secrets.apiPassword.trim() ? { apiPassword: secrets.apiPassword.trim() } : {}),
                },
              }
              : {
                paymob: {
                  publicKey: String(paymob.publicKey || '').trim(),
                  integrationIds: integrationText.split(/[\s,]+/).filter(Boolean),
                  ...(secrets.secretKey.trim() ? { secretKey: secrets.secretKey.trim() } : {}),
                  ...(secrets.hmacSecret.trim() ? { hmacSecret: secrets.hmacSecret.trim() } : {}),
                },
              }),
          },
        },
      };
      const res = await updateMemberAppSettings(body);
      setData(res.data);
      setForm(res.data.settings);
      setSecrets({ secretKey: '', hmacSecret: '', apiPassword: '' });
      toast.success(t('Member app settings saved'));
    } catch (err) {
      if (!err?.normalized) toast.error(err?.response?.data?.message || t('Could not save member app settings'));
    } finally {
      setSaving(false);
    }
  };

  const testOnline = async () => {
    setTesting(true);
    try {
      const res = await testMemberAppOnline();
      setData(res.data);
      setForm((prev) => ({ ...prev, payments: { ...prev.payments, online: { ...prev.payments?.online, verifiedAt: res.data.settings.payments.online.verifiedAt, verifiedMode: res.data.settings.payments.online.verifiedMode } } }));
      toast.success(res.data.mode === 'test'
        ? t('{provider} accepted your keys. They are test keys: no real money will be taken.', { provider: providerName })
        : t('{provider} accepted your keys.', { provider: providerName }));
    } catch (err) {
      if (!err?.normalized) toast.error(err?.response?.data?.message || t('{provider} did not accept your keys.', { provider: providerName }));
    } finally {
      setTesting(false);
    }
  };

  const lockedHint = t('Not in your plan. Ask Forma to add it.');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {!entitled.mobileApp && (
        <Alert type="info">
          {t('Your members use the web member portal. The Forma mobile app is not in your plan yet; these settings apply to both once it is.')}
        </Alert>
      )}

      <Card>
        <CardHeader title={t('What members can do')} sub={t('Switch on only what you want members to see in the app and portal')} />
        <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
          {MODULE_ORDER.map((m) => {
            const allowed = Boolean(entitled.modules?.[m]);
            return (
              <div key={m} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ flex: 1 }}>
                  <Switch
                    label={labels.modules[m].label}
                    hint={allowed ? labels.modules[m].hint : lockedHint}
                    checked={allowed && Boolean(form.modules[m])}
                    disabled={!isOwner || !allowed}
                    onChange={(v) => set('modules', m, v)}
                  />
                </div>
                {!allowed && <Lock size={14} aria-label={lockedHint} style={{ color: 'var(--t4)' }} />}
              </div>
            );
          })}
        </div>
        {entitled.modules?.training && form.modules.training && (
          <div role="group" aria-label={labels.modules.training.label} style={{ display: 'grid', gap: 10, marginTop: 12, marginInlineStart: 12, paddingInlineStart: 12, borderInlineStart: '2px solid var(--border)' }}>
            {TRAINING_PARTS.map((p) => (
              <Switch
                key={p}
                label={labels.training[p].label}
                hint={labels.training[p].hint}
                checked={Boolean(form.training?.[p])}
                disabled={!isOwner}
                onChange={(v) => set('training', p, v)}
              />
            ))}
            {form.training?.ptPreview && (
              <Select
                label={t('Coaches members see')}
                hint={t('With the second choice, a member with no linked coach sees that the gym will choose one')}
                value={form.training?.ownCoachOnly ? 'own' : 'all'}
                disabled={!isOwner}
                onChange={(e) => set('training', 'ownCoachOnly', e.target.value === 'own')}
              >
                <option value="all">{t('All coaches')}</option>
                <option value="own">{t('Only the coach they are linked to')}</option>
              </Select>
            )}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title={t('Payment modes')} sub={t('How members pay for what they order in the app')} />
        <div style={{ display: 'grid', gap: 12, marginTop: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 1 }}>
              <Switch
                label={labels.payments.at_gym}
                hint={atGymAllowed
                  ? t('Members order a package or book a class drop-in in the app, then pay at reception. Reception sees the order in the App inbox.')
                  : lockedHint}
                checked={atGymAllowed && Boolean(form.payments?.atGym?.enabled)}
                disabled={!isOwner || !atGymAllowed}
                onChange={(v) => setAtGym('enabled', v)}
              />
            </div>
            {!atGymAllowed && <Lock size={14} aria-label={lockedHint} style={{ color: 'var(--t4)' }} />}
          </div>
          {atGymAllowed && form.payments?.atGym?.enabled && (
            <div style={{ maxWidth: 260 }}>
              <Input
                type="number" min={1} max={336}
                label={t('Hold a package order for (hours)')}
                hint={t('Unpaid orders are cancelled after this. Class drop-ins are held until the class ends.')}
                value={form.payments?.atGym?.holdHours ?? 48}
                disabled={!isOwner}
                onChange={(e) => setAtGym('holdHours', e.target.value)}
              />
            </div>
          )}
        </div>
        <div style={{ display: 'grid', gap: 12, marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 1 }}>
              <Switch
                label={labels.payments.instapay}
                hint={instapayAllowed
                  ? t('Members transfer to you by InstaPay and upload a screenshot. Staff check it in the App inbox, then add the package.')
                  : lockedHint}
                checked={instapayAllowed && Boolean(instapay.enabled)}
                disabled={!isOwner || !instapayAllowed}
                onChange={(v) => setInstapay('enabled', v)}
              />
            </div>
            {!instapayAllowed && <Lock size={14} aria-label={lockedHint} style={{ color: 'var(--t4)' }} />}
          </div>
          {instapayAllowed && instapay.enabled && (
            <div style={{ display: 'grid', gap: 12 }}>
              {!instapayHasDestination && (
                <Alert type="warning">{t('Add at least one of: InstaPay address, mobile number or payment link.')}</Alert>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                <Input
                  label={t('InstaPay address')}
                  placeholder={IPA_EXAMPLE}
                  value={instapay.ipa || ''}
                  maxLength={80}
                  dir="ltr"
                  disabled={!isOwner}
                  onChange={(e) => setInstapay('ipa', e.target.value)}
                />
                <Input
                  label={t('Mobile number or wallet')}
                  value={instapay.mobile || ''}
                  maxLength={20}
                  inputMode="tel"
                  dir="ltr"
                  disabled={!isOwner}
                  onChange={(e) => setInstapay('mobile', e.target.value)}
                />
                <Input
                  label={t('Account name')}
                  hint={t('The name members see in InstaPay before they confirm')}
                  value={instapay.accountName || ''}
                  maxLength={80}
                  disabled={!isOwner}
                  onChange={(e) => setInstapay('accountName', e.target.value)}
                />
                <Input
                  label={t('InstaPay payment link')}
                  hint={t("Optional. Opens InstaPay on the member's phone.")}
                  placeholder={LINK_EXAMPLE}
                  value={instapay.paymentLink || ''}
                  maxLength={300}
                  dir="ltr"
                  disabled={!isOwner}
                  onChange={(e) => setInstapay('paymentLink', e.target.value)}
                />
              </div>
              <Textarea
                label={t('Instructions for members')}
                hint={t('Optional. Shown with the payment details.')}
                value={instapay.instructions || ''}
                maxLength={500}
                rows={3}
                disabled={!isOwner}
                onChange={(e) => setInstapay('instructions', e.target.value)}
              />
              <div style={{ maxWidth: 260 }}>
                <Input
                  type="number" min={1} max={168}
                  label={t('Time to upload the screenshot (hours)')}
                  hint={t('Orders without a screenshot by then are cancelled.')}
                  value={instapay.proofWithinHours ?? 24}
                  disabled={!isOwner}
                  onChange={(e) => setInstapay('proofWithinHours', e.target.value)}
                />
              </div>
            </div>
          )}
        </div>
        <div style={{ display: 'grid', gap: 12, marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 1 }}>
              <Switch
                label={labels.payments.online}
                hint={onlineAllowed
                  ? t('Members pay by card in the app, into your own {provider} account. The package starts by itself; a class booking is confirmed.', { provider: providerName })
                  : lockedHint}
                checked={onlineAllowed && Boolean(online.enabled)}
                disabled={!isOwner || !onlineAllowed}
                onChange={(v) => setOnline('enabled', v)}
              />
            </div>
            {!onlineAllowed && <Lock size={14} aria-label={lockedHint} style={{ color: 'var(--t4)' }} />}
          </div>
          {onlineAllowed && (online.enabled || savedKeysComplete) && (
            <div style={{ display: 'grid', gap: 12 }}>
              <div style={{ maxWidth: 260 }}>
                <Select
                  label={t('Payment provider')}
                  value={provider}
                  disabled={!isOwner}
                  onChange={(e) => setOnline('provider', e.target.value)}
                >
                  <option value="paymob">Paymob</option>
                  <option value="geidea">Geidea</option>
                </Select>
              </div>
              <p style={{ fontSize: 13, color: 'var(--t3)', margin: 0 }}>
                {provider === 'geidea'
                  ? t('Copy these from your Geidea merchant portal: Payment Gateway, then Gateway Settings.')
                  : t('Copy these from your Paymob dashboard: Settings for the keys and HMAC, Payment Integrations for the card integration ID.')}
              </p>
              {online.enabled && !onlineKeysComplete && (
                <Alert type="warning">
                  {provider === 'geidea'
                    ? t('Add your Geidea public key and API password before members can pay by card.')
                    : t('Add all four Paymob details before members can pay by card.')}
                </Alert>
              )}
              {provider === 'geidea' ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
                <Input
                  label={t('Merchant public key')}
                  value={geidea.publicKey || ''}
                  maxLength={200}
                  dir="ltr"
                  disabled={!isOwner}
                  onChange={(e) => setGeidea('publicKey', e.target.value)}
                />
                <Input
                  type="password"
                  autoComplete="off"
                  label={t('API password')}
                  hint={geidea.apiPasswordSet
                    ? t('Saved ({hint}). Type a new one to replace it.', { hint: geidea.apiPasswordHint || '' })
                    : t('Also proves that payment messages really come from Geidea.')}
                  placeholder={geidea.apiPasswordSet ? '••••••••' : ''}
                  value={secrets.apiPassword}
                  maxLength={400}
                  dir="ltr"
                  disabled={!isOwner}
                  onChange={(e) => setSecrets((prev) => ({ ...prev, apiPassword: e.target.value }))}
                />
              </div>
              ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
                <Input
                  type="password"
                  autoComplete="off"
                  label={t('Secret key')}
                  hint={paymob.secretKeySet ? t('Saved ({hint}). Type a new one to replace it.', { hint: paymob.secretKeyHint || '' }) : undefined}
                  placeholder={paymob.secretKeySet ? '••••••••' : SECRET_KEY_EXAMPLE}
                  value={secrets.secretKey}
                  maxLength={400}
                  dir="ltr"
                  disabled={!isOwner}
                  onChange={(e) => setSecrets((prev) => ({ ...prev, secretKey: e.target.value }))}
                />
                <Input
                  label={t('Public key')}
                  placeholder={PUBLIC_KEY_EXAMPLE}
                  value={paymob.publicKey || ''}
                  maxLength={200}
                  dir="ltr"
                  disabled={!isOwner}
                  onChange={(e) => setPaymob('publicKey', e.target.value)}
                />
                <Input
                  type="password"
                  autoComplete="off"
                  label={t('HMAC secret')}
                  hint={paymob.hmacSecretSet ? t('Saved. Type a new one to replace it.') : t('Proves that payment messages really come from Paymob.')}
                  placeholder={paymob.hmacSecretSet ? '••••••••' : ''}
                  value={secrets.hmacSecret}
                  maxLength={200}
                  dir="ltr"
                  disabled={!isOwner}
                  onChange={(e) => setSecrets((prev) => ({ ...prev, hmacSecret: e.target.value }))}
                />
                <Input
                  label={t('Card integration ID')}
                  hint={t('Several? Separate them with commas.')}
                  placeholder={INTEGRATION_EXAMPLE}
                  value={integrationText}
                  inputMode="numeric"
                  dir="ltr"
                  disabled={!isOwner}
                  onChange={(e) => setPaymob('integrationIds', e.target.value)}
                />
              </div>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                {isOwner && (
                  <Btn variant="outline" onClick={testOnline} disabled={testing || !savedKeysComplete}>
                    {testing ? t('Checking…') : t('Test connection')}
                  </Btn>
                )}
                {!savedKeysComplete && (
                  <span style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Save your keys, then test them.')}</span>
                )}
                {savedKeysComplete && online.verifiedAt && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--success, #15803d)' }}>
                    <CheckCircle2 size={14} aria-hidden />
                    {online.verifiedMode === 'test'
                      ? t('Working, with test keys (no real money)')
                      : t('Working')}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
        <p style={{ fontSize: 12, color: 'var(--t4)', margin: '12px 0 0' }}>
          {t('Without any payment mode, members see prices with a "visit reception" message and cannot buy in the app.')}
        </p>
      </Card>

      <Card>
        <CardHeader title={t('Guests')} sub={t('People in your system who have not subscribed yet')} />
        <Switch
          label={t('Let guests sign in')}
          hint={t('Guests sign in with their system ID, like {example}. Send them a login from their profile.', { example: 'gym.g512' })}
          checked={Boolean(form.guests.enabled)}
          disabled={!isOwner}
          onChange={(v) => set('guests', 'enabled', v)}
        />
      </Card>

      <Card>
        <CardHeader title={t('Catalog and contact')} />
        <div style={{ display: 'grid', gap: 12 }}>
          <Switch
            label={t('Show prices')}
            hint={t('Turn off to show packages without prices')}
            checked={Boolean(form.catalog.showPrices)}
            disabled={!isOwner}
            onChange={(v) => set('catalog', 'showPrices', v)}
          />
          <Input
            label={t('WhatsApp number for members')}
            hint={t('Shown as a "Message the gym" button. Leave empty to hide it.')}
            value={form.catalog.contactWhatsapp || ''}
            maxLength={30}
            inputMode="tel"
            dir="ltr"
            disabled={!isOwner}
            onChange={(e) => set('catalog', 'contactWhatsapp', e.target.value)}
          />
        </div>
      </Card>

      <Card>
        <CardHeader title={t('Booking rules')} sub={t('Used once class booking is on')} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
          <Input
            type="number" min={1} max={60}
            label={t('Book up to (days ahead)')}
            value={form.booking.windowDays}
            disabled={!isOwner}
            onChange={(e) => set('booking', 'windowDays', e.target.value)}
          />
          <Input
            type="number" min={0} max={72}
            label={t('Cancel up to (hours before)')}
            value={form.booking.cancelCutoffHours}
            disabled={!isOwner}
            onChange={(e) => set('booking', 'cancelCutoffHours', e.target.value)}
          />
          <Input
            type="number" min={1} max={50}
            label={t('Active bookings per member')}
            value={form.booking.maxActiveBookings}
            disabled={!isOwner}
            onChange={(e) => set('booking', 'maxActiveBookings', e.target.value)}
          />
          <Input
            type="number" min={0} max={14}
            label={t('PT clients book classes earlier (days)')}
            hint={t('Members with active PT can book classes this many days before others. 0 turns it off.')}
            value={form.booking.ptPriorityDays ?? 2}
            disabled={!isOwner}
            onChange={(e) => set('booking', 'ptPriorityDays', e.target.value)}
          />
          <Input
            type="number" min={0} max={72}
            label={t('PT sessions: cancel up to (hours before)')}
            hint={t('After this, the member asks their coach, who decides whether the session is used.')}
            value={form.booking.ptCancelCutoffHours ?? 12}
            disabled={!isOwner}
            onChange={(e) => set('booking', 'ptCancelCutoffHours', e.target.value)}
          />
        </div>
      </Card>

      {isOwner && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Btn onClick={save} disabled={saving}>{saving ? t('Saving…') : t('Save member app settings')}</Btn>
        </div>
      )}
    </div>
  );
}

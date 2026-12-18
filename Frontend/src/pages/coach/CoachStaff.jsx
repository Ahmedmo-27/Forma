import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import Layout from '../../components/Layout';
import { PageHeader, Card, Input, PasswordInput, Btn, Spinner } from '../../components/ui';
import LocationAccessEditor from '../../components/LocationAccessEditor';
import StaffIdentityRequestModal from '../../components/StaffIdentityRequestModal';
import { createStaffUser, createStaffIdentityRequest, listLocations } from '../../api/endpoints';
import { isValidEmail, isValidPhone, getPasswordStrengthError } from '../../lib/validation';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import { useLocationScope, ALL_LOCATIONS } from '../../context/LocationContext';
import { useI18n } from '../../i18n/useI18n';
import UsernameField, { validateUsernameClient } from '../../components/UsernameField';

const INIT = {
  name: '',
  email: '',
  username: '',
  mobile_number: '',
  password: '',
  role: 'Coach',
  canAccessAllLocations: false,
  allowedLocationIds: [],
};

export default function CoachStaff() {
  const { t } = useI18n();
  usePageTitle(t('Manage Coaches'));
  const { user } = useAuth();
  const { hasFeature, tenant } = useTenant() || {};
  const { selectedLocationId, singleLocation } = useLocationScope();
  const canSetLocations = ['Owner', 'General Manager'].includes(user?.role)
    && Boolean(hasFeature?.('multi_branches'))
    && !singleLocation;
  const deskBranch =
    selectedLocationId && selectedLocationId !== ALL_LOCATIONS
      ? String(selectedLocationId)
      : '';

  const [form, setForm] = useState(() => ({
    ...INIT,
    allowedLocationIds: deskBranch ? [deskBranch] : [],
  }));
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [locations, setLocations] = useState([]);
  const [usernameStatus, setUsernameStatus] = useState('idle');
  const [crossTenant, setCrossTenant] = useState(null);
  const [requesting, setRequesting] = useState(false);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  useEffect(() => {
    if (!canSetLocations) return undefined;
    let cancelled = false;
    listLocations()
      .then((res) => {
        if (!cancelled) setLocations(res.data?.locations || []);
      })
      .catch(() => {
        if (!cancelled) setLocations([]);
      });
    return () => { cancelled = true; };
  }, [canSetLocations]);

  useEffect(() => {
    if (!canSetLocations || !deskBranch) return;
    setForm((f) => {
      if (f.canAccessAllLocations) return f;
      if ((f.allowedLocationIds || []).length > 1) return f;
      if ((f.allowedLocationIds || [])[0] === deskBranch) return f;
      return { ...f, allowedLocationIds: [deskBranch] };
    });
  }, [canSetLocations, deskBranch]);

  const validate = () => {
    const e = {};
    const nameTrim = form.name.trim();
    const emailTrim = form.email.trim();
    const mobileTrim = form.mobile_number.trim();

    if (!nameTrim) {
      e.name = t('Name is required');
    } else if (nameTrim.length > 120) {
      e.name = t('Name must not exceed 120 characters');
    }

    if (!emailTrim) {
      e.email = t('Email is required');
    } else if (!isValidEmail(emailTrim)) {
      e.email = t('Enter a valid email address');
    }

    if (!mobileTrim) {
      e.mobile_number = t('Mobile number is required');
    } else if (!isValidPhone(mobileTrim)) {
      e.mobile_number = t('Enter a valid mobile phone number (5–40 characters)');
    }

    if (form.password) {
      const passwordError = getPasswordStrengthError(form.password, t);
      if (passwordError) e.password = passwordError;
    }

    const usernameError = validateUsernameClient(form.username, t);
    if (usernameError) e.username = usernameError;
    else if (form.username.trim() && (usernameStatus === 'taken' || usernameStatus === 'checking')) {
      e.username = usernameStatus === 'taken'
        ? t('This username is already taken')
        : t('Checking availability…');
    }

    if (
      canSetLocations
      && !form.canAccessAllLocations
      && !(form.allowedLocationIds || []).length
    ) {
      e.allowedLocationIds = t('Select at least one branch, or enable all locations');
    }

    setErrors(e);
    return !Object.keys(e).length;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setLoading(true);
    const payload = {
      name: form.name.trim(),
      email: form.email.trim(),
      mobile_number: form.mobile_number.trim(),
      role: 'Coach',
    };
    if (form.password) payload.password = form.password;
    if (form.username.trim()) payload.username = form.username.trim().toLowerCase();
    if (canSetLocations) {
      payload.canAccessAllLocations = Boolean(form.canAccessAllLocations);
      payload.allowedLocationIds = form.canAccessAllLocations
        ? []
        : (form.allowedLocationIds || []);
    }
    try {
      const res = await createStaffUser(payload);
      const username = res?.data?.user?.username;
      const mail = res?.data?.mail;
      if (res?.data?.invite) {
        if (mail?.sent) {
          toast.success(
            `${t('Coach account created!')}${username ? ` ${t('Username')}: ${username}` : ''} ${t('Invite email sent.')}`
          );
        } else {
          toast.success(
            `${t('Coach account created!')}${username ? ` ${t('Username')}: ${username}` : ''}`
          );
          toast(
            mail?.skipped
              ? t('Invite created, but email was not sent (mail not configured).')
              : t('Invite created, but the email failed to send. Open their profile to resend the invite or set a password.')
          );
        }
      } else {
        toast.success(
          `${t('Coach account created!')}${username ? ` ${t('Username')}: ${username}` : ''}`
        );
      }
      setForm({
        ...INIT,
        allowedLocationIds: deskBranch ? [deskBranch] : [],
      });
      setErrors({});
    } catch (err) {
      const code = err.response?.data?.code || err.normalized?.code;
      if (code === 'STAFF_EXISTS_OTHER_TENANT' && err.response?.data?.existing?.userId) {
        setCrossTenant({
          existing: err.response.data.existing,
          payload,
        });
        return;
      }
      toast.error(err.response?.data?.message || t('Failed to create account.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestAccess = async (preferredDecision) => {
    if (!crossTenant?.existing?.userId) return false;
    setRequesting(true);
    try {
      await createStaffIdentityRequest({
        sourceUserId: crossTenant.existing.userId,
        name: crossTenant.payload.name,
        email: crossTenant.payload.email,
        mobile_number: crossTenant.payload.mobile_number,
        role: crossTenant.payload.role || 'Coach',
        canAccessAllLocations: crossTenant.payload.canAccessAllLocations,
        allowedLocationIds: crossTenant.payload.allowedLocationIds,
        preferredDecision,
      });
      setForm({
        ...INIT,
        allowedLocationIds: deskBranch ? [deskBranch] : [],
      });
      return true;
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to send request.'));
      return false;
    } finally {
      setRequesting(false);
    }
  };

  return (
    <Layout>
      <PageHeader
        walkthrough="coach-staff-header"
        title={t('Create Coach Account')}
        backTo="/management"
        backLabel={t('Management')}
      />

      <StaffIdentityRequestModal
        open={Boolean(crossTenant)}
        onClose={() => !requesting && setCrossTenant(null)}
        loading={requesting}
        existing={crossTenant?.existing}
        requestingGymName={tenant?.name || tenant?.slug}
        onSubmit={handleRequestAccess}
      />

      <div className="page-wrap" data-walkthrough="coach-staff-board" style={{ paddingTop: 20, paddingBottom: 32, maxWidth: 480 }}>
        <Card>
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Input
              label={t('Full Name *')}
              value={form.name}
              onChange={e => set('name', e.target.value)}
              error={errors.name}
            />
            <Input
              label={t('Email *')}
              type="email"
              value={form.email}
              onChange={e => set('email', e.target.value)}
              error={errors.email}
            />
            <UsernameField
              value={form.username}
              onChange={(v) => set('username', v)}
              error={errors.username}
              onAvailabilityChange={setUsernameStatus}
            />
            <Input
              label={t('Mobile Number *')}
              value={form.mobile_number}
              onChange={e => set('mobile_number', e.target.value)}
              error={errors.mobile_number}
              placeholder={t('e.g. 01012345678')}
            />
            <PasswordInput
              label={t('Password')}
              value={form.password}
              onChange={e => set('password', e.target.value)}
              error={errors.password}
              hint={t('Leave blank to email an invite so they set their own password.')}
              autoComplete="new-password"
            />

            {canSetLocations && (
              <LocationAccessEditor
                embedded
                title={t('Branch viewing access')}
                description={t('Choose whether this coach can view data for all branches or only selected ones.')}
                locations={locations}
                canAccessAll={Boolean(form.canAccessAllLocations)}
                onCanAccessAllChange={(checked) => setForm((f) => ({
                  ...f,
                  canAccessAllLocations: checked,
                  allowedLocationIds: checked ? [] : f.allowedLocationIds,
                }))}
                selectedIds={form.allowedLocationIds}
                onToggleId={(id, checked) => setForm((f) => {
                  const setIds = new Set(f.allowedLocationIds || []);
                  if (checked) setIds.add(id);
                  else setIds.delete(id);
                  return { ...f, canAccessAllLocations: false, allowedLocationIds: [...setIds] };
                })}
                error={errors.allowedLocationIds}
              />
            )}

            <div style={{ paddingTop: 4 }}>
              <Btn type="submit" disabled={loading}>
                {loading ? <Spinner size="sm" /> : t('Create Coach Account')}
              </Btn>
            </div>
          </form>
        </Card>
      </div>
    </Layout>
  );
}

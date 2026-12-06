import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import usePageTitle from '../../hooks/usePageTitle';
import { Alert, Btn, Input, PasswordInput } from '../../components/ui';
import LanguageSwitch from '../../components/LanguageSwitch';
import { useI18n } from '../../i18n/useI18n';
import { memberLogin, memberApiError } from '../../api/memberPortal';

const USERNAME_RE = /^[a-z0-9][a-z0-9._-]*\.\d+$/i;

export default function MemberLogin() {
  const { t } = useI18n();
  usePageTitle(t('Member sign in'));
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [username, setUsername] = useState(params.get('u') || '');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    const cleanUser = username.trim();
    if (!cleanUser) next.username = t('Username is required');
    else if (!USERNAME_RE.test(cleanUser)) next.username = t('Use the username from your WhatsApp message, like gym.1024');
    if (!password) next.password = t('Password is required');
    setErrors(next);
    if (Object.keys(next).length) return;

    setLoading(true);
    try {
      const data = await memberLogin(cleanUser, password);
      navigate(data?.mustChangePassword ? '/member?tab=account' : '/member', { replace: true });
    } catch (err) {
      const status = err?.response?.status;
      setErrors({
        form: status === 401
          ? t('Wrong username or password')
          : memberApiError(err, t('Could not sign in. Please try again.')),
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--bg, #FCF3E2)', padding: 16,
    }}>
      <div style={{
        width: '100%', maxWidth: 400, background: '#FFFFFF', border: '1px solid #E6DCC8',
        borderRadius: 20, boxShadow: '0 4px 24px rgba(0,0,0,0.07)',
        padding: 'clamp(24px, 6vw, 40px) clamp(18px, 5vw, 32px)',
      }}>
        <LanguageSwitch tone="light" showLabel={false} style={{ justifyContent: 'flex-end', marginBottom: 12 }} />
        <h1 style={{ fontSize: 22, fontWeight: 700, color: '#142843', margin: '0 0 4px' }}>
          {t('Member sign in')}
        </h1>
        <p style={{ fontSize: 14, color: '#6B7280', margin: '0 0 24px' }}>
          {t('Use the username and password your gym sent you on WhatsApp.')}
        </p>

        <form onSubmit={submit} noValidate>
          {errors.form && <Alert type="error">{errors.form}</Alert>}
          <Input
            label={t('Username')}
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={t('gym.1024')}
            error={errors.username}
            onChange={(e) => { setUsername(e.target.value); setErrors({}); }}
          />
          <PasswordInput
            label={t('Password')}
            value={password}
            autoComplete="current-password"
            error={errors.password}
            onChange={(e) => { setPassword(e.target.value); setErrors({}); }}
          />
          <div style={{ marginTop: 8 }}>
            <Btn type="submit" fullWidth disabled={loading}>
              {loading ? t('Signing in…') : t('Sign in')}
            </Btn>
          </div>
        </form>

        <p style={{ fontSize: 12, color: '#6B7280', marginTop: 20, textAlign: 'center' }}>
          {t('Forgot your password? Ask the gym reception to send a new one.')}
        </p>
        <p style={{ fontSize: 12, marginTop: 8, textAlign: 'center' }}>
          <Link to="/login" style={{ color: '#142843' }}>{t('Staff sign in')}</Link>
        </p>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { setupPassword } from '../api/endpoints';
import usePageTitle from '../hooks/usePageTitle';
import { Spinner } from '../components/ui';
import { useI18n } from '../i18n/useI18n';
import { getPasswordStrengthError, PASSWORD_REQUIREMENTS_HINT } from '../lib/validation';

export function AuthPasswordField({ label, value, onChange, placeholder, autoComplete }) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <label style={labelStyle}>
      {label}
      <div style={{ position: 'relative' }}>
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          placeholder={placeholder}
          style={{ ...inputStyle, paddingInlineEnd: 44 }}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={t(visible ? 'Hide password' : 'Show password')}
          style={toggleStyle}
        >
          {visible ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
        </button>
      </div>
    </label>
  );
}

export default function SetupPassword() {
  const { t } = useI18n();
  usePageTitle(t('Set password'));
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') || '';
  const email = params.get('email') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (ev) => {
    ev.preventDefault();
    if (!token) {
      setError(t('This link is missing its code. Ask your manager to resend your invite, or use Forgot password on the sign-in page.'));
      return;
    }
    const passwordError = getPasswordStrengthError(password, t);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirm) {
      setError(t('Passwords do not match.'));
      return;
    }
    setLoading(true);
    setError('');
    try {
      await setupPassword(token, password);
      navigate('/login', { replace: true, state: { passwordSet: true } });
    } catch (err) {
      setError(err.response?.data?.error?.message || err.response?.data?.message || t('Could not set your password.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCard
      title={t('Set your password')}
      subtitle={email ? <>{t('Account:')} <bdi dir="ltr">{email}</bdi></> : t('Choose a password for your gym workspace.')}
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {error && <p style={{ margin: 0, fontSize: 13, color: '#DC2626' }}>{error}</p>}
        <AuthPasswordField
          label={t('New password')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          placeholder={t(PASSWORD_REQUIREMENTS_HINT)}
        />
        <AuthPasswordField
          label={t('Confirm password')}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
        />
        <button type="submit" disabled={loading} style={buttonStyle(loading)}>
          {loading ? <Spinner size="sm" /> : t('Save password')}
        </button>
        <Link to="/login" style={{ fontSize: 13, color: '#142843', fontWeight: 600, textAlign: 'center' }}>
          {t('Back to sign in')}
        </Link>
      </form>
    </AuthCard>
  );
}

export function AuthCard({ title, subtitle, children }) {
  return (
    <div style={{
      minHeight: '100svh',
      background: '#142843',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '24px 16px',
      fontFamily: "'Inter','Segoe UI',system-ui,sans-serif",
    }}>
      <div style={{
        width: '100%',
        maxWidth: 460,
        background: '#FCF3E2',
        border: '1px solid #E6DCC8',
        borderRadius: 20,
        boxShadow: '0 4px 24px rgba(0,0,0,0.07)',
        padding: 'clamp(28px, 6vw, 40px) clamp(18px, 5vw, 36px)',
      }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, color: '#142843', margin: '0 0 6px' }}>{title}</h1>
        <p style={{ fontSize: 14, color: '#6B7280', margin: '0 0 24px' }}>{subtitle}</p>
        {children}
      </div>
    </div>
  );
}

const labelStyle = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600, color: '#374151' };
const inputStyle = {
  width: '100%',
  height: 44,
  borderRadius: 10,
  border: '1px solid #E6DCC8',
  background: '#FFFFFF',
  padding: '0 12px',
  fontSize: 14,
  boxSizing: 'border-box',
};
const toggleStyle = {
  position: 'absolute',
  insetInlineEnd: 2,
  top: '50%',
  transform: 'translateY(-50%)',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  color: '#9CA3AF',
  width: 44,
  height: 44,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
};
export function buttonStyle(loading) {
  return {
    height: 46,
    border: 'none',
    borderRadius: 10,
    background: loading ? 'rgba(20,40,67,0.45)' : '#142843',
    color: '#FCF3E2',
    fontWeight: 700,
    cursor: loading ? 'not-allowed' : 'pointer',
  };
}

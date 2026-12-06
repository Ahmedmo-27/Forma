import { useState } from 'react';
import { changeMyPassword } from '../api/endpoints';
import usePageTitle from '../hooks/usePageTitle';
import { Spinner } from '../components/ui';
import { useI18n } from '../i18n/useI18n';
import { useAuth } from '../context/AuthContext';
import { getPasswordStrengthError, PASSWORD_REQUIREMENTS_HINT } from '../lib/validation';
import { AuthCard, AuthPasswordField, buttonStyle } from './SetupPassword';

/**
 * Shown in place of every signed-in page after a manager set this person's
 * password: they must replace it with one only they know before continuing.
 */
export default function ChangePasswordRequired() {
  const { t } = useI18n();
  const { user, adoptSessionResponse, signOut } = useAuth();
  usePageTitle(t('Choose a new password'));
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (ev) => {
    ev.preventDefault();
    if (!current) {
      setError(t('Enter the password your manager gave you.'));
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
    if (password === current) {
      setError(t('Choose a password different from the one your manager gave you.'));
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await changeMyPassword(current, password);
      if (!adoptSessionResponse(res.data)) {
        await signOut();
      }
    } catch (err) {
      setError(err.response?.data?.message || t('Could not set your password.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthCard
      title={t('Choose a new password')}
      subtitle={t('Your manager set a temporary password for {name}. Choose your own to continue.', { name: user?.name ?? '' })}
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {error && <p style={{ margin: 0, fontSize: 13, color: '#DC2626' }}>{error}</p>}
        <AuthPasswordField
          label={t('Temporary password')}
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          autoComplete="current-password"
        />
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
        <button
          type="button"
          onClick={() => signOut()}
          disabled={loading}
          style={{ background: 'none', border: 'none', fontSize: 13, color: '#142843', fontWeight: 600, cursor: 'pointer' }}
        >
          {t('Sign out')}
        </button>
      </form>
    </AuthCard>
  );
}

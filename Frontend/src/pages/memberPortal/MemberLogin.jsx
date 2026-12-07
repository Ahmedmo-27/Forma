import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import usePageTitle from '../../hooks/usePageTitle';
import { Spinner } from '../../components/ui';
import LanguageSwitch from '../../components/LanguageSwitch';
import { useI18n } from '../../i18n/useI18n';
import { tr } from '../../i18n/translate';
import { memberLogin, memberApiError } from '../../api/memberPortal';

// Same look as the staff sign-in page (pages/Login.jsx): Forma navy + cream.
const NAVY = '#142843';
const NAVY_HOVER = '#1E3A5F';
const CREAM = '#FCF3E2';
const SAND = '#E6DCC8';

// Members: gym.1024 (member ID). Guests: gym.g512 (system ID).
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]*\.g?\d+$/i;

const labelStyle = {
  display: 'block', fontSize: 12, fontWeight: 600,
  color: '#374151', letterSpacing: '0.3px',
  textTransform: 'uppercase', marginBottom: 7,
};

const iconStyle = {
  position: 'absolute', insetInlineStart: 13, top: '50%', transform: 'translateY(-50%)',
  color: '#9CA3AF', pointerEvents: 'none',
};

function fieldStyle(hasError, extraEnd = 14) {
  return {
    width: '100%', paddingBlock: 12, paddingInlineStart: 40, paddingInlineEnd: extraEnd, fontSize: 14,
    border: `1.5px solid ${hasError ? '#FCA5A5' : SAND}`,
    borderRadius: 10, outline: 'none', color: NAVY,
    background: hasError ? '#FEF2F2' : '#FFFFFF',
    transition: 'border-color 0.15s, box-shadow 0.15s, background 0.15s',
    boxSizing: 'border-box',
  };
}

function focusHandlers(hasError) {
  return {
    onFocus: (e) => {
      e.target.style.borderColor = NAVY;
      e.target.style.boxShadow = '0 0 0 3px rgba(20,40,67,0.12)';
      e.target.style.background = '#FFFFFF';
    },
    onBlur: (e) => {
      e.target.style.borderColor = hasError ? '#FCA5A5' : SAND;
      e.target.style.boxShadow = 'none';
      e.target.style.background = hasError ? '#FEF2F2' : '#FFFFFF';
    },
  };
}

function FieldError({ children }) {
  if (!children) return null;
  return <p style={{ margin: '5px 0 0', fontSize: 12, color: '#DC2626' }}>{children}</p>;
}

export default function MemberLogin() {
  const { t } = useI18n();
  usePageTitle(t('Member sign in'));
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [username, setUsername] = useState(params.get('u') || '');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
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
      minHeight: '100svh',
      background: NAVY,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '24px 16px',
      position: 'relative',
      overflow: 'hidden',
      fontFamily: "'Inter','IBM Plex Sans Arabic','Segoe UI',system-ui,sans-serif",
    }}>

      {/* Background glows, same as staff sign-in */}
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
        <div style={{
          position: 'absolute', width: 600, height: 600, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(252,243,226,0.16) 0%, transparent 65%)',
          top: -150, insetInlineStart: -150,
        }} />
        <div style={{
          position: 'absolute', width: 500, height: 500, borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(252,243,226,0.10) 0%, transparent 65%)',
          bottom: -120, insetInlineEnd: -120,
        }} />
        <div style={{
          position: 'absolute', inset: 0,
          backgroundImage: 'radial-gradient(rgba(252,243,226,0.14) 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }} />
      </div>

      {/* Card */}
      <div style={{
        position: 'relative', zIndex: 1,
        width: '100%', maxWidth: 460,
        background: CREAM,
        border: `1px solid ${SAND}`,
        borderRadius: 20,
        boxShadow: '0 4px 24px rgba(0,0,0,0.07), 0 1px 4px rgba(0,0,0,0.04)',
        padding: 'clamp(28px, 6vw, 44px) clamp(18px, 5vw, 40px)',
      }}>

        <LanguageSwitch tone="light" showLabel={false} style={{ justifyContent: 'flex-end', marginBottom: 12 }} />

        {/* Logo + brand */}
        <div style={{ textAlign: 'center', marginBottom: 36 }}>
          <img
            src="/forma-horizontal.jpeg"
            alt="Forma"
            style={{ width: '100%', maxWidth: 280, height: 'auto', display: 'block', margin: '0 auto 14px' }}
          />
          <p style={{ fontSize: 13, color: '#6B7280', letterSpacing: '0.2px' }}>
            {t('Gym & Fitness Management Platform')}
          </p>
        </div>

        <div style={{ height: 1, background: '#E5E7EB', marginBottom: 32 }} />

        {/* Form header */}
        <div style={{ marginBottom: 24 }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: '#111827', letterSpacing: '-0.2px', marginBottom: 4 }}>
            {t('Member sign in')}
          </h2>
          <p style={{ fontSize: 14, color: '#6B7280' }}>
            {t('Use the username and password your gym sent you on WhatsApp.')}
          </p>
        </div>

        <form onSubmit={submit} noValidate>
          {errors.form && (
            <div role="alert" style={{
              padding: '11px 14px', borderRadius: 8, marginBottom: 18,
              background: '#FEF2F2', border: '1px solid #FECACA',
              color: '#DC2626', fontSize: 13,
              display: 'flex', alignItems: 'center', gap: 8,
            }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
              {errors.form}
            </div>
          )}

          {/* Username */}
          <div style={{ marginBottom: 16 }}>
            <label htmlFor="member-username" style={labelStyle}>{t('Username')}</label>
            <div style={{ position: 'relative' }}>
              <svg style={iconStyle} width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                <circle cx="12" cy="7" r="4"/>
              </svg>
              <input
                id="member-username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
                value={username}
                onChange={(e) => { setUsername(e.target.value); setErrors((p) => ({ ...p, username: '', form: '' })); }}
                placeholder={t('gym.1024')}
                style={fieldStyle(errors.username)}
                {...focusHandlers(errors.username)}
              />
            </div>
            <FieldError>{errors.username}</FieldError>
          </div>

          {/* Password */}
          <div style={{ marginBottom: 28 }}>
            <label htmlFor="member-password" style={labelStyle}>{t('Password')}</label>
            <div style={{ position: 'relative' }}>
              <svg style={iconStyle} width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
              </svg>
              <input
                id="member-password"
                type={showPwd ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => { setPassword(e.target.value); setErrors((p) => ({ ...p, password: '', form: '' })); }}
                placeholder={t('Enter your password')}
                style={fieldStyle(errors.password, 44)}
                {...focusHandlers(errors.password)}
              />
              <button
                type="button"
                onClick={() => setShowPwd((s) => !s)}
                style={{
                  position: 'absolute', insetInlineEnd: 4, top: '50%', transform: 'translateY(-50%)',
                  background: 'none', border: 'none', cursor: 'pointer',
                  color: '#9CA3AF', width: 44, height: 44,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'color 0.15s',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.color = NAVY; }}
                onMouseLeave={(e) => { e.currentTarget.style.color = '#9CA3AF'; }}
                aria-label={t(showPwd ? 'Hide password' : 'Show password')}
              >
                {showPwd ? (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                ) : (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
            <FieldError>{errors.password}</FieldError>
          </div>

          {/* Submit */}
          <button
            type="submit"
            disabled={loading}
            style={{
              width: '100%', minHeight: 48, padding: '14px', fontSize: 15, fontWeight: 700,
              background: loading ? 'rgba(20,40,67,0.45)' : NAVY,
              color: CREAM, border: 'none',
              borderRadius: 10,
              cursor: loading ? 'not-allowed' : 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              boxShadow: loading ? 'none' : '0 4px 16px rgba(20,40,67,0.28)',
              transition: 'all 0.18s cubic-bezier(0.16,1,0.3,1)',
              letterSpacing: '0.2px',
            }}
            onMouseEnter={(e) => {
              if (!loading) {
                e.currentTarget.style.background = NAVY_HOVER;
                e.currentTarget.style.boxShadow = '0 6px 24px rgba(20,40,67,0.35)';
                e.currentTarget.style.transform = 'translateY(-1px)';
              }
            }}
            onMouseLeave={(e) => {
              if (!loading) {
                e.currentTarget.style.background = NAVY;
                e.currentTarget.style.boxShadow = '0 4px 16px rgba(20,40,67,0.28)';
                e.currentTarget.style.transform = 'translateY(0)';
              }
            }}
          >
            {loading
              ? <><Spinner size="sm" /> {t('Signing in…')}</>
              : <>
                  {t('Sign In')}
                  <svg className="rtl-flip" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
                  </svg>
                </>
            }
          </button>
        </form>

        <p style={{ fontSize: 13, color: '#6B7280', marginTop: 18, textAlign: 'center' }}>
          {t('Forgot your password? Ask the gym reception to send a new one.')}
        </p>
        <p style={{ fontSize: 13, marginTop: 6, textAlign: 'center' }}>
          <Link to="/login" style={{ color: NAVY, fontWeight: 600 }}>{t('Staff sign in')}</Link>
        </p>

        {/* Footer */}
        <div style={{
          marginTop: 24, paddingTop: 20,
          borderTop: `1px solid ${SAND}`,
          display: 'flex', justifyContent: 'center', gap: 24, flexWrap: 'wrap',
        }}>
          {[
            { icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>, label: tr('Encrypted') },
            { icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>, label: tr('Protected') },
            { icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>, label: tr('24/7 Access') },
          ].map((b) => (
            <div key={b.label} style={{ display: 'flex', alignItems: 'center', gap: 5, color: '#9CA3AF', fontSize: 12 }}>
              {b.icon}
              {t(b.label)}
            </div>
          ))}
        </div>

        <p style={{ textAlign: 'center', marginTop: 16, fontSize: 11, color: '#7A8B9C' }}>
          {t('© {year} Forma. All rights reserved.', { year: new Date().getFullYear() })}
        </p>
      </div>
    </div>
  );
}

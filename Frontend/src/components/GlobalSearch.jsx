import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { searchMembersQuick } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useLocationScope } from '../context/LocationContext';
import useDebounce from '../hooks/useDebounce';
import { Avatar } from './ui';
import AddMemberModal from './AddMemberModal';
import { useI18n } from '../i18n/useI18n';

const STATUS_DOT = {
  active:  '#22c55e',
  frozen:  '#38bdf8',
  expired: '#ef4444',
  guest:   '#A6A0C2',
};

const PHONE_MIN_CHARS = 3;

/** Tiny short-lived cache of the last query so desktop + mobile instances share one hit. */
let _lastQueryKey = null;
let _lastQueryResults = null;
let _lastQueryTimer = null;

function cacheQuery(key, members) {
  _lastQueryKey = key;
  _lastQueryResults = members;
  clearTimeout(_lastQueryTimer);
  _lastQueryTimer = setTimeout(() => {
    _lastQueryKey = null;
    _lastQueryResults = null;
  }, 8000);
}

function clearQueryCache() {
  _lastQueryKey = null;
  _lastQueryResults = null;
  clearTimeout(_lastQueryTimer);
}

function shouldSearch(q, field) {
  if (!q) return false;
  if (field === 'id') return q.length >= 1;
  return q.length >= PHONE_MIN_CHARS;
}

export default function GlobalSearch() {
  const navigate  = useNavigate();
  const { t }     = useI18n();
  const { user }  = useAuth();
  const { version: locationVersion } = useLocationScope();
  const phoneRef  = useRef(null);
  const idRef     = useRef(null);
  const wrapRef   = useRef(null);
  const abortRef  = useRef(null);
  const reqGenRef = useRef(0);

  const [phoneQuery, setPhoneQuery] = useState('');
  const [idQuery, setIdQuery]       = useState('');
  const [results,  setResults]      = useState([]);
  const [open,     setOpen]         = useState(false);
  const [cursor,   setCursor]       = useState(-1);
  const [showAdd,  setShowAdd]      = useState(false);
  const [activeField, setActiveField] = useState('phone'); // 'phone' or 'id'
  const [searching, setSearching]   = useState(false);

  // Keep in sync with POST /members allowRoles("members", …) — GM gets in via members area.
  const canAdd = ['Receptionist', 'Owner', 'General Manager', 'Sales', 'Sales Manager'].includes(user?.role);

  const rawQuery = (activeField === 'phone' ? phoneQuery : idQuery).trim();
  const debouncedQuery = useDebounce(rawQuery, 250);

  // Branch change invalidates the short query cache
  useEffect(() => {
    clearQueryCache();
    setResults([]);
    setOpen(false);
  }, [locationVersion]);

  // Server search on debounced input
  useEffect(() => {
    const q = debouncedQuery;
    const field = activeField;

    if (!shouldSearch(q, field)) {
      setResults([]);
      setOpen(false);
      setCursor(-1);
      setSearching(false);
      abortRef.current?.abort();
      return;
    }

    const cacheKey = `${locationVersion}|${field}|${q.toLowerCase()}`;
    if (_lastQueryKey === cacheKey && _lastQueryResults) {
      setResults(_lastQueryResults);
      setOpen(true);
      setCursor(-1);
      setSearching(false);
      return;
    }

    const gen = ++reqGenRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setSearching(true);
    setOpen(true);

    searchMembersQuick(q, { signal: controller.signal, field })
      .then((res) => {
        if (gen !== reqGenRef.current) return;
        const members = (res.data.members ?? []).slice(0, 8);
        cacheQuery(cacheKey, members);
        setResults(members);
        setOpen(true);
        setCursor(-1);
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError' || gen !== reqGenRef.current) return;
        setResults([]);
        setOpen(true);
        setCursor(-1);
      })
      .finally(() => {
        if (gen === reqGenRef.current) setSearching(false);
      });

    return () => controller.abort();
  }, [debouncedQuery, activeField, locationVersion]);

  // Re-run current query when someone is added elsewhere
  useEffect(() => {
    const refresh = () => {
      clearQueryCache();
      // Nudge debounce by clearing then re-applying is awkward; bump gen via a no-op
      // by clearing results so the next effect cycle after members-changed re-fetches.
      reqGenRef.current += 1;
      if (shouldSearch(rawQuery, activeField)) {
        const gen = ++reqGenRef.current;
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setSearching(true);
        searchMembersQuick(rawQuery, { signal: controller.signal, field: activeField })
          .then((res) => {
            if (gen !== reqGenRef.current) return;
            const members = (res.data.members ?? []).slice(0, 8);
            cacheQuery(`${locationVersion}|${activeField}|${rawQuery.toLowerCase()}`, members);
            setResults(members);
            setOpen(true);
            setCursor(-1);
          })
          .catch((err) => {
            if (err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError' || gen !== reqGenRef.current) return;
          })
          .finally(() => {
            if (gen === reqGenRef.current) setSearching(false);
          });
      }
    };
    window.addEventListener('members-changed', refresh);
    return () => window.removeEventListener('members-changed', refresh);
  }, [activeField, rawQuery, locationVersion]);

  // Close on outside click
  useEffect(() => {
    const h = e => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  // Keyboard shortcut Ctrl+K / Cmd+K
  useEffect(() => {
    const h = e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        phoneRef.current?.focus();
        phoneRef.current?.select();
      }
      if (e.key === 'Escape') { setOpen(false); phoneRef.current?.blur(); idRef.current?.blur(); }
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);

  const handleKeyDown = e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (cursor >= 0 && results[cursor]) { go(results[cursor]); }
      else if (results.length > 0) { go(results[0]); }
      return;
    }
    if (!open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(c + 1, results.length - 1)); }
    if (e.key === 'ArrowUp')   { e.preventDefault(); setCursor(c => Math.max(c - 1, -1)); }
  };

  const go = useCallback(member => {
    navigate(`/members/${member.systemId}`);
    setPhoneQuery(''); setIdQuery(''); setOpen(false); setCursor(-1);
    phoneRef.current?.blur(); idRef.current?.blur();
  }, [navigate]);

  const openAddModal = () => {
    setOpen(false);
    setShowAdd(true);
    phoneRef.current?.blur();
    idRef.current?.blur();
  };

  const highlightMark = (before, match, after) => (
    <>
      {before}
      <mark style={{ background: 'color-mix(in srgb, var(--navy) 12%, transparent)', color: 'var(--navy)', borderRadius: 2, padding: '0 1px' }}>
        {match}
      </mark>
      {after}
    </>
  );

  const highlight = (text, q) => {
    if (!q || !text) return text;
    const idx = text.toLowerCase().indexOf(q.toLowerCase());
    if (idx !== -1) {
      return highlightMark(text.slice(0, idx), text.slice(idx, idx + q.length), text.slice(idx + q.length));
    }

    // Phone search: match by digits so "+20 122…" still highlights "0122…"
    const qDigits = q.replace(/\D/g, '');
    if (qDigits.length < 3) return text;
    const textDigits = String(text).replace(/\D/g, '');
    if (!textDigits.includes(qDigits) && !qDigits.includes(textDigits)) {
      // Local ↔ country-code: 0122… vs 20122…
      const local = qDigits.startsWith('20') ? `0${qDigits.slice(2)}` : (qDigits.startsWith('0') ? qDigits : `0${qDigits}`);
      const intl = qDigits.startsWith('20') ? qDigits : (qDigits.startsWith('0') ? `20${qDigits.slice(1)}` : `20${qDigits}`);
      const needle = [qDigits, local, intl].find(n => n && textDigits.includes(n));
      if (!needle) return text;
      return highlightDigitSpan(text, needle);
    }
    const needle = textDigits.includes(qDigits) ? qDigits : textDigits;
    return highlightDigitSpan(text, needle);
  };

  function highlightDigitSpan(text, digitNeedle) {
    const chars = String(text);
    let digitIdx = 0;
    let start = -1;
    let end = -1;
    for (let i = 0; i < chars.length; i++) {
      if (!/\d/.test(chars[i])) continue;
      if (chars[i] === digitNeedle[digitIdx]) {
        if (digitIdx === 0) start = i;
        digitIdx += 1;
        if (digitIdx === digitNeedle.length) {
          end = i + 1;
          break;
        }
      } else {
        digitIdx = chars[i] === digitNeedle[0] ? 1 : 0;
        start = digitIdx ? i : -1;
      }
    }
    if (start < 0 || end < 0) return text;
    return highlightMark(chars.slice(0, start), chars.slice(start, end), chars.slice(end));
  }

  const displayQuery = rawQuery;
  const showDropdown = open && shouldSearch(rawQuery, activeField);

  const inputStyle = {
    width: '100%', paddingInlineStart: 32, paddingInlineEnd: 10,
    paddingTop: 8, paddingBottom: 8,
    background: 'rgba(0,0,0,0.20)',
    border: '1px solid rgba(255,255,255,0.14)',
    borderRadius: 8, fontSize: 13,
    color: '#fff',
    outline: 'none', fontFamily: 'inherit',
    transition: 'background 0.15s, border-color 0.15s, box-shadow 0.15s',
  };

  return (
    <div ref={wrapRef} className="global-search-wrap" style={{ position: 'relative', display: 'flex', gap: 6, flex: '0 1 380px' }}>
      {/* Phone Search */}
      <div style={{ position: 'relative', flex: 1 }}>
        <svg style={{ position: 'absolute', insetInlineStart: 8, top: '50%', transform: 'translateY(-50%)', color: 'rgba(255,255,255,0.45)', pointerEvents: 'none' }}
          width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
        </svg>
        <input
          ref={phoneRef}
          type="text"
          value={phoneQuery}
          onChange={e => { setPhoneQuery(e.target.value); setActiveField('phone'); }}
          onKeyDown={handleKeyDown}
          onFocus={() => { setActiveField('phone'); if (results.length > 0 && phoneQuery.trim()) setOpen(true); }}
          placeholder={t('Phone…')}
          autoComplete="off"
          style={inputStyle}
          onMouseEnter={e => { e.target.style.background = 'rgba(0,0,0,0.28)'; e.target.style.borderColor = 'rgba(255,255,255,0.22)'; }}
          onMouseLeave={e => { if (document.activeElement !== e.target) { e.target.style.background = 'rgba(0,0,0,0.20)'; e.target.style.borderColor = 'rgba(255,255,255,0.14)'; } }}
        />
      </div>

      {/* ID Search */}
      <div style={{ position: 'relative', flex: 1 }}>
        <svg style={{ position: 'absolute', insetInlineStart: 8, top: '50%', transform: 'translateY(-50%)', color: 'rgba(255,255,255,0.45)', pointerEvents: 'none' }}
          width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="M4 4h16v16H4z"/><path d="M9 9h1"/><path d="M14 9h1"/><path d="M9 14h6"/>
        </svg>
        <input
          ref={idRef}
          type="text"
          value={idQuery}
          onChange={e => { setIdQuery(e.target.value); setActiveField('id'); }}
          onKeyDown={handleKeyDown}
          onFocus={() => { setActiveField('id'); if (results.length > 0 && idQuery.trim()) setOpen(true); }}
          placeholder="ID…"
          autoComplete="off"
          style={inputStyle}
          onMouseEnter={e => { e.target.style.background = 'rgba(0,0,0,0.28)'; e.target.style.borderColor = 'rgba(255,255,255,0.22)'; }}
          onMouseLeave={e => { if (document.activeElement !== e.target) { e.target.style.background = 'rgba(0,0,0,0.20)'; e.target.style.borderColor = 'rgba(255,255,255,0.14)'; } }}
        />
      </div>

      {/* Dropdown */}
      {showDropdown && (
        <div className="global-search-dropdown dropdown-panel overlay-in" style={{
          position: 'absolute', top: 'calc(100% + 6px)', insetInlineStart: 0,
          width: 360, background: 'var(--card)',
          border: '1px solid var(--border)', borderRadius: 8,
          boxShadow: '0 8px 32px rgba(0,0,0,0.10)',
          zIndex: 200, overflow: 'hidden',
        }}>
          {searching && results.length === 0 ? (
            <div style={{ padding: '16px', textAlign: 'center', fontSize: 12, color: 'var(--t4)' }}>
              {t('Searching…')}
            </div>
          ) : results.length === 0 ? (
            <div>
              <div style={{ padding: '20px 16px', textAlign: 'center', borderBottom: canAdd ? '1px solid var(--border)' : 'none' }}>
                <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--t2)', marginBottom: 4 }}>
                  {t('No member found for "{query}"', { query: `\u2068${displayQuery}\u2069` })}
                </p>
                <p style={{ fontSize: 12, color: 'var(--t4)' }}>
                  {activeField === 'phone' ? t('No results matching this phone number.') : t('No results matching this ID.')}
                </p>
              </div>
              {canAdd && (
                <button
                  onMouseDown={openAddModal}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                    padding: '12px 16px', border: 'none', background: 'var(--card)',
                    cursor: 'pointer', fontFamily: 'inherit', transition: 'background 0.1s',
                    textAlign: 'start',
                  }}
                  onMouseEnter={e => e.currentTarget.style.background = 'color-mix(in srgb, var(--navy) 25%, transparent)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'var(--card)'}
                >
                  <div style={{
                    width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
                    background: 'var(--navy)', color: '#fff',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 18, fontWeight: 700,
                  }}>+</div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>
                      {t('Add new person')}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 1 }}>
                      {t('Create a guest profile or assign a package')}
                    </div>
                  </div>
                </button>
              )}
            </div>
          ) : (
            <>
              {results.map((m, i) => {
                const sub = m.subscriptions?.at(-1);
                const pkg = sub?.package;
                const isActive = i === cursor;
                const q = displayQuery.toLowerCase();
                return (
                  <div
                    key={m._id}
                    onMouseDown={() => go(m)}
                    onMouseEnter={() => setCursor(i)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '9px 12px',
                      background: isActive ? 'color-mix(in srgb, var(--navy) 30%, transparent)' : 'var(--card)',
                      borderBottom: '1px solid var(--border)',
                      cursor: 'pointer', transition: 'background 0.1s',
                    }}
                  >
                    <Avatar name={m.name} size="sm" photo={m.photo} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{m.name}</span>
                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: STATUS_DOT[m.status] ?? '#A6A0C2', flexShrink: 0 }} />
                      </div>
                      <div style={{ display: 'flex', gap: 10, fontSize: 11, color: 'var(--t4)' }}>
                        <span dir="ltr" style={{ fontFamily: 'monospace', unicodeBidi: 'isolate' }}>
                          #{highlight(String(m.systemId), q)}
                          {m.memberId != null && m.memberId !== '' && <> / {highlight(String(m.memberId), q)}</>}
                        </span>
                        {m.phones && <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{highlight(m.phones, q)}</span>}
                        {pkg && <span style={{ color: 'var(--t3)' }}>{pkg.name}</span>}
                      </div>
                    </div>
                    <span className="rtl-flip" style={{ fontSize: 12, color: 'var(--t4)', flexShrink: 0 }}>→</span>
                  </div>
                );
              })}

              {canAdd && (
                <button
                  onMouseDown={openAddModal}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                    padding: '9px 12px', border: 'none',
                    background: 'var(--card)', borderTop: '1px solid var(--border)',
                    cursor: 'pointer', fontFamily: 'inherit', transition: 'background 0.1s',
                  }}
                  onMouseEnter={e => e.currentTarget.style.background = 'color-mix(in srgb, var(--navy) 25%, transparent)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'var(--card)'}
                >
                  <div style={{ width: 32, height: 32, borderRadius: '50%', flexShrink: 0, background: 'color-mix(in srgb, var(--navy) 30%, transparent)', border: '1px dashed var(--border-md)', color: 'var(--t3)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, fontWeight: 700 }}>+</div>
                  <span style={{ fontSize: 12, color: 'var(--t3)', fontWeight: 600 }}>{t('Add new person…')}</span>
                </button>
              )}

              <div style={{ padding: '7px 12px', background: 'var(--bg)', borderTop: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10, fontSize: 11, color: 'var(--t4)' }}>
                <span>{t('↑↓ navigate')}</span>
                <span>{t('↵ open')}</span>
                <span>{t('Esc close')}</span>
                <span style={{ marginInlineStart: 'auto' }}>{results.length === 1 ? t('1 result') : t('{count} results', { count: results.length })}</span>
              </div>
            </>
          )}
        </div>
      )}

      {/* Add Person Modal */}
      {showAdd && (
        <AddMemberModal
          open={showAdd}
          onClose={() => { setShowAdd(false); setPhoneQuery(''); setIdQuery(''); }}
          onSuccess={(systemId) => { setShowAdd(false); setPhoneQuery(''); setIdQuery(''); if (systemId) navigate(`/members/${systemId}`); }}
          initialPhone={activeField === 'phone' ? phoneQuery.trim() : ''}
        />
      )}
    </div>
  );
}

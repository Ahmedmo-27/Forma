import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '../i18n/useI18n';

const ARROW_BTN = {
  width: 28,
  height: 28,
  borderRadius: '50%',
  border: '1px solid var(--border)',
  background: 'var(--card)',
  color: 'var(--t2)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  boxShadow: '0 2px 6px rgba(0,0,0,0.12)',
  padding: 0,
  pointerEvents: 'auto',
};

/**
 * Horizontal scroll row (tabs, filter chips) that shows left / right arrow
 * buttons whenever its content overflows. Works in LTR and RTL: arrows are
 * physical (left scrolls left), and visibility reads the real scroll offset.
 *
 * Children that carry aria-selected / aria-pressed="true" are scrolled into view when
 * `activeKey` changes, so the current tab is never hidden off-screen.
 */
export default function ScrollStrip({
  children,
  activeKey,
  style,
  scrollStyle,
  scrollClassName = '',
  fadeColor = 'var(--bg)',
  scrollProps,
}) {
  const { t } = useI18n();
  const ref = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    let left = false;
    let right = false;
    if (max > 1) {
      const rtl = getComputedStyle(el).direction === 'rtl';
      // LTR: 0 → max. RTL (all current engines): 0 → -max.
      const pos = Math.abs(el.scrollLeft);
      const atStart = pos <= 1;
      const atEnd = pos >= max - 1;
      left = rtl ? !atEnd : !atStart;
      right = rtl ? !atStart : !atEnd;
    }
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    update();
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (ro) {
      ro.observe(el);
      Array.from(el.children).forEach((c) => ro.observe(c));
    }
    return () => {
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, [update, children]);

  // Bring the selected item into view without moving the page vertically.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const active = el.querySelector('[aria-selected="true"], [aria-pressed="true"]');
    if (!active) return;
    const box = el.getBoundingClientRect();
    const r = active.getBoundingClientRect();
    const pad = 36; // keep clear of the arrow buttons
    if (r.left < box.left + pad) el.scrollBy({ left: r.left - box.left - pad, behavior: 'smooth' });
    else if (r.right > box.right - pad) el.scrollBy({ left: r.right - box.right + pad, behavior: 'smooth' });
  }, [activeKey]);

  const scrollByDir = (dir) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(120, Math.floor(el.clientWidth * 0.7)), behavior: 'smooth' });
  };

  const edge = (side) => ({
    position: 'absolute',
    top: 0,
    bottom: 0,
    [side]: 0,
    width: 44,
    display: 'flex',
    alignItems: 'center',
    justifyContent: side === 'left' ? 'flex-start' : 'flex-end',
    background: `linear-gradient(to ${side === 'left' ? 'right' : 'left'}, ${fadeColor} 45%, transparent)`,
    pointerEvents: 'none',
    zIndex: 2,
  });

  return (
    <div style={{ position: 'relative', minWidth: 0, maxWidth: '100%', ...style }}>
      <div
        ref={ref}
        className={`tabs-scroll ${scrollClassName}`.trim()}
        {...scrollProps}
        style={{
          display: 'flex',
          overflowX: 'auto',
          WebkitOverflowScrolling: 'touch',
          scrollbarWidth: 'none',
          ...scrollStyle,
        }}
      >
        {children}
      </div>
      {edges.left && (
        <div style={edge('left')}>
          <button type="button" aria-label={t('Scroll tabs left')} onClick={() => scrollByDir(-1)} style={ARROW_BTN}>
            <ChevronLeft size={16} strokeWidth={2.25} aria-hidden="true" />
          </button>
        </div>
      )}
      {edges.right && (
        <div style={edge('right')}>
          <button type="button" aria-label={t('Scroll tabs right')} onClick={() => scrollByDir(1)} style={ARROW_BTN}>
            <ChevronRight size={16} strokeWidth={2.25} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

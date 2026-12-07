import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  addDays,
  endOfMonth,
  format,
  isSameDay,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
} from 'date-fns';
import { DayPicker } from 'react-day-picker';
import { ar as dayPickerAr } from 'react-day-picker/locale';
import { ar as arLocale } from 'date-fns/locale';
import { useI18n } from '../i18n/useI18n';
import { tr } from '../i18n/translate';
import { CalendarDays, Check, Loader2 } from 'lucide-react';
import 'react-day-picker/style.css';
import './DateRangePicker.css';

const DISPLAY_FORMAT = 'MMM dd, yyyy';
const WEEK_OPTIONS = { weekStartsOn: 1 };

function buildPresets(today) {
  const thisWeekStart = startOfWeek(today, WEEK_OPTIONS);
  const lastWeekStart = subDays(thisWeekStart, 7);
  const lastMonth = subMonths(today, 1);
  return [
    { label: tr('Today'), range: { from: today, to: today } },
    { label: tr('Yesterday'), range: { from: subDays(today, 1), to: subDays(today, 1) } },
    { label: tr('This Week'), range: { from: thisWeekStart, to: today } },
    { label: tr('Last Week'), range: { from: lastWeekStart, to: addDays(lastWeekStart, 6) } },
    { label: tr('Last 7 Days'), range: { from: subDays(today, 6), to: today } },
    { label: tr('Last 30 Days'), range: { from: subDays(today, 29), to: today } },
    { label: tr('This Month'), range: { from: startOfMonth(today), to: today } },
    { label: tr('Last Month'), range: { from: startOfMonth(lastMonth), to: endOfMonth(lastMonth) } },
  ];
}

function sameRange(a, b) {
  if (!a?.from || !b?.from) return false;
  if (!isSameDay(a.from, b.from)) return false;
  const aTo = a.to || a.from;
  const bTo = b.to || b.from;
  return isSameDay(aTo, bTo);
}

function describeRange(range, fallback) {
  if (!range?.from) return fallback;
  const from = format(range.from, DISPLAY_FORMAT);
  if (!range.to || isSameDay(range.from, range.to)) return from;
  return `${from} – ${format(range.to, DISPLAY_FORMAT)}`;
}

const EDGE = 12;
const GAP = 8;
const MOBILE_QUERY = '(max-width: 720px)';

/**
 * Fixed-position box for the popover, kept inside the viewport. It used to be
 * absolutely positioned under the trigger, which on phones pushed most of it
 * off the left edge of the screen.
 */
function computePopoverRect(anchorEl, popoverEl, isRtl) {
  if (!anchorEl) return null;
  const rect = anchorEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const mobile = window.matchMedia(MOBILE_QUERY).matches;
  const height = popoverEl?.scrollHeight || (mobile ? 520 : 340);
  const spaceBelow = Math.max(0, vh - rect.bottom - GAP - EDGE);
  const spaceAbove = Math.max(0, rect.top - GAP - EDGE);
  const openUp = spaceBelow < height && spaceAbove > spaceBelow;
  const maxHeight = Math.max(200, openUp ? spaceAbove : spaceBelow);

  const vertical = openUp
    ? { top: 'auto', bottom: vh - rect.top + GAP }
    : { top: rect.bottom + GAP, bottom: 'auto' };

  if (mobile) {
    // Full-width sheet: presets wrap above a single month.
    return { ...vertical, left: EDGE, right: EDGE, width: 'auto', maxHeight };
  }

  // Desktop: line up with the trigger's end edge, then pull back on screen.
  const width = Math.min(popoverEl?.offsetWidth || 560, vw - EDGE * 2);
  let left = isRtl ? rect.left : rect.right - width;
  left = Math.min(Math.max(EDGE, left), vw - width - EDGE);
  // eslint-disable-next-line no-restricted-syntax -- physical viewport coordinates; RTL handled above
  return { ...vertical, left, right: 'auto', width: 'max-content', maxHeight };
}

function sameRect(a, b) {
  if (!a || !b) return a === b;
  return ['top', 'bottom', 'left', 'right', 'width', 'maxHeight'].every((k) => a[k] === b[k]);
}

function useMonthCount() {
  const [single, setSingle] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches);
  useEffect(() => {
    const media = window.matchMedia(MOBILE_QUERY);
    const onChange = (event) => setSingle(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return single ? 1 : 2;
}

/**
 * Date range picker with presets and a range calendar.
 * `value` and `onChange` use `{ from: Date, to: Date }`. Future days are disabled.
 */
export default function DateRangePicker({
  value,
  onChange,
  placeholder,
  loading = false,
  disabled = false,
}) {
  const { t, lang, isRtl } = useI18n();
  const formatOptions = lang === 'ar' ? { locale: arLocale } : undefined;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [popoverRect, setPopoverRect] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const popoverRef = useRef(null);
  const months = useMonthCount();
  const today = startOfDay(new Date());
  const presets = buildPresets(today);

  useLayoutEffect(() => {
    if (!open) {
      setPopoverRect(null);
      return undefined;
    }
    // Measure once per frame at most, and skip the re-render when nothing moved.
    let frame = 0;
    const measure = () => {
      frame = 0;
      const next = computePopoverRect(triggerRef.current, popoverRef.current, isRtl);
      setPopoverRect((prev) => (sameRect(prev, next) ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    // Re-measure once the popover has rendered, using its real size.
    schedule();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [open, isRtl, months]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      const inRoot = rootRef.current?.contains(event.target);
      const inPopover = popoverRef.current?.contains(event.target);
      if (!inRoot && !inPopover) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = () => {
    if (disabled) return;
    if (!open) setDraft(value);
    setOpen((prev) => !prev);
  };

  const applyPreset = (preset) => {
    setDraft(preset.range);
    onChange?.(preset.range);
    setOpen(false);
  };

  const apply = () => {
    if (!draft?.from) return;
    onChange?.({ from: draft.from, to: draft.to || draft.from });
    setOpen(false);
  };

  const cancel = () => {
    setDraft(value);
    setOpen(false);
  };

  const anchor = draft?.to || draft?.from || today;
  const defaultMonth = months === 2 ? startOfMonth(subMonths(anchor, 1)) : startOfMonth(anchor);

  return (
    <div className="drp-root" ref={rootRef} data-open={open ? 'true' : undefined}>
      <button
        ref={triggerRef}
        type="button"
        className="drp-trigger"
        onClick={toggle}
        // Stay clickable while loading: a slow fetch must not swallow clicks.
        disabled={disabled}
        aria-busy={loading || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-empty={value?.from ? undefined : 'true'}
      >
        {loading
          ? <Loader2 size={16} className="drp-spin" aria-hidden />
          : <CalendarDays size={16} aria-hidden />}
        <span className="drp-trigger-text">{describeRange(value, placeholder ?? t('Pick a period'), formatOptions)}</span>
      </button>

      {open && createPortal(
        <div
          ref={popoverRef}
          className="drp-popover drp-popover-floating"
          role="dialog"
          aria-label={t('Select date range')}
          style={{
            position: 'fixed',
            zIndex: 1100,
            // Hidden until measured so it never flashes in the wrong place.
            visibility: popoverRect ? 'visible' : 'hidden',
            top: popoverRect?.top ?? 0,
            bottom: popoverRect?.bottom ?? 'auto',
            left: popoverRect?.left ?? 0,
            right: popoverRect?.right ?? 'auto',
            width: popoverRect?.width ?? 'max-content',
            maxHeight: popoverRect?.maxHeight,
            maxWidth: `calc(100vw - ${EDGE * 2}px)`,
          }}
        >
          <div className="drp-body">
            <div className="drp-presets">
              <span className="drp-presets-title">{t('Presets')}</span>
              {presets.map((preset) => {
                const active = sameRange(draft, preset.range);
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className="drp-preset"
                    data-active={active ? 'true' : undefined}
                    onClick={() => applyPreset(preset)}
                  >
                    <span>{t(preset.label)}</span>
                    {active && <Check size={12} aria-hidden />}
                  </button>
                );
              })}
            </div>

            <div className="drp-calendar">
              <DayPicker
                mode="range"
                selected={draft}
                onSelect={setDraft}
                numberOfMonths={months}
                defaultMonth={defaultMonth}
                weekStartsOn={1}
                dir={isRtl ? 'rtl' : 'ltr'}
                locale={lang === 'ar' ? dayPickerAr : undefined}
                disabled={{ after: today }}
                endMonth={today}
              />
              <div className="drp-footer">
                <div className="drp-summary">
                  {draft?.from ? describeRange(draft, undefined, formatOptions) : t('Select a date range')}
                </div>
                <div className="drp-actions">
                  <button type="button" className="drp-btn" onClick={cancel}>{t('Cancel')}</button>
                  <button type="button" className="drp-btn drp-btn-primary" onClick={apply} disabled={!draft?.from}>
                    {t('Apply')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

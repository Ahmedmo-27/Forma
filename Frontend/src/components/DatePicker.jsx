import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { addYears, endOfYear, format, isValid, parse, startOfDay, startOfYear } from 'date-fns';
import { ar as arLocale } from 'date-fns/locale';
import { DayPicker } from 'react-day-picker';
import { ar as dayPickerAr } from 'react-day-picker/locale';
import { CalendarDays } from 'lucide-react';
import { useI18n } from '../i18n/useI18n';
import 'react-day-picker/style.css';
import './DateRangePicker.css';
import './DatePicker.css';

const VALUE_FORMAT = 'yyyy-MM-dd';
const DISPLAY_FORMAT = 'MMM d, yyyy';
// Month/year dropdown range when no min/max is given: far enough back for
// birthdates, far enough ahead for package and contract end dates.
const YEARS_BACK = 100;
const YEARS_AHEAD = 10;

function parseValue(value) {
  if (!value) return undefined;
  const parsed = parse(String(value), VALUE_FORMAT, new Date());
  return isValid(parsed) ? startOfDay(parsed) : undefined;
}

function computePopoverRect(anchorEl) {
  if (!anchorEl) return null;
  const rect = anchorEl.getBoundingClientRect();
  const gap = 8;
  const popoverWidth = 288;
  const estimatedHeight = 340;
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const spaceBelow = Math.max(0, vh - rect.bottom - gap);
  const spaceAbove = Math.max(0, rect.top - gap);
  const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

  let left = rect.left;
  if (left + popoverWidth > vw - 12) left = Math.max(12, vw - popoverWidth - 12);
  if (left < 12) left = 12;

  if (openUp) {
    return {
      bottom: Math.max(gap, vh - rect.top + 4),
      top: 'auto',
      left,
      width: popoverWidth,
      maxHeight: Math.min(estimatedHeight, Math.max(160, spaceAbove - 4)),
    };
  }

  return {
    top: rect.bottom + gap,
    bottom: 'auto',
    left,
    width: popoverWidth,
    maxHeight: Math.min(estimatedHeight, Math.max(160, spaceBelow - 4)),
  };
}

function sameRect(a, b) {
  if (!a || !b) return a === b;
  return a.top === b.top
    && a.bottom === b.bottom
    && a.left === b.left
    && a.maxHeight === b.maxHeight;
}

/**
 * Styled single-date picker (react-day-picker) for form fields.
 * `value` / `onChange` use `yyyy-MM-dd` strings, matching `<input type="date">`.
 */
export default function DatePicker({
  label,
  error,
  hint,
  value = '',
  onChange,
  disabled = false,
  readOnly = false,
  min,
  max,
  placeholder,
  allowClear = false,
  name,
  fieldStyle,
}) {
  const { t, lang, isRtl } = useI18n();
  const formatOptions = lang === 'ar' ? { locale: arLocale } : undefined;
  const [open, setOpen] = useState(false);
  const [popoverRect, setPopoverRect] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const popoverRef = useRef(null);

  const selected = parseValue(value);
  const minDate = parseValue(min);
  const maxDate = parseValue(max);
  const locked = disabled || readOnly;
  const today = startOfDay(new Date());
  const startMonth = minDate ?? startOfYear(addYears(today, -YEARS_BACK));
  const endMonth = maxDate ?? endOfYear(addYears(today, YEARS_AHEAD));

  useLayoutEffect(() => {
    if (!open) {
      setPopoverRect(null);
      return undefined;
    }
    // Scroll fires for every scrollable element on the page (capture), many
    // times per frame. Measure at most once per frame, and keep the previous
    // state object when nothing moved so the calendar does not re-render.
    let frame = 0;
    const measure = () => {
      frame = 0;
      const next = computePopoverRect(triggerRef.current);
      setPopoverRect((prev) => (sameRect(prev, next) ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [open]);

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

  const fireChange = (next) => {
    onChange?.({ target: { value: next, name } });
  };

  const pickDay = (day) => {
    if (!day) return;
    fireChange(format(day, VALUE_FORMAT));
    setOpen(false);
  };

  const clear = () => {
    fireChange('');
    setOpen(false);
  };

  const goToday = () => {
    if (minDate && today < minDate) return;
    if (maxDate && today > maxDate) return;
    fireChange(format(today, VALUE_FORMAT));
    setOpen(false);
  };

  const display = selected
    ? format(selected, DISPLAY_FORMAT, formatOptions)
    : (placeholder ?? t('Pick a date'));

  const disabledMatchers = [];
  if (minDate) disabledMatchers.push({ before: minDate });
  if (maxDate) disabledMatchers.push({ after: maxDate });

  const popover = open && !locked && popoverRect ? (
    <div
      ref={popoverRef}
      className="dp-popover drp-popover"
      role="dialog"
      aria-label={label || t('Pick a date')}
      style={{
        position: 'fixed',
        top: popoverRect.top,
        bottom: popoverRect.bottom,
        left: popoverRect.left,
        maxHeight: popoverRect.maxHeight,
        zIndex: 1100,
        insetInlineEnd: 'auto',
      }}
    >
      <div className="drp-calendar">
        <DayPicker
          mode="single"
          selected={selected}
          onSelect={pickDay}
          defaultMonth={selected || minDate || maxDate || new Date()}
          weekStartsOn={0}
          dir={isRtl ? 'rtl' : 'ltr'}
          locale={lang === 'ar' ? dayPickerAr : undefined}
          disabled={disabledMatchers.length ? disabledMatchers : undefined}
          captionLayout="dropdown"
          startMonth={startMonth}
          endMonth={endMonth}
        />
        <div className="drp-footer">
          <div className="drp-actions" style={{ width: '100%', justifyContent: 'space-between' }}>
            {allowClear ? (
              <button type="button" className="drp-btn" onClick={clear}>{t('Clear')}</button>
            ) : <span />}
            <button type="button" className="drp-btn drp-btn-primary" onClick={goToday}>{t('Today')}</button>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className="dp-field" ref={rootRef} style={fieldStyle} data-open={open ? 'true' : undefined}>
      {label && (
        <label className="dp-label">{label}</label>
      )}
      <button
        ref={triggerRef}
        type="button"
        className="dp-trigger"
        onClick={() => !locked && setOpen((prev) => !prev)}
        disabled={locked}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-empty={selected ? undefined : 'true'}
        data-error={error ? 'true' : undefined}
      >
        <span className="dp-trigger-text">{display}</span>
        <CalendarDays size={16} aria-hidden />
      </button>
      {error && <p className="dp-error">{error}</p>}
      {hint && !error && <p className="dp-hint">{hint}</p>}
      {popover && createPortal(popover, document.body)}
    </div>
  );
}

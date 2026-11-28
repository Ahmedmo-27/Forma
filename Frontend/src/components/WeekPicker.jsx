import { useEffect, useRef, useState } from 'react';
import { addDays, format, isSameDay, startOfWeek } from 'date-fns';
import { ar as arLocale } from 'date-fns/locale';
import { DayPicker } from 'react-day-picker';
import { ar as dayPickerAr } from 'react-day-picker/locale';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '../i18n/useI18n';
import 'react-day-picker/style.css';
import './DateRangePicker.css';
import './WeekPicker.css';

const WEEK_OPTIONS = { weekStartsOn: 0 };

function weekBounds(anchor) {
  const start = startOfWeek(anchor, WEEK_OPTIONS);
  return { from: start, to: addDays(start, 6) };
}

function describeWeek(start, formatOptions) {
  const end = addDays(start, 6);
  if (format(start, 'MMM yyyy', formatOptions) === format(end, 'MMM yyyy', formatOptions)) {
    return `${format(start, 'd', formatOptions)} – ${format(end, 'd MMM yyyy', formatOptions)}`;
  }
  if (format(start, 'yyyy', formatOptions) === format(end, 'yyyy', formatOptions)) {
    return `${format(start, 'd MMM', formatOptions)} – ${format(end, 'd MMM yyyy', formatOptions)}`;
  }
  return `${format(start, 'd MMM yyyy', formatOptions)} – ${format(end, 'd MMM yyyy', formatOptions)}`;
}

/**
 * Week navigator with prev/next controls and a calendar jump-to-week picker.
 * `value` is any Date in the active week; `onChange` receives the week-start Date (Sunday).
 */
export default function WeekPicker({ value, onChange, disabled = false }) {
  const { t, lang, isRtl } = useI18n();
  const formatOptions = lang === 'ar' ? { locale: arLocale } : undefined;
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  const week = weekBounds(value || new Date());
  const thisWeekStart = startOfWeek(new Date(), WEEK_OPTIONS);
  const isThisWeek = isSameDay(week.from, thisWeekStart);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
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

  const go = (date) => {
    onChange?.(startOfWeek(date, WEEK_OPTIONS));
  };

  const pickDay = (day) => {
    if (!day) return;
    go(day);
    setOpen(false);
  };

  return (
    <div className="wp-root" ref={rootRef} data-open={open ? 'true' : undefined}>
      <div className="wp-controls">
        <button
          type="button"
          className="wp-nav"
          onClick={() => go(addDays(week.from, -7))}
          disabled={disabled}
          aria-label={t('Previous week')}
        >
          {isRtl ? <ChevronRight size={16} aria-hidden /> : <ChevronLeft size={16} aria-hidden />}
        </button>

        <button
          type="button"
          className="drp-trigger wp-trigger"
          onClick={() => !disabled && setOpen((prev) => !prev)}
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open}
        >
          <CalendarDays size={16} aria-hidden />
          <span className="drp-trigger-text">{describeWeek(week.from, formatOptions)}</span>
        </button>

        <button
          type="button"
          className="wp-nav"
          onClick={() => go(addDays(week.from, 7))}
          disabled={disabled}
          aria-label={t('Next week')}
        >
          {isRtl ? <ChevronLeft size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
        </button>

        {!isThisWeek && (
          <button
            type="button"
            className="wp-today"
            onClick={() => go(new Date())}
            disabled={disabled}
          >
            {t('This week')}
          </button>
        )}
      </div>

      {open && (
        <div className="drp-popover wp-popover" role="dialog" aria-label={t('Pick a week')}>
          <div className="drp-calendar">
            <DayPicker
              mode="single"
              selected={week.from}
              onSelect={pickDay}
              defaultMonth={week.from}
              weekStartsOn={0}
              dir={isRtl ? 'rtl' : 'ltr'}
              locale={lang === 'ar' ? dayPickerAr : undefined}
              modifiers={{ week: { from: week.from, to: week.to } }}
              modifiersClassNames={{ week: 'wp-week-day' }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

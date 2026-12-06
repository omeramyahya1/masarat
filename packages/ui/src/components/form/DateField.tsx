import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { toSudanDateTime } from '@masarat/shared/settings'
import { toWesternDigits } from '../../lib/format'
import { POPOVER_CLASS, placeNear } from '../../lib/popover'

// Dates are typed and shown as DD/MM/YYYY and times as HH:MM (24-hour) in both languages, whatever
// the browser's locale: the browser's own date inputs follow the computer's settings instead. The
// values stay the system's: "YYYY-MM-DD", "HH:MM" and "YYYY-MM-DDTHH:MM".

interface CommonProps {
  id?: string
  // Marks the input red (the caller shows the message, FieldError)
  invalid?: boolean
  describedBy?: string
  ariaLabel?: string
  // The smaller inputs of the filter bars
  compact?: boolean
  disabled?: boolean
}

const inputClass = (compact?: boolean): string =>
  `input tabular-nums ${compact ? 'h-9 py-1.5 text-sm' : ''}`

// "05/12/2026" ⇄ "2026-12-05"
const toDayText = (iso: string): string =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : ''

function fromDayText(text: string): string {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text)
  if (!match) return ''
  const [, d, m, y] = match
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  return date.getUTCMonth() === Number(m) - 1 &&
    date.getUTCDate() === Number(d) &&
    Number(y) >= 1900
    ? `${y}-${m}-${d}`
    : ''
}

const fromTimeText = (text: string): string => {
  const match = /^(\d{2}):(\d{2})$/.exec(text)
  return match && Number(match[1]) < 24 && Number(match[2]) < 60 ? text : ''
}

// What's typed, reshaped as it's typed: digits only (Arabic ones too), the separators added by
// themselves, and a separator typed after a single digit pads it ("5/" → "05/")
function mask(raw: string, previous: string, separator: string, sizes: readonly number[]): string {
  const growing = raw.length > previous.length
  const segments = toWesternDigits(raw).split(separator)
  const max = sizes.reduce((a, b) => a + b, 0)
  const digits = segments
    .map((segment, i) => {
      const d = segment.replace(/\D/g, '')
      return i < segments.length - 1 && i < sizes.length - 1 && d.length === 1 ? `0${d}` : d
    })
    .join('')
    .slice(0, max)
  let text = ''
  let start = 0
  sizes.forEach((size, i) => {
    if (i > 0 && (digits.length > start || (digits.length === start && growing && start > 0))) {
      text += separator
    }
    text += digits.slice(start, start + size)
    start += size
  })
  // A separator added after the last digit only while typing forward
  return growing ? text : text.replace(new RegExp(`\\${separator}$`), '')
}

// Keeps the typed text in step with a value set from outside (a suggestion, a reset), without
// overwriting what's being typed while it isn't a whole date yet
function useTypedText(
  value: string,
  show: (value: string) => string
): [string, (text: string, emitted: string) => void] {
  const [text, setText] = useState(() => show(value))
  const [emitted, setEmitted] = useState(value)
  if (value !== emitted) {
    setEmitted(value)
    setText(show(value))
  }
  return [
    text,
    (next, value) => {
      setText(next)
      setEmitted(value)
    }
  ]
}

// The month shown by the calendar, and the day picked from it
function Calendar({
  value,
  min,
  max,
  onPick
}: {
  value: string
  min?: string
  max?: string
  onPick: (iso: string) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const locale = i18n.language === 'ar' ? 'ar-SD-u-nu-latn' : 'en-US'
  // Today in Sudan, when the calendar opens
  const [today] = useState(() => toSudanDateTime(Date.now()).slice(0, 10))
  const start = value || today
  const [view, setView] = useState({
    year: Number(start.slice(0, 4)),
    month: Number(start.slice(5, 7)) - 1
  })
  const first = new Date(Date.UTC(view.year, view.month, 1))
  const days = new Date(Date.UTC(view.year, view.month + 1, 0)).getUTCDate()
  const title = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  // Sunday first; 4 January 2026 was a Sunday
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' })
  const weekdays = Array.from({ length: 7 }, (_, i) => weekday.format(Date.UTC(2026, 0, 4 + i)))
  const step = (by: number): void =>
    setView(({ year, month }) => {
      const next = new Date(Date.UTC(year, month + by, 1))
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() }
    })
  const iso = (day: number): string =>
    `${view.year}-${String(view.month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`

  return (
    <div className="flex w-64 flex-col gap-2 p-3">
      <div className="flex items-center justify-between">
        <button
          type="button"
          className="icon-btn"
          aria-label={t('common.previousMonth')}
          onClick={() => step(-1)}
        >
          <ChevronLeft size={16} className="rtl:-scale-x-100" />
        </button>
        <span className="text-sm font-semibold text-stone-800">{title.format(first)}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('common.nextMonth')}
          onClick={() => step(1)}
        >
          <ChevronRight size={16} className="rtl:-scale-x-100" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
        {weekdays.map((name, i) => (
          <span key={i} className="py-1 font-medium text-stone-400" aria-hidden>
            {name}
          </span>
        ))}
        {Array.from({ length: first.getUTCDay() }, (_, i) => (
          <span key={`gap-${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const day = iso(i + 1)
          const selected = day === value
          const outside = Boolean((min && day < min) || (max && day > max))
          return (
            <button
              key={day}
              type="button"
              disabled={outside}
              aria-pressed={selected}
              aria-label={toDayText(day)}
              className={`rounded-md py-1.5 tabular-nums transition-colors disabled:text-stone-300 ${
                selected
                  ? 'bg-brand-700 font-semibold text-white'
                  : day === today
                    ? 'font-semibold text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50'
                    : 'text-stone-700 hover:bg-stone-100'
              }`}
              onClick={() => onPick(day)}
            >
              {i + 1}
            </button>
          )
        })}
      </div>
    </div>
  )
}

interface DateFieldProps extends CommonProps {
  // "YYYY-MM-DD", or '' while nothing whole is typed
  value: string
  onChange: (value: string) => void
  min?: string
  max?: string
}

// A date typed as DD/MM/YYYY, or picked from a calendar
export function DateField({
  id: idProp,
  value,
  onChange,
  min,
  max,
  invalid,
  describedBy,
  ariaLabel,
  compact,
  disabled
}: DateFieldProps): React.JSX.Element {
  const { t } = useTranslation()
  const generatedId = useId()
  const id = idProp ?? generatedId
  const popoverId = useId()
  const [text, setText] = useTypedText(value, toDayText)
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  // Follows the popover opening and closing; closed when the page scrolls, since it wouldn't
  // follow its field
  useEffect(() => {
    const popover = popoverRef.current
    if (!popover) return
    const onToggle = (e: Event): void => setOpen((e as ToggleEvent).newState === 'open')
    popover.addEventListener('toggle', onToggle)
    return () => popover.removeEventListener('toggle', onToggle)
  }, [])
  // Placed once the calendar is drawn, and again when its size changes (a month of six weeks)
  useLayoutEffect(() => {
    const popover = popoverRef.current
    const anchor = anchorRef.current
    if (!open || !popover || !anchor) return
    placeNear(popover, anchor)
    const observer = new ResizeObserver(() => placeNear(popover, anchor))
    observer.observe(popover.firstElementChild ?? popover)
    return () => observer.disconnect()
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (e: Event): void => {
      if (!popoverRef.current?.contains(e.target as Node)) popoverRef.current?.hidePopover()
    }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const type = (raw: string): void => {
    const next = mask(raw, text, '/', [2, 2, 4])
    const iso = fromDayText(next)
    const allowed = iso && !(min && iso < min) && !(max && iso > max) ? iso : ''
    setText(next, allowed)
    if (allowed !== value) onChange(allowed)
  }

  return (
    <div ref={anchorRef} className="relative">
      <input
        id={id}
        className={`${inputClass(compact)} pe-9 rtl:text-right`}
        dir="ltr"
        inputMode="numeric"
        autoComplete="off"
        placeholder={t('common.datePlaceholder')}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        value={text}
        onChange={(e) => type(e.target.value)}
      />
      <button
        type="button"
        className="absolute inset-y-0 end-0 flex w-9 items-center justify-center text-stone-400 hover:text-brand-700 disabled:opacity-50"
        aria-label={t('common.pickDate')}
        aria-expanded={open}
        popoverTarget={popoverId}
        disabled={disabled}
      >
        <CalendarDays size={16} />
      </button>
      <div ref={popoverRef} id={popoverId} popover="auto" className={`${POPOVER_CLASS} p-0`}>
        {open && (
          <Calendar
            value={value}
            min={min}
            max={max}
            onPick={(day) => {
              setText(toDayText(day), day)
              if (day !== value) onChange(day)
              popoverRef.current?.hidePopover()
              document.getElementById(id)?.focus()
            }}
          />
        )}
      </div>
    </div>
  )
}

interface TimeFieldProps extends CommonProps {
  // "HH:MM", or '' while nothing whole is typed
  value: string
  onChange: (value: string) => void
}

// A time of day typed as HH:MM, 24-hour
export function TimeField({
  id,
  value,
  onChange,
  invalid,
  describedBy,
  ariaLabel,
  compact,
  disabled
}: TimeFieldProps): React.JSX.Element {
  const [text, setText] = useTypedText(value, (v) => v)
  return (
    <input
      id={id}
      className={`${inputClass(compact)} rtl:text-right`}
      dir="ltr"
      inputMode="numeric"
      autoComplete="off"
      placeholder="HH:MM"
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      disabled={disabled}
      value={text}
      onChange={(e) => {
        const next = mask(e.target.value, text, ':', [2, 2])
        const time = fromTimeText(next)
        setText(next, time)
        if (time !== value) onChange(time)
      }}
    />
  )
}

interface DateTimeFieldProps extends CommonProps {
  // "YYYY-MM-DDTHH:MM" (Sudan's wall-clock time), or '' while either part is incomplete
  value: string
  onChange: (value: string) => void
  // The time input's accessible name ("Departure time"); the date input takes the field's label
  timeLabel?: string
}

// A date and a time side by side, one value
export function DateTimeField({
  id,
  value,
  onChange,
  invalid,
  describedBy,
  compact,
  disabled,
  timeLabel
}: DateTimeFieldProps): React.JSX.Element {
  const { t } = useTranslation()
  // Each part is kept while the other is still being typed
  const [parts, setParts] = useState(() => ({
    date: value.slice(0, 10),
    time: value.slice(11, 16)
  }))
  const [emitted, setEmitted] = useState(value)
  // A value set from outside (a suggestion, a reset to empty) replaces both parts; what this field
  // emitted itself, a partial date or time included, is already in them
  if (value !== emitted) {
    setEmitted(value)
    setParts({ date: value.slice(0, 10), time: value.slice(11, 16) })
  }
  const update = (next: { date: string; time: string }): void => {
    setParts(next)
    const combined = next.date && next.time ? `${next.date}T${next.time}` : ''
    setEmitted(combined)
    if (combined !== value) onChange(combined)
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-2">
      <DateField
        id={id}
        value={parts.date}
        invalid={invalid && !parts.date ? true : invalid}
        describedBy={describedBy}
        compact={compact}
        disabled={disabled}
        onChange={(date) => update({ ...parts, date })}
      />
      <TimeField
        value={parts.time}
        ariaLabel={timeLabel ?? t('common.time')}
        invalid={invalid}
        describedBy={describedBy}
        compact={compact}
        disabled={disabled}
        onChange={(time) => update({ ...parts, time })}
      />
    </div>
  )
}

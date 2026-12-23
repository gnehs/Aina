import '../base.css'
import '../Field.css'
import '../select.css'
import './date.css'
import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from '@ui-sdk/react/calendar'
import ChevronLeft from 'lucide-react/icons/chevron-left'
import ChevronRight from 'lucide-react/icons/chevron-right'
import { useState } from 'react'
import { keepEscapeToTheList } from '../select-escape'
import { text } from '../text'
import { localDay, within } from './day'

keepEscapeToTheList()

const t = text.date
const months = Array.from({ length: 12 }, (_, i) => i + 1)

export type DateCalendarProps = {
  /** `2026-04-01`, or null for none. The month shown follows it when it changes. */
  value: string | null
  min?: string
  max?: string
  onPick: (day: string) => void
  /** Also call onPick for the day that is already chosen. */
  again?: boolean
}

/** The one month grid of Aina: the database's date cell and DateInput draw the same. */
export function DateCalendar({ value, min, max, onPick, again }: DateCalendarProps) {
  const today = localDay()
  const [first, last] = [min?.slice(0, 7), max?.slice(0, 7)]
  const startOf = (day: string) => day.slice(0, 7)
  const [month, setMonth] = useState(() => startOf(value || within(today, min, max)))
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    if (value) setMonth(startOf(value))
  }
  const [year, ofYear] = month.split('-').map(Number) as [number, number]
  const from = min ? Number(min.slice(0, 4)) : Math.min(1900, year)
  const to = Math.max(from, max ? Number(max.slice(0, 4)) : Math.max(Number(today.slice(0, 4)) + 50, year))
  const jump = (y: number, m: number) => setMonth(within(`${y}-${String(m).padStart(2, '0')}`, first, last))

  return (
    <Calendar
      className="aina-calendar"
      aria-label={t.calendar}
      value={value || null}
      month={month}
      onMonthChange={setMonth}
      min={min || undefined}
      max={max || undefined}
      today={today}
      locale="zh-TW"
      weekStartsOn={1}
      weekdayFormat="narrow"
      deselectable={again}
      onValueChange={(next) => {
        if (typeof next === 'string') onPick(next)
        else if (again && value) onPick(value)
      }}
    >
      <div className="aina-calendar-head">
        <CalendarPrevious className="aina-calendar-step" aria-label={t.previousMonth}>
          <ChevronLeft aria-hidden="true" />
        </CalendarPrevious>
        <CalendarHeading className="aina-calendar-said" />
        <span className="aina-calendar-jump">
          <select
            className="aina-input aina-select aina-calendar-year"
            aria-label={t.year}
            form="aina-none"
            value={year}
            onChange={(e) => jump(Number(e.currentTarget.value), ofYear)}
          >
            {Array.from({ length: to - from + 1 }, (_, i) => from + i).map((y) => (
              <option key={y} value={y}>
                {t.yearName(y)}
              </option>
            ))}
          </select>
          <select
            className="aina-input aina-select aina-calendar-month"
            aria-label={t.month}
            form="aina-none"
            value={ofYear}
            onChange={(e) => jump(year, Number(e.currentTarget.value))}
          >
            {months.map((m) => {
              const at = `${year}-${String(m).padStart(2, '0')}`
              return (
                <option key={m} value={m} disabled={Boolean((first && at < first) || (last && at > last))}>
                  {t.monthName(m)}
                </option>
              )
            })}
          </select>
        </span>
        <CalendarNext className="aina-calendar-step" aria-label={t.nextMonth}>
          <ChevronRight aria-hidden="true" />
        </CalendarNext>
      </div>
      <CalendarGrid>
        <CalendarWeekdays>{(index) => <CalendarWeekday index={index} />}</CalendarWeekdays>
        <CalendarWeeks>
          {(cell) => (
            <CalendarDay className="aina-day" value={cell.date}>
              {Number(cell.date.slice(8))}
            </CalendarDay>
          )}
        </CalendarWeeks>
      </CalendarGrid>
    </Calendar>
  )
}

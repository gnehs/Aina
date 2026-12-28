import './base.css'
import './Day.css'
import { localDay, parts } from './date/day'
import { Lead } from './Figure'
import { text } from './text'

/** A day to find a record by: its number large, its weekday under it, and its month where that is not this one. */
export function Day({ day }: { day: string }) {
  const { month, date, weekday } = parts(day)
  return (
    <span className="aina-dated">
      {day.slice(0, 7) === localDay().slice(0, 7) ? null : <small>{text.date.monthName(month)}</small>}
      <strong>{String(date).startsWith('1') ? <Lead>{String(date)}</Lead> : date}</strong>
      <small>{text.date.week(text.date.weekdays[weekday] ?? '')}</small>
    </span>
  )
}

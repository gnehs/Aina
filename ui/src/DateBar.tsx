import './base.css'
import './strip.css'
import './DateBar.css'
import { useEffect, useId, useRef } from 'react'
import { daysOf, localDay, parts } from './date/day'
import { text } from './text'
import type { DateBarProps } from './types'

export function DateBar({ label, dates, value, onChange }: DateBarProps) {
  const name = useId()
  const strip = useRef<HTMLDivElement>(null)
  const days = daysOf(dates)
  const picked = value.slice(0, 10)
  const today = localDay()
  const fallback = days.includes(today) ? today : days[0]
  const change = useRef(onChange)
  change.current = onChange

  useEffect(() => {
    if (fallback && !days.includes(picked)) change.current(fallback)
  })

  // The picked day is brought into the strip, moving only the strip and only when it is outside it.
  useEffect(() => {
    const box = days.length ? strip.current : null
    const day = box?.querySelector<HTMLElement>(`[data-day="${picked}"]`)
    if (!box || !day) return
    const hidden =
      day.offsetLeft < box.scrollLeft || day.offsetLeft + day.offsetWidth > box.scrollLeft + box.clientWidth
    if (hidden) box.scrollLeft = day.offsetLeft - (box.clientWidth - day.offsetWidth) / 2
  }, [picked, days.length])

  return (
    <fieldset className="aina-pills aina-datebar">
      <legend className="aina-sr">{label}</legend>
      <div className="aina-strip" ref={strip}>
        {days.map((day, i) => {
          const { month, date, weekday } = parts(day)
          const before = days[i - 1]
          const newMonth = !before || before.slice(0, 7) !== day.slice(0, 7)
          const spoken = text.date.spoken(month, date, text.date.weekdays[weekday] ?? '', day === today)
          return (
            <label
              key={day}
              className="aina-pill aina-datebar-day"
              data-day={day}
              data-today={day === today || undefined}
            >
              <input
                type="radio"
                name={name}
                aria-label={spoken}
                aria-current={day === today ? 'date' : undefined}
                checked={day === picked}
                onChange={() => onChange(day)}
              />
              <span aria-hidden="true">{text.date.weekdays[weekday]}</span>
              <strong aria-hidden="true">{newMonth ? text.date.short(month, date) : date}</strong>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

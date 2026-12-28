import './base.css'
import './strip.css'
import './DateBar.css'
import { Fragment, useEffect, useId, useRef } from 'react'
import { daysOf, localDay, parts } from './date/day'
import { pageLook } from './look'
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

  if (pageLook()) {
    const at = days.includes(picked) ? parts(picked) : null
    return (
      <fieldset className="aina-pills aina-week">
        <legend className="aina-sr">{label}</legend>
        <div className="aina-strip" ref={strip} data-few={days.length <= 7 || undefined}>
          {days.map((day, i) => {
            const { month, date, weekday } = parts(day)
            const week = text.date.weekdays[weekday] ?? ''
            const newMonth = i > 0 && days[i - 1]?.slice(0, 7) !== day.slice(0, 7)
            return (
              <Fragment key={day}>
                {newMonth ? (
                  <span className="aina-week-month" aria-hidden="true">
                    {text.date.axisMonth(month)}
                  </span>
                ) : null}
                <label className="aina-weekday" data-day={day} data-today={day === today || undefined}>
                  <input
                    type="radio"
                    name={name}
                    aria-label={text.date.spoken(month, date, week, day === today)}
                    aria-current={day === today ? 'date' : undefined}
                    checked={day === picked}
                    onChange={() => onChange(day)}
                  />
                  <span aria-hidden="true">{week}</span>
                  <strong aria-hidden="true">{date}</strong>
                </label>
              </Fragment>
            )
          })}
        </div>
        {at ? (
          <p className="aina-week-full">
            {text.date.monthDay(at.month, at.date)}
            <span>{text.date.weekday(text.date.weekdays[at.weekday] ?? '')}</span>
            {picked === today ? <span>{text.date.today}</span> : null}
          </p>
        ) : null}
      </fieldset>
    )
  }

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

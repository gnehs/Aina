/** The calendar as a list: from today on, a group for each day that has something. */
import { Button } from '@aina/ui'
import { type KeyboardEvent, type ReactNode, useRef } from 'react'
import type { DayRange } from '../../../../server/src/kinds/database/events'
import type { OptionColor } from '../../../../server/src/kinds/database/model'
import { text } from '../../text'
import { dataAttrs } from '../dom'
import { clampDay, type Dates, dayNumber, dayOf, dragDates } from '../kinds/database/dates'
import { useMoved } from '../kinds/database/laid'
import { monthDay, STEPS } from '../kinds/database/Month'
import { showDate } from '../kinds/database/values'
import { type Item, isWidest, type ListDay, LONGEST_DAYS, type Span } from './items'

const t = text.calendar

export type Shown = {
  readonly title: string
  readonly color: OptionColor | undefined
  /** The database it is from, and its table where the database has more than one on the calendar. */
  readonly from: string
  readonly movable: boolean
}

export function Agenda({
  days,
  today,
  span,
  read,
  shownAs,
  onOpen,
  onMove,
  onWiden,
  head,
  empty,
}: {
  days: readonly ListDay[]
  today: string
  span: Span
  /** The days that have been read, and whether they are all of those asked for. */
  read: { readonly days: DayRange; readonly current: boolean }
  shownAs: (item: Item) => Shown
  onOpen: (id: string) => void
  onMove: (id: string, to: Dates, from: Dates) => void
  onWiden: (which: keyof Span) => void
  /** Stands beside the title. */
  head: ReactNode
  /** Whether to say so when no day has anything: not where something else already says why. */
  empty: boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const { said, moved } = useMoved(root)
  const widest = isWidest(span)
  /** The year is said only where it is not the one of the day beside it. */
  const short = (day: string, beside: string) =>
    day.slice(0, 4) === beside.slice(0, 4) ? monthDay(day) : showDate(day)

  return (
    <div className="cal-list" ref={root}>
      <div className="db-laid-head">
        <h2 className="db-laid-title">{t.agenda}</h2>
        {head}
      </div>
      <div className="cal-days">
        {widest ? null : (
          <Button small variant="ghost" className="cal-widen" onClick={() => onWiden('back')}>
            {t.earlier}
          </Button>
        )}
        <p className="cal-note cal-reach" role="status">
          {read.days.from < today ? t.since(showDate(read.days.from)) : ''}
        </p>
        {days.map(({ day, entries }) => (
          <section key={day} className="cal-day" aria-labelledby={`cal-${day}`} {...dataAttrs({ 'data-day': day })}>
            <h3 id={`cal-${day}`}>{day === today ? text.joins.details([t.today, showDate(day)]) : showDate(day)}</h3>
            <ul>
              {entries.map(({ item, until }) => {
                const { title, color, from, movable } = shownAs(item)
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="cal-item"
                      data-row={item.id}
                      aria-description={movable ? text.database.views.monthKeys : undefined}
                      onClick={() => onOpen(item.id)}
                      onKeyDown={(e: KeyboardEvent) => {
                        const by = STEPS[e.key]
                        if (!movable || !e.shiftKey || by === undefined) return
                        e.preventDefault()
                        const had: Dates = { start: item.start, end: item.end ?? null }
                        const days = dayOf(clampDay(dayNumber(item.start) + by))
                        const to = dragDates(had, 'whole', dayNumber(days) - dayNumber(item.start))
                        onMove(item.id, to, had)
                        moved(item.id, title, to.start)
                      }}
                    >
                      <i className="db-dot" aria-hidden="true" {...dataAttrs({ 'data-color': color })} />
                      <span className="cal-time">{item.start.slice(11) || t.allDay}</span>
                      <span className="cal-name">{title}</span>
                      <span className="cal-from">{from}</span>
                      {until ? <span className="cal-until">{t.until(short(until, day))}</span> : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {empty && days.length === 0 && read.current ? <p className="cal-note">{t.nothingAhead(span.ahead)}</p> : null}
        <p className="cal-note cal-reach" role="status">
          {t.through(showDate(dayOf(dayNumber(read.days.to) - 1)))}
        </p>
        {widest ? (
          <p className="cal-note">{t.widest(LONGEST_DAYS)}</p>
        ) : (
          <Button small variant="ghost" className="cal-widen" onClick={() => onWiden('ahead')}>
            {t.later}
          </Button>
        )}
      </div>
      {said}
    </div>
  )
}

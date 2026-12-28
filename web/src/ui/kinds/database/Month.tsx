import { AinaIcon, Button, IconButton } from '@aina/ui'
/** Things on a calendar, a month at a time. */
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { text } from '../../../text'
import { dataAttrs } from '../../dom'
import { useToday } from '../../hooks'
import { BodyMark } from './body'
import { clampDay, type Dates, dayNumber, dayOf, dragDates, monthFrom, weeksOf } from './dates'
import { startDrag } from './drag'
import { RowList, useMoved } from './laid'
import { type CalendarItem, itemsOn, layoutMonth, nearestTo, type Segment, spanOf, touches } from './month-layout'
import { showDate } from './values'

const t = text.database.views
const ITEM = 26
/** The day's number, and room to breathe under the last item. */
const DAY_HEAD = 34
export const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

/** What a month says of what is on it. `nearest` is left out by one that always opens on this month. */
export type MonthWords = {
  day(date: string, n: number): string
  addOn(date: string): string
  moreOn(n: number): string
  listCut(n: number): string
  nothing: string
  nearest?(day: string): string
  /** Said of what has no time, in the list of all of a day; without it that list has names only. */
  allDay?: string
}

export const monthDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`

export function Month({
  items,
  compact,
  onOpen,
  onMove,
  onAdd,
  memory,
  tools,
  words = t,
  onMonth,
}: {
  items: readonly CalendarItem[]
  compact: boolean
  onOpen: (id: string) => void
  /** Where something was taken to, with as many days and the same times as it had. */
  onMove: (id: string, to: Dates, from: Dates) => void
  /** Adds something on a day. Without it no day has a button for that. */
  onAdd?: ((day: string) => void) | undefined
  /** Where it was left, written as it changes, for one that may be drawn anew at any moment. */
  memory?: { month?: string; picked?: string } | undefined
  /** Stands after the buttons that turn the months. */
  tools?: ReactNode
  words?: MonthWords
  /** Told which month is shown, by its first day, at first and at every turn. */
  onMonth?: ((month: string) => void) | undefined
}) {
  const now = useToday()
  const root = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const [carried, setCarried] = useState<CalendarItem | null>(null)
  const { said, moved } = useMoved(root)
  /** Opens where there is something to see: this month, or the nearest one that has anything. */
  const [opened] = useState(() => (words.nearest ? (nearestTo(items, monthFrom(now)) ?? now) : now))
  const [month, setMonth] = useState(() => memory?.month ?? monthFrom(opened))
  const [picked, setPicked] = useState(() => memory?.picked ?? opened)
  useLayoutEffect(() => {
    if (memory) Object.assign(memory, { month, picked })
  }, [memory, month, picked])
  useLayoutEffect(() => onMonth?.(month), [month, onMonth])
  const weeks = useMemo(() => weeksOf(month), [month])
  const nearest = useMemo(() => nearestTo(items, month), [items, month])

  const [room, setRoom] = useState(3)
  useLayoutEffect(() => {
    const el = grid.current
    if (!el) return
    const measure = () => setRoom(Math.max(1, Math.floor((el.scrollHeight / weeks.length - DAY_HEAD) / ITEM)))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [weeks.length])

  const layout = useMemo(() => layoutMonth(weeks, items, room), [weeks, items, room])
  const agenda = useMemo(() => (compact ? itemsOn(picked, items) : []), [compact, picked, items])

  const move = ({ id, title, start, end }: CalendarItem, days: number): Dates => {
    const from: Dates = { start, end: end ?? null }
    if (days === 0) return from
    const next = dragDates(from, 'whole', days)
    onMove(id, next, from)
    moved(id, title, next.start)
    return next
  }
  /** The day drawn under a point. A bar lies over days other than the one it is inside, so it is asked by place. */
  const dayAt = (x: number, y: number) => {
    if (!grid.current?.contains(document.elementFromPoint(x, y))) return null
    return (
      [...grid.current.querySelectorAll<HTMLElement>('[data-day]')].find((cell) => {
        const box = cell.getBoundingClientRect()
        return x >= box.left && x < box.right && y >= box.top && y < box.bottom
      }) ?? null
    )
  }
  const show = (day: string) => {
    setMonth(monthFrom(day))
    setPicked(day)
  }

  /** When something is, beside its name in the list of a day. */
  const timeOf = (item: CalendarItem) => {
    const [first, last] = spanOf(item)
    if (last.slice(0, 10) > first.slice(0, 10)) return `${monthDay(first)}–${monthDay(last)}`
    return item.start.slice(11) || words.allDay
  }

  /** `segment` is the piece of a bar, in the month; anything else is one day's button. */
  const eventButton = (item: CalendarItem, day: string, segment?: Segment) => {
    const [first, last] = spanOf(item)
    const long = last.slice(0, 10) > first.slice(0, 10)
    const bar = long ? segment : undefined
    const rest = bar ? !bar.lead : false
    const time = item.start.slice(11)
    return (
      <button
        key={item.id}
        type="button"
        className="db-event"
        data-row={item.id}
        {...dataAttrs({
          'data-carried': carried?.id === item.id,
          'data-color': item.color,
          'data-bar': !!bar,
          'data-before': bar?.before,
          'data-after': bar?.after,
        })}
        style={bar ? ({ '--days': bar.days } as CSSProperties) : undefined}
        tabIndex={rest ? -1 : undefined}
        aria-hidden={rest || undefined}
        aria-label={
          long || item.from
            ? text.joins.details(
                [
                  time && !long ? time : '',
                  item.title,
                  long ? t.span(showDate(first), showDate(last)) : '',
                  item.from ?? '',
                ].filter(Boolean),
              )
            : undefined
        }
        aria-description={item.movable ? t.monthKeys : undefined}
        onClick={() => onOpen(item.id)}
        onMouseDown={rest ? (e) => e.preventDefault() : undefined}
        onKeyDown={(e: KeyboardEvent) => {
          const by = STEPS[e.key]
          if (!item.movable || !e.shiftKey || by === undefined) return
          e.preventDefault()
          const to = dayOf(clampDay(dayNumber(day) + by))
          setPicked(to)
          // The month is turned only when the item is no longer on it: `to` may be in another while the rest is here.
          if (!touches(spanOf(move(item, by)), month)) setMonth(monthFrom(to))
        }}
        onPointerDown={(e) => {
          if (!item.movable) return
          // Taken by the day under the hand, which in the middle of a bar is not where it starts.
          const grabbed = dayAt(e.clientX, e.clientY)?.dataset.day ?? day
          let over: HTMLElement | null = null
          const mark = (el: HTMLElement | null) => {
            if (over === el) return
            if (over) delete over.dataset.over
            if (el) el.dataset.over = ''
            over = el
          }
          startDrag(e, {
            onStart: () => setCarried(item),
            onMove({ x, y }) {
              ghost.current?.style.setProperty('translate', `${x + 8}px ${y + 8}px`)
              mark(dayAt(x, y))
            },
            onEnd(drop) {
              const to = over?.dataset.day
              mark(null)
              setCarried(null)
              if (drop && to) move(item, dayNumber(to) - dayNumber(grabbed))
            },
          })
        }}
      >
        {bar?.before ? <AinaIcon name="alt-arrow-left" /> : null}
        {long && !segment ? (
          <span className="db-event-time">{`${monthDay(first)}–${monthDay(last)}`}</span>
        ) : time && !bar?.before ? (
          <span className="db-event-time">{time}</span>
        ) : null}
        <span className="db-event-name">{item.title}</span>
        <BodyMark rowId={item.id} />
        {bar?.after ? <AinaIcon name="alt-arrow-right" /> : null}
      </button>
    )
  }
  const add = (day: string) =>
    onAdd ? (
      <IconButton className="db-day-add" label={words.addOn(showDate(day))} onClick={() => onAdd(day)}>
        <AinaIcon name="add" />
      </IconButton>
    ) : null

  return (
    <div className="db-month" ref={root} {...dataAttrs({ 'data-compact': compact })}>
      <div className="db-laid-head">
        <h2 className="db-laid-title" aria-live="polite">
          {t.month(month)}
        </h2>
        <IconButton label={text.database.edit.previousMonth} onClick={() => setMonth(monthFrom(month, -1))}>
          <AinaIcon name="alt-arrow-left" />
        </IconButton>
        <IconButton label={text.database.edit.nextMonth} onClick={() => setMonth(monthFrom(month, 1))}>
          <AinaIcon name="alt-arrow-right" />
        </IconButton>
        <Button small onClick={() => show(now)}>
          {text.database.edit.today}
        </Button>
        {nearest && words.nearest ? (
          <Button small variant="ghost" onClick={() => show(nearest)}>
            {words.nearest(nearest)}
          </Button>
        ) : null}
        {tools}
      </div>
      <div className="db-weekdays" aria-hidden="true">
        {t.weekdays.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="db-days" ref={grid} style={{ '--weeks': weeks.length } as CSSProperties}>
        {layout.flat().map(({ day, all, slots, more }) => {
          const facts = {
            'data-day': day,
            ...dataAttrs({ 'data-outside': !day.startsWith(month.slice(0, 7)), 'data-today': day === now }),
          }
          const label = words.day(showDate(day), all.length)
          const number = <span className="db-day-number">{Number(day.slice(8))}</span>
          if (compact) {
            return (
              <button
                key={day}
                type="button"
                className="db-day-cell"
                {...facts}
                aria-pressed={day === picked}
                aria-label={label}
                onClick={() => setPicked(day)}
              >
                {number}
                <span className="db-dots" aria-hidden="true">
                  {all.slice(0, 3).map(({ id, color }) => (
                    <i key={id} {...dataAttrs({ 'data-color': color })} />
                  ))}
                </span>
              </button>
            )
          }
          return (
            // biome-ignore lint/a11y/useSemanticElements: a day is a group of rows, not of form fields
            <div key={day} className="db-day-cell" role="group" aria-label={label} {...facts}>
              <div className="db-day-head">
                {add(day)}
                {number}
              </div>
              {slots.map((slot, layer) =>
                // biome-ignore lint/suspicious/noArrayIndexKey: a layer with nothing in it is only its place
                slot ? eventButton(slot.item, day, slot) : <span key={layer} className="db-gap" />,
              )}
              {more ? (
                <Popover presentation="popover">
                  <PopoverTrigger className="db-day-more">{words.moreOn(more)}</PopoverTrigger>
                  <PopoverContent className="aina-popover db-popover" sideOffset={4}>
                    <PopoverTitle className="aina-popover-title">{showDate(day)}</PopoverTitle>
                    <RowList
                      items={words.allDay ? all.map((item) => ({ ...item, time: timeOf(item) })) : all}
                      onOpen={onOpen}
                      cut={words.listCut}
                    />
                  </PopoverContent>
                </Popover>
              ) : null}
            </div>
          )
        })}
      </div>
      {compact ? (
        <div className="db-agenda">
          <div className="db-agenda-head">
            <h3>{showDate(picked)}</h3>
            {add(picked)}
          </div>
          {agenda.slice(0, 100).map((x) => eventButton(x, picked))}
          {agenda.length ? null : <p className="db-note">{words.nothing}</p>}
        </div>
      ) : null}
      {carried ? (
        <div className="db-ghost" ref={ghost} aria-hidden="true">
          {carried.title}
        </div>
      ) : null}
      {said}
    </div>
  )
}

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
import { clampDay, dayNumber, dayOf, monthFrom, onDay, today, weeksOf } from './dates'
import { startDrag } from './drag'
import { RowList, useMoved } from './laid'
import type { CalendarItem } from './month-layout'
import { showDate } from './values'

const t = text.database.views
const ITEM = 26
/** The day's number, and room to breathe under the last item. */
const DAY_HEAD = 34
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

/** Where to look when `month` has nothing: the nearest day that has. */
function nearestTo(days: Iterable<string>, month: string): string | null {
  const from = dayNumber(month)
  let best: string | null = null
  for (const day of days) {
    if (day.startsWith(month.slice(0, 7))) return null
    if (best === null || Math.abs(dayNumber(day) - from) < Math.abs(dayNumber(best) - from)) best = day
  }
  return best
}

export function Month({
  items,
  compact,
  onOpen,
  onMove,
  onAdd,
  memory,
  tools,
}: {
  items: readonly CalendarItem[]
  compact: boolean
  onOpen: (id: string) => void
  onMove: (id: string, from: string, to: string) => void
  /** Adds something on a day. Without it no day has a button for that. */
  onAdd?: ((day: string) => void) | undefined
  /** Where it was left, written as it changes, for one that may be drawn anew at any moment. */
  memory?: { month?: string; picked?: string } | undefined
  /** Stands after the buttons that turn the months. */
  tools?: ReactNode
}) {
  const now = today()
  const root = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const [carried, setCarried] = useState<CalendarItem | null>(null)
  const { said, moved } = useMoved(root)
  const byDay = useMemo(() => {
    const days = new Map<string, CalendarItem[]>()
    for (const item of items) {
      const day = item.start.slice(0, 10)
      const list = days.get(day)
      if (list) list.push(item)
      else days.set(day, [item])
    }
    const time = (item: CalendarItem) => item.start.slice(11)
    for (const list of days.values()) list.sort((a, b) => (time(a) < time(b) ? -1 : time(a) > time(b) ? 1 : 0))
    return days
  }, [items])

  /** Opens where there is something to see: this month, or the nearest one that has anything. */
  const [opened] = useState(() => nearestTo(byDay.keys(), monthFrom(now)) ?? now)
  const [month, setMonth] = useState(() => memory?.month ?? monthFrom(opened))
  const [picked, setPicked] = useState(() => memory?.picked ?? opened)
  useLayoutEffect(() => {
    if (memory) Object.assign(memory, { month, picked })
  }, [memory, month, picked])
  const weeks = useMemo(() => weeksOf(month), [month])
  const nearest = useMemo(() => nearestTo(byDay.keys(), month), [byDay, month])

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

  const move = ({ id, title, start }: CalendarItem, day: string) => {
    if (start.startsWith(day)) return
    const next = onDay(start, day)
    onMove(id, start, next)
    moved(id, title, next)
  }
  const show = (day: string) => {
    setMonth(monthFrom(day))
    setPicked(day)
  }

  const eventButton = (item: CalendarItem, day: string) => (
    <button
      key={item.id}
      type="button"
      className="db-event"
      data-row={item.id}
      {...dataAttrs({ 'data-carried': carried?.id === item.id })}
      aria-description={item.movable ? t.monthKeys : undefined}
      onClick={() => onOpen(item.id)}
      onKeyDown={(e: KeyboardEvent) => {
        const by = STEPS[e.key]
        if (!item.movable || !e.shiftKey || by === undefined) return
        e.preventDefault()
        const to = dayOf(clampDay(dayNumber(day) + by))
        show(to)
        move(item, to)
      }}
      onPointerDown={(e) => {
        if (!item.movable) return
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
            mark(document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-day]') ?? null)
          },
          onEnd(drop) {
            const to = over?.dataset.day
            mark(null)
            setCarried(null)
            if (drop && to) move(item, to)
          },
        })
      }}
    >
      {item.start.length > 10 ? <span className="db-event-time">{item.start.slice(11)}</span> : null}
      <span className="db-event-name">{item.title}</span>
    </button>
  )
  const add = (day: string) =>
    onAdd ? (
      <IconButton className="db-day-add" label={t.addOn(showDate(day))} onClick={() => onAdd(day)}>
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
        {nearest ? (
          <Button small variant="ghost" onClick={() => show(nearest)}>
            {t.nearest(nearest)}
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
        {weeks.flat().map((day) => {
          const list = byDay.get(day) ?? []
          const facts = {
            'data-day': day,
            ...dataAttrs({ 'data-outside': !day.startsWith(month.slice(0, 7)), 'data-today': day === now }),
          }
          const label = t.day(showDate(day), list.length)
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
                  {list.slice(0, 3).map(({ id }) => (
                    <i key={id} />
                  ))}
                </span>
              </button>
            )
          }
          const cut = list.length > room ? room - 1 : room
          return (
            // biome-ignore lint/a11y/useSemanticElements: a day is a group of rows, not of form fields
            <div key={day} className="db-day-cell" role="group" aria-label={label} {...facts}>
              <div className="db-day-head">
                {add(day)}
                {number}
              </div>
              {list.slice(0, cut).map((x) => eventButton(x, day))}
              {list.length > cut ? (
                <Popover presentation="popover">
                  <PopoverTrigger className="db-day-more">{t.moreOn(list.length - cut)}</PopoverTrigger>
                  <PopoverContent className="aina-popover db-popover" sideOffset={4}>
                    <PopoverTitle className="aina-popover-title">{showDate(day)}</PopoverTitle>
                    <RowList items={list} onOpen={onOpen} />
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
          {(byDay.get(picked) ?? []).slice(0, 100).map((x) => eventButton(x, picked))}
          {byDay.has(picked) ? null : <p className="db-note">{t.nothing}</p>}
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

import { AinaIcon, Button, IconButton } from '@aina/ui'
/** The rows as bars from one date to another. */
import {
  type CSSProperties,
  type PointerEvent,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import type { Column, TableRow } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { dataAttrs } from '../../dom'
import { BodyMark } from './body'
import {
  clampDay,
  type Dates,
  dayNumber,
  dayOf,
  dragDates,
  endDrawn,
  monthFrom,
  opensOn,
  today,
  weekdayOf,
} from './dates'
import { startDrag } from './drag'
import { type LaidProps, titleOf, Undated, useMoved } from './laid'
import { showDate } from './values'

const t = text.database.views
/** Pixels to a day. */
const scales = { day: 44, week: 18, month: 6 } as const
type Scale = keyof typeof scales
const scaleNames = Object.keys(scales) as Scale[]
/** Days drawn on either side of the one in focus. Dates further out are reached by going to them. */
const REACH = 1000
const OVERSCAN = 8
const HEAD = 52
/** How far the page scrolls before what is drawn sideways is worked out again. */
const CHUNK = 100

type Item = Dates & { readonly row: TableRow }
type Part = 'whole' | 'start' | 'end'

const monthDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`

function ticksOf(first: number, last: number, scale: Scale) {
  const days: { at: number; label: string }[] = []
  for (let n = first; scale !== 'month' && n <= last; n++) {
    if (scale === 'week' && weekdayOf(n) !== 1) continue
    const day = dayOf(clampDay(n))
    days.push({ at: n, label: scale === 'day' ? String(Number(day.slice(8))) : monthDay(day) })
  }
  const months: { at: number; days: number; label: string }[] = []
  for (let m = monthFrom(dayOf(clampDay(first))); dayNumber(m) <= last; ) {
    const next = monthFrom(m, 1)
    if (next === m) break
    months.push({ at: dayNumber(m), days: dayNumber(next) - dayNumber(m), label: t.month(m) })
    m = next
  }
  return { days, months }
}

export function Timeline({
  rows,
  columns,
  start: startColumn,
  end: endColumn,
  sorted,
  editable,
  compact,
  onOpen,
  onDates,
  still = false,
  memory,
}: LaidProps & {
  start: Column
  end: Column | undefined
  /** Whether the view puts the rows in an order; without one they go by when they start. */
  sorted: boolean
  /** `from`: the dates it was moved from. */
  onDates: (rowId: string, from: Dates, to: Dates) => void
  /** Where it was left, written as it changes, for one that may be drawn anew at any moment. */
  memory?: { scale?: Scale; day?: number; left?: number } | undefined
}) {
  const movable = editable && !still
  /** The scales are one group of radios for each timeline on the page. */
  const scaleGroup = useId()
  const endId = endColumn?.id
  const [items, undated] = useMemo(() => {
    const dated: Item[] = []
    const none: TableRow[] = []
    for (const row of rows) {
      const start = row.cells[startColumn.id]
      const end = endId && row.cells[endId]
      if (typeof start !== 'string') {
        none.push(row)
        continue
      }
      dated.push({ row, start, end: typeof end === 'string' ? end : null })
    }
    if (!sorted) dated.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
    return [dated, none] as const
  }, [rows, startColumn.id, endId, sorted])

  const now = dayNumber(today())
  const [scale, setScale] = useState<Scale>(memory?.scale ?? 'week')
  const px = scales[scale]
  /** Opens on today, or where the rows are when none is near. An object, so going to the same day again still goes there. */
  const [focus, setFocus] = useState(() => {
    if (memory?.day !== undefined) return { day: memory.day }
    const near = items.some((i) => Math.abs(dayNumber(i.start) - now) < 90)
    return { day: near || !items[0] ? now : dayNumber(items[0].start) }
  })
  const from = focus.day - REACH
  const [side, line] = compact ? [128, 48] : [200, 38]

  const scroller = useRef<HTMLDivElement>(null)
  const { said, moved } = useMoved(scroller)
  const [seen, setSeen] = useState({ row: 0, count: 30, left: 0, right: 2000 })
  const measure = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const next = {
      row: Math.max(0, Math.floor(el.scrollTop / line / 4) * 4 - OVERSCAN),
      count: Math.ceil(el.clientHeight / line) + OVERSCAN * 2 + 4,
      left: Math.floor(el.scrollLeft / CHUNK) * CHUNK,
      right: (Math.ceil((el.scrollLeft + el.clientWidth) / CHUNK) + 1) * CHUNK,
    }
    setSeen((v) =>
      v.row === next.row && v.count === next.count && v.left === next.left && v.right === next.right ? v : next,
    )
  }, [line])
  // Beside other things, where nobody goes looking sideways for the first bar, one of them is on the screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only as it opens, before it is noted where it is
  useLayoutEffect(() => {
    const el = scroller.current
    if (!still || memory?.day !== undefined || !el) return
    const days = (el.clientWidth - side) / px
    setFocus({ day: opensOn(items, now, days / 4, (days * 3) / 4) })
  }, [])
  /** How far it was scrolled when it was last drawn: applies once. */
  const restore = useRef(memory?.left)
  useLayoutEffect(() => {
    if (memory) Object.assign(memory, { scale, day: focus.day })
  }, [memory, scale, focus])
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new focus is what moves the page
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    el.scrollLeft = restore.current ?? REACH * px - (el.clientWidth - side) / 4
    restore.current = undefined
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [focus, px, side, measure])

  const zoom = (to: Scale) => {
    const el = scroller.current
    if (el) setFocus({ day: clampDay(from + Math.round((el.scrollLeft + (el.clientWidth - side) / 4) / px)) })
    setScale(to)
  }

  const [dragged, setDragged] = useState<{ id: string; part: Part; days: number } | null>(null)
  const save = (item: Item, dates: Dates) => {
    onDates(item.row.id, item, dates)
    moved(item.row.id, titleOf(item.row, columns), dates.start)
  }
  const drag = (e: PointerEvent<HTMLElement>, item: Item) => {
    if (!movable) return
    const { part = 'whole' } = (e.target as HTMLElement).dataset as { part?: Part }
    const { id } = item.row
    let days = 0
    startDrag(e, {
      onStart: () => setDragged({ id, part, days }),
      onMove({ dx }) {
        days = Math.round(dx / px)
        setDragged((d) => (d?.days === days ? d : { id, part, days }))
      },
      onEnd(drop) {
        setDragged(null)
        if (drop && days) save(item, dragDates(item, part, days))
      },
    })
  }

  const ticks = useMemo(
    () => ticksOf(from + Math.floor(seen.left / px), from + Math.ceil(seen.right / px), scale),
    [from, seen.left, seen.right, px, scale],
  )
  const place = (n: number) => side + (n - from) * px
  /** On which side a bar is out of sight, so there is a way to it. */
  const away = (left: number, right: number) =>
    right < seen.left + side ? 'left' : left > seen.right - CHUNK ? 'right' : null

  return (
    <div className="db-timeline">
      <div className="db-laid-head">
        <fieldset className="aina-trough db-scales">
          <legend className="visually-hidden">{t.scale}</legend>
          {scaleNames.map((s) => (
            <label key={s} className="aina-trough-item db-scale">
              <input
                className="visually-hidden"
                type="radio"
                name={scaleGroup}
                checked={scale === s}
                onChange={() => zoom(s)}
              />
              {t.scales[s]}
            </label>
          ))}
        </fieldset>
        <Button small onClick={() => setFocus({ day: now })}>
          {text.database.edit.today}
        </Button>
        <Undated rows={undated} columns={columns} onOpen={onOpen} />
      </div>
      <div
        className="db-lines-scroll"
        ref={scroller}
        onScroll={(e) => {
          if (memory) memory.left = e.currentTarget.scrollLeft
          flushSync(measure)
        }}
      >
        <div
          className="db-lines"
          style={
            {
              '--side': `${side}px`,
              '--line-h': `${line}px`,
              '--week': `${px * 7}px`,
              '--monday': `${((8 - weekdayOf(from)) % 7) * px}px`,
              inlineSize: side + (REACH * 2 + 1) * px,
              blockSize: HEAD + Math.max(items.length, 1) * line,
            } as CSSProperties
          }
        >
          <div className="db-lines-head" aria-hidden="true">
            <div className="db-lines-corner" />
            {ticks.months.map((m) => (
              <div
                key={m.at}
                className="db-tick-month"
                style={{ insetInlineStart: place(m.at), inlineSize: m.days * px }}
              >
                <span>{m.label}</span>
              </div>
            ))}
            {ticks.days.map((d) => (
              <span
                key={d.at}
                className="db-tick"
                {...dataAttrs({ 'data-today': d.at === now })}
                style={{ insetInlineStart: place(d.at), inlineSize: scale === 'day' ? px : px * 7 }}
              >
                {d.label}
              </span>
            ))}
          </div>
          {Math.abs(now - focus.day) <= REACH ? (
            <div className="db-now" aria-hidden="true" style={{ insetInlineStart: place(now) + px / 2 }} />
          ) : null}
          {items.slice(seen.row, seen.row + seen.count).map((item, i) => {
            const { row } = item
            const title = titleOf(row, columns)
            const held = dragged?.id === row.id ? dragged : null
            const dates = held ? dragDates(item, held.part, held.days) : item
            const [{ start }, end] = [dates, endDrawn(dates)]
            const [a, b] = [dayNumber(start), dayNumber(end ?? start)]
            const [left, right] = [place(a), place(b + 1)]
            const says = end ? t.span : t.endsFirst
            const span = dates.end ? says(showDate(start), showDate(dates.end)) : showDate(start)
            const out = away(left, right)
            return (
              <div key={row.id} className="db-line" style={{ insetBlockStart: HEAD + (seen.row + i) * line }}>
                <div className="db-line-title">
                  <button type="button" className="db-line-name" onClick={() => onOpen(row.id)}>
                    {title}
                    <BodyMark rowId={row.id} />
                  </button>
                  {out ? (
                    <IconButton label={t.goToDate(title, span)} onClick={() => setFocus({ day: a })}>
                      <AinaIcon name={out === 'left' ? 'arrow-left' : 'arrow-right'} />
                    </IconButton>
                  ) : null}
                </div>
                {b >= from && a <= focus.day + REACH ? (
                  <button
                    type="button"
                    className="db-bar"
                    data-row={row.id}
                    {...dataAttrs({
                      'data-held': held !== null,
                      'data-narrow': right - left < (held ? 100 : title.length * 13 + 24),
                    })}
                    aria-label={text.joins.details([title, span])}
                    aria-description={movable ? t.timelineKeys(endColumn !== undefined) : undefined}
                    title={span}
                    style={{ insetInlineStart: left, inlineSize: Math.max(right - left - 2, 8) }}
                    onClick={() => onOpen(row.id)}
                    onPointerDown={(e) => drag(e, item)}
                    onKeyDown={(e) => {
                      const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
                      if (!movable || !e.shiftKey || !by) return
                      e.preventDefault()
                      save(item, dragDates(item, e.altKey && endColumn ? 'end' : 'whole', by))
                    }}
                  >
                    {movable && endColumn ? <span className="db-bar-edge" data-part="start" /> : null}
                    <span className="db-bar-name">
                      {held ? monthDay(start) + (end ? `–${monthDay(end)}` : '') : title}
                    </span>
                    {movable && endColumn ? <span className="db-bar-edge" data-part="end" /> : null}
                  </button>
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
      {said}
    </div>
  )
}

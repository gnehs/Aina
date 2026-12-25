// biome-ignore-all lint/a11y/useSemanticElements: rows are placed as they scroll by, which a table element cannot do
// biome-ignore-all lint/a11y/useAriaPropsSupportedByRole: a row header in a grid is a cell and carries its place
// biome-ignore-all lint/a11y/useFocusableInteractive: one cell at a time is in the tab order, never a row or a spacer

import { AinaIcon } from '@aina/ui'
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { shownAgent } from '../../../../../server/src/core/actor'
import {
  type Column,
  type Sort,
  summarize,
  type TableRow,
  type ViewConfig,
} from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { dataAttrs } from '../../dom'
import { InlineRename } from '../../InlineRename'
import { ActorAvatar } from '../../parts'
import { startDrag } from './drag'
import type { Agent } from './fresh'
import { type Layout, MAX_WIDTH, MIN_WIDTH, widthOf } from './layout'
import { CellContent, showSummary } from './values'

const t = text.database

/** `head` and `foot` are the lines of column names and summaries; `gutter` and `add` the columns around the data. */
export type At = { readonly row: string; readonly col: string }
export const HEAD = 'head'
export const FOOT = 'foot'
export const GUTTER = 'gutter'
export const ADD = 'add'

/** How near an edge of the table a held pointer starts to scroll it. */
const EDGE = 28
/** How far to scroll in a frame for a pointer at `at`, outside of `low` to `high`. */
const pull = (at: number, low: number, high: number) => (at < low ? at - low : at > high ? at - high : 0) / 3

const keyOf = (at: At) => `${at.row}|${at.col}`
const parseAt = (key: string | undefined): At | null => {
  const [row, col] = key?.split('|') ?? []
  return row && col ? { row, col } : null
}

/** The cells that are selected: lines of the table from `line` on, and columns next to each other. */
export type Area = { readonly line: number; readonly rows: readonly TableRow[]; readonly columns: readonly Column[] }

export type GridHandle = {
  /** What is selected; the one active cell when nothing more is. null on the header, unless `under` it there are no rows. */
  area(): Area | null
  /** Selects from the first of these cells to the last. */
  select(from: At, to: At): void
  /** Moves to a cell: scrolls it into view and puts the focus there. */
  focus(at: At): void
  element(at: At): HTMLElement | null
  /** The cell the keyboard is on. */
  active(): HTMLElement | null
}

type GridProps = {
  readonly columns: readonly Column[]
  readonly rows: readonly TableRow[]
  readonly total: number
  readonly config: ViewConfig
  readonly layout: Layout
  readonly editable: boolean
  readonly busy: boolean
  /** The cell with an editor in it, and that editor. */
  readonly editing: At | null
  readonly editor: ReactNode
  /** The cell whose editor is open beside it. */
  readonly marked: At | null
  readonly renaming: string | null
  readonly flashing: string | null
  /** The rows an agent changed that are still news, and which agent. */
  readonly fresh: ReadonlyMap<string, Agent> | null
  readonly empty: ReactNode
  readonly onRename: (columnId: string, name: string | null) => void
  /** Enter, F2 or a click: edit a cell, open a header's, a row's or a summary's menu, add a column. */
  readonly onOpen: (at: At, element: HTMLElement) => void
  readonly onClear: (area: Area) => void
  readonly onClipboard: (what: 'copy' | 'cut' | 'paste', e: ClipboardEvent) => void
  /** A click on a file in a cell, where there is a pointer fine enough to mean just that. */
  readonly onFile: (at: At, fileId: string) => void
  readonly onAddRow: () => void
  readonly onResize: (columnId: string, width: number) => void
  /** Puts a column after another, or first. */
  readonly onMove: (columnId: string, after: string | null) => void
  readonly onMenu: (at: At, element: HTMLElement) => void
  readonly handle: RefObject<GridHandle | null>
}

const OVERSCAN = 6

const Row = memo(function Row({
  row,
  index,
  columns,
  active,
  editing,
  editor,
  marked,
  editable,
  flash,
  by,
  lead,
  from,
  to,
}: {
  row: TableRow
  index: number
  columns: readonly Column[]
  active: string | null
  editing: string | null
  editor: ReactNode
  marked: string | null
  editable: boolean
  flash: boolean
  /** The agent whose change to it is news. */
  by: Agent | null
  /** The first of the rows that agent changed next to each other: it shows whose they are. */
  lead: boolean
  /** The columns of it that are selected with others, -1 for none. */
  from: number
  to: number
}) {
  const number = editable ? t.rowMenu(index + 1) : String(index + 1)
  const gutterLabel = by ? t.fresh.rowOf(number, shownAgent(by).name) : number
  return (
    <div
      role="row"
      className="db-row"
      aria-rowindex={index + 2}
      data-aina-on={by ? 'leaf' : undefined}
      {...dataAttrs({ 'data-flash': flash, 'data-editing': editing !== null, 'data-fresh': by !== null })}
      style={{ '--at': index } as CSSProperties}
    >
      <div
        role="gridcell"
        className="db-cell db-gutter"
        data-at={keyOf({ row: row.id, col: GUTTER })}
        tabIndex={active === GUTTER ? 0 : -1}
        aria-colindex={1}
        aria-haspopup={editable ? 'menu' : undefined}
        aria-label={gutterLabel}
        title={by ? t.fresh.row(shownAgent(by).name) : undefined}
      >
        {by && lead ? <ActorAvatar actor={by} size={20} /> : <span aria-hidden="true">{index + 1}</span>}
      </div>
      {columns.map((c, i) => {
        const value = row.cells[c.id]
        const open = editing === c.id
        const picked = i >= from && i <= to
        return (
          <div
            key={c.id}
            role={i === 0 ? 'rowheader' : 'gridcell'}
            className="db-cell"
            data-at={keyOf({ row: row.id, col: c.id })}
            data-type={c.type}
            {...dataAttrs({
              'data-first': i === 0,
              'data-open': open,
              'data-marked': marked === c.id,
              'data-picked': picked,
            })}
            aria-selected={picked || undefined}
            tabIndex={active === c.id ? 0 : -1}
            aria-colindex={i + 2}
            aria-readonly={editable && !c.inverseOf ? undefined : true}
          >
            {open ? editor : <CellContent value={value} column={c} />}
            {!open && c.type === 'url' && typeof value === 'string' ? (
              <a className="db-open" href={value} target="_blank" rel="noopener noreferrer" tabIndex={-1}>
                <span className="visually-hidden">{t.openUrl(value)}</span>
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path d="M6 3.5H3.5v9h9V10M9 3.5h3.5V7M12.5 3.5 7 9" />
                </svg>
              </a>
            ) : null}
          </div>
        )
      })}
    </div>
  )
})

function Head({
  columns,
  config,
  active,
  editable,
  renaming,
  moving,
  onRename,
}: Pick<GridProps, 'columns' | 'config' | 'editable' | 'renaming' | 'onRename'> & {
  active: string | null
  /** The column being dragged. */
  moving: string | null
}) {
  const [sort]: readonly (Sort | undefined)[] = config.sorts
  // The other side of a relation stays at the end, so those count for nothing here.
  const movable = editable && columns.filter((c) => !c.inverseOf).length > 1
  return (
    <div role="row" className="db-row db-head" aria-rowindex={1}>
      <div role="columnheader" className="db-cell db-gutter" aria-colindex={1}>
        <span className="visually-hidden">#</span>
      </div>
      {columns.map((c, i) => {
        const sorted = config.sorts.find((s) => s.column === c.id)
        const direction = sorted?.desc ? 'descending' : 'ascending'
        return (
          <div
            key={c.id}
            role="columnheader"
            className="db-cell"
            data-at={keyOf({ row: HEAD, col: c.id })}
            data-move={movable && !c.inverseOf ? c.id : undefined}
            {...dataAttrs({ 'data-first': i === 0, 'data-dragged': moving === c.id })}
            tabIndex={active === c.id ? 0 : -1}
            aria-colindex={i + 2}
            aria-haspopup="menu"
            aria-sort={sort?.column === c.id ? direction : undefined}
            aria-label={renaming === c.id ? undefined : t.column(c.name, t.types[c.type])}
            aria-description={editable ? t.resizeHint : undefined}
          >
            {renaming === c.id ? (
              <InlineRename
                className="db-rename"
                initial={c.name}
                onCommit={(name) => onRename(c.id, name.trim())}
                onCancel={() => onRename(c.id, null)}
              />
            ) : (
              <>
                <span className="db-head-name">{c.name}</span>
                {config.filters.some((f) => f.column === c.id) ? (
                  <AinaIcon name="filter" className="db-head-mark" />
                ) : null}
                {sorted ? <AinaIcon name={sorted.desc ? 'arrow-down' : 'arrow-up'} className="db-head-mark" /> : null}
              </>
            )}
            <span className="db-resize" data-resize={c.id} aria-hidden="true" />
          </div>
        )
      })}
      {editable ? (
        <div
          role="columnheader"
          className="db-cell db-add-column"
          data-at={keyOf({ row: HEAD, col: ADD })}
          tabIndex={active === ADD ? 0 : -1}
          aria-colindex={columns.length + 2}
          aria-haspopup="dialog"
          aria-label={t.addColumn}
        >
          <AinaIcon name="add" />
        </div>
      ) : null}
    </div>
  )
}

const Foot = memo(function Foot({
  columns,
  rows,
  total,
  config,
  active,
  editable,
  onAddRow,
}: Pick<GridProps, 'columns' | 'rows' | 'total' | 'config' | 'editable' | 'onAddRow'> & { active: string | null }) {
  return (
    <div role="row" className="db-row db-foot" aria-rowindex={rows.length + 2}>
      <div role="gridcell" className="db-cell db-gutter" aria-colindex={1} />
      {columns.map((c, i) => {
        const kind = config.summaries[c.id]
        return (
          <div
            key={c.id}
            role="gridcell"
            className="db-cell"
            data-at={keyOf({ row: FOOT, col: c.id })}
            data-type={c.type}
            {...dataAttrs({ 'data-first': i === 0 })}
            tabIndex={active === c.id ? 0 : -1}
            aria-colindex={i + 2}
            aria-haspopup={editable && i > 0 ? 'menu' : undefined}
            aria-label={i > 0 && !kind ? t.summary.menu(c.name) : undefined}
          >
            {i === 0 ? (
              <>
                {editable ? (
                  <button
                    type="button"
                    className="db-add-row"
                    tabIndex={-1}
                    onClick={(e) => {
                      // The new row takes the focus; the table would give it to this cell.
                      e.stopPropagation()
                      onAddRow()
                    }}
                  >
                    <AinaIcon name="add" />
                    <span className="db-add-label">
                      <span>{t.addRow}</span>
                    </span>
                  </button>
                ) : null}
                <span className="db-count">{t.count(rows.length, total)}</span>
              </>
            ) : kind ? (
              <span className="db-summary">
                <span className="db-summary-kind">{t.summary[kind]}</span>
                {showSummary(kind, summarize(rows, c, kind))}
              </span>
            ) : editable ? (
              <span className="db-summary-add" aria-hidden="true">
                {t.summary.add}
              </span>
            ) : null}
          </div>
        )
      })}
    </div>
  )
})

/**
 * The table itself: an ARIA grid with one tab stop. Only the rows near the visible part are in the
 * page, plus the one that holds the focus, so ten thousand rows cost as much as thirty. Rows share
 * one height, which is what makes their places computable.
 */
export function Grid(props: GridProps) {
  const { columns, rows, config, layout, editable, editing, renaming, handle } = props
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ from: 0, count: 40 })
  const [active, setActive] = useState<At>({ row: HEAD, col: columns[0]?.id ?? GUTTER })
  /** The other corner of a selection that starts at the active cell. */
  const [extent, setExtent] = useState<At | null>(null)
  const wantsFocus = useRef(false)
  /** Set by Escape: the next Tab leaves the table instead of going to the next cell. */
  const leaving = useRef(false)

  const widths = useMemo(() => columns.map((c, i) => widthOf(c, i === 0, config, layout)), [columns, config, layout])
  const template = (list: readonly number[]) =>
    [layout.gutter, ...list, ...(editable ? [layout.add] : [])].map((w) => `${w}px`).join(' ')
  const totalWidth = (list: readonly number[]) =>
    layout.gutter + list.reduce((a, b) => a + b, 0) + (editable ? layout.add : 0)

  const indexOf = useMemo(() => new Map(rows.map((r, i) => [r.id, i])), [rows])
  const activeIndex = indexOf.get(active.row)
  // The active cell can go away (row deleted, column hidden); its nearest neighbour takes the tab stop.
  const lastIndex = useRef(0)
  if (activeIndex !== undefined) lastIndex.current = activeIndex
  useEffect(() => {
    const rowGone = active.row !== HEAD && active.row !== FOOT && activeIndex === undefined
    const colGone = active.col !== GUTTER && active.col !== ADD && !columns.some((c) => c.id === active.col)
    if (!rowGone && !colGone) return
    const near = rows[Math.min(lastIndex.current, rows.length - 1)]
    // An editor open in it took the focus along; without it back in the table no key does anything.
    if (document.activeElement === document.body) wantsFocus.current = true
    setActive({
      row: rowGone ? (near?.id ?? HEAD) : active.row,
      col: colGone ? (columns[0]?.id ?? GUTTER) : active.col,
    })
  }, [active, activeIndex, columns, rows])

  const measure = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const from = Math.max(0, Math.floor(el.scrollTop / layout.rowHeight) - OVERSCAN)
    const count = Math.ceil(el.clientHeight / layout.rowHeight) + OVERSCAN * 2
    // A few rows of slack, so most scroll events change nothing.
    const near = (a: number) => a === from || (from > 0 && Math.abs(a - from) < OVERSCAN / 2)
    setViewport((v) => (near(v.from) && v.count === count ? v : { from, count }))
  }, [layout])
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [measure])

  const element = useCallback(
    (at: At) => canvas.current?.querySelector<HTMLElement>(`[data-at="${CSS.escape(keyOf(at))}"]`) ?? null,
    [],
  )

  /** Scrolls just far enough to show a cell between the header, the summaries and the fixed first column. */
  const reveal = useCallback(
    (at: At) => {
      const el = scroller.current
      if (!el) return
      const index = indexOf.get(at.row)
      if (index !== undefined) {
        const top = index * layout.rowHeight
        const room = el.clientHeight - layout.headHeight - layout.footHeight
        if (top < el.scrollTop) el.scrollTop = top
        else if (top + layout.rowHeight > el.scrollTop + room) el.scrollTop = top + layout.rowHeight - room
      }
      const col = columns.findIndex((c) => c.id === at.col)
      if (at.col === ADD) el.scrollLeft = el.scrollWidth
      if (at.col === GUTTER || col === 0) el.scrollLeft = 0
      if (col <= 0) return
      const start = widths.slice(1, col).reduce((a, b) => a + b, 0)
      const pinned = (widths[0] ?? 0) + (layout.compact ? 0 : layout.gutter)
      const shift = layout.compact ? layout.gutter : 0
      const right = start + (widths[col] ?? 0) + shift
      if (start + shift < el.scrollLeft) el.scrollLeft = start
      else if (right > el.scrollLeft + el.clientWidth - pinned) el.scrollLeft = right - (el.clientWidth - pinned)
    },
    [columns, indexOf, layout, widths],
  )

  const go = useCallback(
    (at: At) => {
      wantsFocus.current = true
      reveal(at)
      setActive({ ...at })
      setExtent(null)
    },
    [reveal],
  )

  /** What is selected, by line and by column. */
  const block = useMemo(() => {
    const line = indexOf.get(active.row)
    if (line === undefined) return null
    const last = columns.length - 1
    if (active.col === GUTTER) return { lines: [line, line], cols: [0, last] } as const
    const col = columns.findIndex((c) => c.id === active.col)
    const [line2 = line, col2 = col] = extent
      ? [indexOf.get(extent.row), columns.findIndex((c) => c.id === extent.col)]
      : []
    if (col < 0 || col2 < 0) return null
    const [lines, cols] = [
      [Math.min(line, line2), Math.max(line, line2)],
      [Math.min(col, col2), Math.max(col, col2)],
    ] as const
    return { lines, cols }
  }, [active, columns, extent, indexOf])
  const picked = extent && block ? block : null

  const area = (): Area | null => {
    if (!block) {
      // Under the last row, and under the header of a table that has none, new ones begin.
      const under = active.row === FOOT || (active.row === HEAD && rows.length === 0)
      const col = columns.findIndex((c) => c.id === active.col)
      return under && col >= 0 ? { line: rows.length, rows: [], columns: columns.slice(col, col + 1) } : null
    }
    const { lines, cols } = block
    return {
      line: lines[0],
      rows: rows.slice(lines[0], lines[1] + 1),
      columns: columns.slice(cols[0], cols[1] + 1),
    }
  }
  const select = (from: At, to: At) => {
    go(from)
    if (keyOf(from) !== keyOf(to)) setExtent(to)
  }
  useImperativeHandle(handle, () => ({ focus: go, element, active: () => element(active), area, select }))
  useLayoutEffect(() => {
    if (!wantsFocus.current) return
    const el = element(active)
    if (!el) return
    wantsFocus.current = false
    // An editor that opened in the same render has the focus already; taking it back would close it.
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true })
  })

  const step = (dRow: number, dCol: number): At => {
    const cols = [GUTTER, ...columns.map((c) => c.id), ...(editable && active.row === HEAD ? [ADD] : [])]
    const at = Math.max(0, cols.indexOf(active.col))
    const col = cols[Math.min(cols.length - 1, Math.max(0, at + dCol))] ?? GUTTER
    if (dRow === 0) return { row: active.row, col: active.row === HEAD || active.row === FOOT ? noGutter(col) : col }
    const line = active.row === HEAD ? -1 : active.row === FOOT ? rows.length : (activeIndex ?? 0)
    const next = Math.min(rows.length, Math.max(-1, line + dRow))
    const row = next < 0 ? HEAD : next >= rows.length ? FOOT : (rows[next]?.id ?? HEAD)
    return { row, col: row === HEAD || row === FOOT ? noGutter(col === ADD ? (columns.at(-1)?.id ?? col) : col) : col }
  }
  const noGutter = (col: string) => (col === GUTTER ? (columns[0]?.id ?? col) : col)

  /** The next or previous cell in reading order, or null at either end, where Tab leaves the table. */
  const beside = (at: At, back: boolean): At | null => {
    const i = columns.findIndex((c) => c.id === at.col)
    const col = columns[i + (back ? -1 : 1)]
    if (col) return { row: at.row, col: col.id }
    const line = at.row === HEAD ? -1 : at.row === FOOT ? rows.length : (indexOf.get(at.row) ?? 0)
    const next = line + (back ? -1 : 1)
    if (next < -1 || next > rows.length) return null
    const edge = back ? columns.at(-1) : columns[0]
    return edge ? { row: next < 0 ? HEAD : (rows[next]?.id ?? FOOT), col: edge.id } : null
  }

  const clear = () => {
    const cells = area()
    if (cells) props.onClear(cells)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (editing || target.closest('[data-editor], input, textarea') || e.nativeEvent.isComposing) return
    const el = element(active)
    const jump = e.metaKey || e.ctrlKey
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / layout.rowHeight) - 3)
    const move = (at: At) => {
      e.preventDefault()
      go(at)
    }
    const wasLeaving = leaving.current
    leaving.current = false
    if (e.key === 'Tab') {
      const next = wasLeaving ? null : beside(active, e.shiftKey)
      if (next) move(next)
      return
    }
    if (e.key === 'Escape') {
      if (extent) setExtent(null)
      else leaving.current = true
      return
    }
    if (e.shiftKey && editable && active.row === HEAD && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const i = columns.findIndex((c) => c.id === active.col)
      const width = widths[i]
      if (width === undefined) return
      e.preventDefault()
      props.onResize(active.col, clampWidth(width + (e.key === 'ArrowLeft' ? -20 : 20)))
      return
    }
    if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      if (!el) return
      e.preventDefault()
      props.onMenu(active, el)
      return
    }
    if (e.altKey) return
    const at = extent ?? active
    if (e.shiftKey && e.key.startsWith('Arrow') && indexOf.has(at.row) && at.col !== GUTTER) {
      e.preventDefault()
      const [line, col] = [indexOf.get(at.row) ?? 0, columns.findIndex((c) => c.id === at.col)]
      const by = jump ? rows.length + columns.length : 1
      const down = e.key === 'ArrowDown' ? by : e.key === 'ArrowUp' ? -by : 0
      const across = e.key === 'ArrowRight' ? by : e.key === 'ArrowLeft' ? -by : 0
      const row = rows[Math.min(rows.length - 1, Math.max(0, line + down))]
      const column = columns[Math.min(columns.length - 1, Math.max(0, col + across))]
      if (row && column) extend({ row: row.id, col: column.id })
      return
    }
    if (jump && e.key.toLowerCase() === 'a') {
      const [first, last] = [rows[0], rows.at(-1)]
      const [left, right] = [columns[0], columns.at(-1)]
      if (!first || !last || !left || !right) return
      e.preventDefault()
      // Without scrolling: everything is selected wherever they were looking.
      wantsFocus.current = true
      setActive({ row: first.id, col: left.id })
      setExtent({ row: last.id, col: right.id })
      return
    }
    switch (e.key) {
      case 'ArrowDown':
        return move(jump ? { row: rows.at(-1)?.id ?? HEAD, col: active.col } : step(1, 0))
      case 'ArrowUp':
        return move(jump ? { row: rows[0]?.id ?? HEAD, col: active.col } : step(-1, 0))
      case 'ArrowLeft':
        return move(step(0, jump ? -columns.length : -1))
      case 'ArrowRight':
        return move(step(0, jump ? columns.length + 1 : 1))
      case 'PageDown':
        return move(step(page, 0))
      case 'PageUp':
        return move(step(-page, 0))
      case 'Home':
        return move({ row: jump ? (rows[0]?.id ?? HEAD) : active.row, col: columns[0]?.id ?? GUTTER })
      case 'End':
        return move({ row: jump ? (rows.at(-1)?.id ?? HEAD) : active.row, col: columns.at(-1)?.id ?? GUTTER })
      case 'Enter':
      case 'F2':
      case ' ':
        if (!el || jump) return
        e.preventDefault()
        props.onOpen(active, el)
        return
      case 'Delete':
      case 'Backspace':
        if (!indexOf.has(active.row) || active.col === GUTTER) return
        e.preventDefault()
        clear()
        return
    }
  }

  const extend = (to: At) => {
    reveal(to)
    setExtent(keyOf(to) === keyOf(active) ? null : to)
  }

  /** Set once a press on a cell has moved to another: then letting go does not open anything. */
  const dragged = useRef(false)
  const bodyCell = (target: Element | null): At | null => {
    const at = parseAt(target?.closest<HTMLElement>('.db-body [data-at]')?.dataset.at)
    return at && at.col !== GUTTER && canvas.current?.contains(target) ? at : null
  }
  /** Selecting by dragging over cells, going on past the edge while the pointer is held there. */
  const startSelecting = (e: PointerEvent<HTMLDivElement>) => {
    const start = bodyCell(e.target as Element)
    const el = scroller.current
    if (!start || !el || (e.target as Element).closest('[data-editor], a, input')) return
    const point = { x: e.clientX, y: e.clientY }
    const reach = () => {
      const box = el.getBoundingClientRect()
      const [top, bottom] = [box.top + layout.headHeight + 2, box.bottom - layout.footHeight - 2]
      const x = Math.min(box.right - 4, Math.max(box.left + 4, point.x))
      const y = Math.min(bottom, Math.max(top, point.y))
      const at = bodyCell(document.elementFromPoint(x, y))
      if (!at || (!dragged.current && keyOf(at) === keyOf(start))) return
      dragged.current = true
      setExtent(keyOf(at) === keyOf(start) ? null : at)
    }
    let frame = 0
    const scroll = () => {
      const box = el.getBoundingClientRect()
      if (dragged.current) {
        el.scrollTop += pull(point.y, box.top + layout.headHeight + EDGE, box.bottom - layout.footHeight - EDGE)
        el.scrollLeft += pull(point.x, box.left + layout.gutter + (widths[0] ?? 0), box.right - EDGE)
        reach()
      }
      frame = requestAnimationFrame(scroll)
    }
    const move = (m: globalThis.PointerEvent) => {
      point.x = m.clientX
      point.y = m.clientY
      if (m.buttons === 0) return done()
      reach()
    }
    const done = () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', done)
      window.removeEventListener('pointercancel', done)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', done)
    window.addEventListener('pointercancel', done)
    frame = requestAnimationFrame(scroll)
  }

  /** The column being dragged by its header, and where in the canvas the line for it is. */
  const [moving, setMoving] = useState<string | null>(null)
  const [line, setLine] = useState<number | null>(null)
  /** Where the column would go if let go at `x`, or null when that is where it is. */
  const placeAt = (id: string, x: number) => {
    const heads = [...(canvas.current?.querySelectorAll<HTMLElement>('[data-move]') ?? [])]
    const boxes = heads.map((h) => h.getBoundingClientRect())
    const from = heads.findIndex((h) => h.dataset.move === id)
    const first = boxes[0]
    const view = scroller.current?.getBoundingClientRect()
    const origin = canvas.current?.getBoundingClientRect().left
    if (from < 0 || !first || !view || origin === undefined) return null
    const at = Math.min(view.right, Math.max(view.left, x))
    const before = (box: DOMRect) => at < box.left + box.width / 2
    // The first column stays put, over the headers that have scrolled under it.
    let to = before(first) ? 0 : 1
    if (at >= first.right) {
      const next = boxes.findIndex((box, i) => i > 0 && before(box))
      to = next < 0 ? boxes.length : next
      // Its left edge is out of sight: the nearest place to be seen is after it.
      if ((boxes[to]?.left ?? first.right) < first.right - 1) to++
    }
    if (to === from || to === from + 1) return null
    const edge = to === 0 ? first.left : (boxes[to - 1]?.right ?? first.right)
    return { after: heads[to - 1]?.dataset.move ?? null, line: edge - origin }
  }
  const startMoving = (e: PointerEvent<HTMLDivElement>, id: string) => {
    const el = scroller.current
    if (!el) return
    let pointer = { x: e.clientX, dx: 0 }
    let frame = 0
    // Every frame: the table can be scrolled from here or by a wheel while the pointer is still.
    const follow = () => {
      const box = el.getBoundingClientRect()
      const pinned = (layout.compact ? 0 : layout.gutter) + (widths[0] ?? 0)
      const by = pull(pointer.x, box.left + pinned + EDGE, box.right - EDGE)
      // Only the way it is being taken: one picked up next to an edge does not set the table off.
      if (by * pointer.dx > 0) el.scrollLeft += by
      setLine(placeAt(id, pointer.x)?.line ?? null)
      frame = requestAnimationFrame(follow)
    }
    startDrag(e, {
      onStart: () => {
        // Also after Escape, the click that comes of letting go is not one on the header.
        dragged.current = true
        setMoving(id)
        frame = requestAnimationFrame(follow)
      },
      onMove: ({ x, dx }) => {
        pointer = { x, dx }
        setLine(placeAt(id, x)?.line ?? null)
      },
      onEnd: (drop) => {
        cancelAnimationFrame(frame)
        const place = drop ? placeAt(id, pointer.x) : null
        setMoving(null)
        setLine(null)
        if (place) props.onMove(id, place.after)
      },
    })
  }

  const onClipboard = (what: 'copy' | 'cut' | 'paste') => (e: ReactClipboardEvent) => {
    if ((e.target as Element).closest('[data-editor], input, textarea')) return
    props.onClipboard(what, e.nativeEvent)
  }
  useEffect(() => {
    // Safari offers these three only where something is selected, or where the page says it has them.
    const el = canvas.current
    const offer = (e: Event) => {
      if (!(e.target as Element).closest('[data-editor], input, textarea')) e.preventDefault()
    }
    const names = ['beforecopy', 'beforecut', 'beforepaste']
    for (const name of names) el?.addEventListener(name, offer)
    return () => {
      for (const name of names) el?.removeEventListener(name, offer)
    }
  }, [])

  const clampWidth = (w: number) => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)))

  /** Dragging a column's edge writes the widths straight to the page; the view is saved on release. */
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    dragged.current = false
    if (e.button === 0 && e.pointerType === 'mouse' && !e.shiftKey) startSelecting(e)
    const target = e.target as HTMLElement
    const head = target.closest<HTMLElement>('[data-move]')?.dataset.move
    if (head && !target.closest('[data-resize], input')) return startMoving(e, head)
    const edge = target.closest<HTMLElement>('[data-resize]')
    const el = canvas.current
    const id = edge?.dataset.resize
    const i = columns.findIndex((c) => c.id === id)
    if (!edge || !el || !id || e.button !== 0 || widths[i] === undefined) return
    e.preventDefault()
    edge.setPointerCapture(e.pointerId)
    edge.dataset.dragging = ''
    const [startX, start] = [e.clientX, widths[i]]
    let width = start
    const onMove = (m: globalThis.PointerEvent) => {
      width = clampWidth(start + m.clientX - startX)
      const next = widths.with(i, width)
      el.style.setProperty('--columns', template(next))
      el.style.setProperty('--width', `${totalWidth(next)}px`)
    }
    const done = () => {
      edge.removeEventListener('pointermove', onMove)
      edge.removeEventListener('pointerup', done)
      edge.removeEventListener('pointercancel', done)
      delete edge.dataset.dragging
      if (width !== start) props.onResize(id, width)
    }
    edge.addEventListener('pointermove', onMove)
    edge.addEventListener('pointerup', done)
    edge.addEventListener('pointercancel', done)
  }

  const cellAt = (target: EventTarget): { at: At; el: HTMLElement } | null => {
    const node = target as HTMLElement
    if (node.closest('[data-editor], [data-resize], a, input')) return null
    const el = node.closest<HTMLElement>('[data-at]')
    const at = parseAt(el?.dataset.at)
    return el && at ? { at, el } : null
  }

  const from = Math.min(viewport.from, Math.max(0, rows.length - viewport.count))
  const visible = rows.slice(from, from + viewport.count).map((row, i) => ({ row, index: from + i }))
  if (activeIndex !== undefined && (activeIndex < from || activeIndex >= from + viewport.count)) {
    const row = rows[activeIndex]
    if (row) visible[activeIndex < from ? 'unshift' : 'push']({ row, index: activeIndex })
  }
  const whose = (id: string) => {
    const by = props.fresh?.get(id)
    return by && shownAgent(by).id
  }
  const leads = (id: string, index: number) => whose(id) !== whose(rows[index - 1]?.id ?? '')
  const activeIn = (row: string) => (active.row === row ? active.col : null)

  return (
    // Drawn at once: left to React's own timing the rows arrive a frame late, and a fast flick shows blank paper.
    <div
      className="db-scroll"
      ref={scroller}
      onScroll={() => flushSync(measure)}
      {...dataAttrs({ 'data-compact': layout.compact })}
    >
      <div
        ref={canvas}
        role="grid"
        className="db-canvas"
        aria-label={t.label}
        aria-description={t.keys}
        aria-rowcount={rows.length + 2}
        aria-colcount={columns.length + (editable ? 2 : 1)}
        aria-busy={props.busy}
        aria-multiselectable={true}
        aria-readonly={!editable}
        tabIndex={-1}
        {...dataAttrs({ 'data-moving': moving !== null })}
        style={
          {
            '--columns': template(widths),
            '--width': `${totalWidth(widths)}px`,
            '--row': `${layout.rowHeight}px`,
            '--head': `${layout.headHeight}px`,
            '--foot': `${layout.footHeight}px`,
            '--gutter': `${layout.gutter}px`,
            '--rows': rows.length,
          } as CSSProperties
        }
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          // Focus can also come from outside, such as a screen reader or a menu that closes.
          const at = parseAt(e.target.closest<HTMLElement>('[data-at]')?.dataset.at)
          if (!at || keyOf(at) === keyOf(active)) return
          setActive(at)
          setExtent(null)
        }}
        onCopy={onClipboard('copy')}
        onCut={onClipboard('cut')}
        onPaste={onClipboard('paste')}
        onMouseDown={(e) => {
          // Shift keeps the active cell where it is, and with it the focus.
          if (e.shiftKey && e.button === 0 && indexOf.has(active.row) && bodyCell(e.target as Element))
            e.preventDefault()
        }}
        onPointerDown={onPointerDown}
        onClick={(e) => {
          const hit = cellAt(e.target)
          if (!hit) return
          leaving.current = false
          if (dragged.current) return
          if (e.shiftKey && indexOf.has(active.row) && active.col !== GUTTER && bodyCell(e.target as Element)) {
            // An open editor closes with what is in it.
            element(active)?.focus({ preventScroll: true })
            return extend(hit.at)
          }
          go(hit.at)
          const file = (e.target as HTMLElement).closest<HTMLElement>('[data-file]')?.dataset.file
          if (file && !layout.compact) props.onFile(hit.at, file)
          else props.onOpen(hit.at, hit.el)
        }}
        onContextMenu={(e) => {
          // A long press that is picking a column up.
          if (e.defaultPrevented) return
          const hit = cellAt(e.target)
          if (!hit || !editable || hit.at.row === FOOT || hit.at.col === ADD) return
          e.preventDefault()
          go(hit.at)
          props.onMenu(hit.at, hit.el)
        }}
      >
        <Head
          columns={columns}
          config={config}
          active={activeIn(HEAD)}
          editable={editable}
          renaming={renaming}
          moving={moving}
          onRename={props.onRename}
        />
        <div role="rowgroup" className="db-body">
          {visible.map(({ row, index }) => (
            <Row
              key={row.id}
              row={row}
              index={index}
              columns={columns}
              active={activeIn(row.id)}
              editing={editing?.row === row.id ? editing.col : null}
              editor={editing?.row === row.id ? props.editor : null}
              marked={props.marked?.row === row.id ? props.marked.col : null}
              editable={editable}
              flash={props.flashing === row.id}
              by={props.fresh?.get(row.id) ?? null}
              lead={leads(row.id, index)}
              from={picked && index >= picked.lines[0] && index <= picked.lines[1] ? picked.cols[0] : -1}
              to={picked && index >= picked.lines[0] && index <= picked.lines[1] ? picked.cols[1] : -1}
            />
          ))}
        </div>
        {props.empty}
        <Foot
          columns={columns}
          rows={rows}
          total={props.total}
          config={config}
          active={activeIn(FOOT)}
          editable={editable}
          onAddRow={props.onAddRow}
        />
        {line === null ? null : <div className="db-move-line" style={{ left: line }} aria-hidden="true" />}
      </div>
      <p className="visually-hidden" role="status">
        {picked ? t.picked(picked.lines[1] - picked.lines[0] + 1, picked.cols[1] - picked.cols[0] + 1) : ''}
      </p>
    </div>
  )
}

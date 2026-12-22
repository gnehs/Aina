// biome-ignore-all lint/a11y/useSemanticElements: rows are placed as they scroll by, which a table element cannot do
// biome-ignore-all lint/a11y/useAriaPropsSupportedByRole: a row header in a grid is a cell and carries its place
// biome-ignore-all lint/a11y/useFocusableInteractive: one cell at a time is in the tab order, never a row or a spacer
import { Plus } from 'lucide-react'
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type PointerEvent,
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
import { type Layout, MAX_WIDTH, MIN_WIDTH, widthOf } from './layout'
import { CellContent, showSummary, TypeIcon } from './values'

const t = text.database

/** `head` and `foot` are the lines of column names and summaries; `gutter` and `add` the columns around the data. */
export type At = { readonly row: string; readonly col: string }
export const HEAD = 'head'
export const FOOT = 'foot'
export const GUTTER = 'gutter'
export const ADD = 'add'

const keyOf = (at: At) => `${at.row}|${at.col}`
const parseAt = (key: string | undefined): At | null => {
  const [row, col] = key?.split('|') ?? []
  return row && col ? { row, col } : null
}

export type GridHandle = {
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
  readonly empty: ReactNode
  readonly onRename: (columnId: string, name: string | null) => void
  /** Enter, F2 or a click: edit a cell, open a header's, a row's or a summary's menu, add a column. */
  readonly onOpen: (at: At, element: HTMLElement) => void
  readonly onClear: (at: At) => void
  /** A click on a file in a cell, where there is a pointer fine enough to mean just that. */
  readonly onFile: (at: At, fileId: string) => void
  readonly onAddRow: () => void
  readonly onResize: (columnId: string, width: number) => void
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
}) {
  return (
    <div
      role="row"
      className="db-row"
      aria-rowindex={index + 2}
      {...dataAttrs({ 'data-flash': flash, 'data-editing': editing !== null })}
      style={{ '--at': index } as CSSProperties}
    >
      <div
        role="gridcell"
        className="db-cell db-gutter"
        data-at={keyOf({ row: row.id, col: GUTTER })}
        tabIndex={active === GUTTER ? 0 : -1}
        aria-colindex={1}
        aria-haspopup={editable ? 'menu' : undefined}
        aria-label={editable ? t.rowMenu(index + 1) : String(index + 1)}
      >
        <span aria-hidden="true">{index + 1}</span>
      </div>
      {columns.map((c, i) => {
        const value = row.cells[c.id]
        const open = editing === c.id
        return (
          <div
            key={c.id}
            role={i === 0 ? 'rowheader' : 'gridcell'}
            className="db-cell"
            data-at={keyOf({ row: row.id, col: c.id })}
            data-type={c.type}
            {...dataAttrs({ 'data-first': i === 0, 'data-open': open, 'data-marked': marked === c.id })}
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
  onRename,
}: Pick<GridProps, 'columns' | 'config' | 'editable' | 'renaming' | 'onRename'> & { active: string | null }) {
  const [sort]: readonly (Sort | undefined)[] = config.sorts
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
            {...dataAttrs({ 'data-first': i === 0, 'data-filtered': config.filters.some((f) => f.column === c.id) })}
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
                <TypeIcon type={c.type} />
                <span className="db-head-name">{c.name}</span>
                {sorted ? (
                  <svg
                    className="db-sorted"
                    data-direction={direction}
                    viewBox="0 0 12 12"
                    width="12"
                    height="12"
                    aria-hidden="true"
                  >
                    <path d="M6 10V2M2.5 5.5 6 2l3.5 3.5" />
                  </svg>
                ) : null}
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
          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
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
}: Pick<GridProps, 'columns' | 'rows' | 'total' | 'config' | 'editable'> & { active: string | null }) {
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
              <span className="db-count">{t.count(rows.length, total)}</span>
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
        const room = el.clientHeight - layout.headHeight * 2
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
    },
    [reveal],
  )
  useImperativeHandle(handle, () => ({ focus: go, element, active: () => element(active) }), [go, element, active])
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
      leaving.current = true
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
        if (active.row === HEAD || active.row === FOOT || active.col === GUTTER) return
        e.preventDefault()
        props.onClear(active)
        return
    }
  }

  const clampWidth = (w: number) => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)))

  /** Dragging a column's edge writes the widths straight to the page; the view is saved on release. */
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const edge = (e.target as HTMLElement).closest<HTMLElement>('[data-resize]')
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
        aria-readonly={!editable}
        tabIndex={-1}
        style={
          {
            '--columns': template(widths),
            '--width': `${totalWidth(widths)}px`,
            '--row': `${layout.rowHeight}px`,
            '--head': `${layout.headHeight}px`,
            '--gutter': `${layout.gutter}px`,
            '--rows': rows.length,
          } as CSSProperties
        }
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          // Focus can also come from outside, such as a screen reader or a menu that closes.
          const at = parseAt(e.target.closest<HTMLElement>('[data-at]')?.dataset.at)
          if (at && keyOf(at) !== keyOf(active)) setActive(at)
        }}
        onPointerDown={onPointerDown}
        onClick={(e) => {
          const hit = cellAt(e.target)
          if (!hit) return
          leaving.current = false
          go(hit.at)
          const file = (e.target as HTMLElement).closest<HTMLElement>('[data-file]')?.dataset.file
          if (file && !layout.compact) props.onFile(hit.at, file)
          else props.onOpen(hit.at, hit.el)
        }}
        onContextMenu={(e) => {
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
            />
          ))}
        </div>
        {props.empty}
        {editable ? (
          <div role="row" className="db-add-line">
            <div role="gridcell" className="db-add-cell">
              <button type="button" className="db-add-row" tabIndex={-1} onClick={props.onAddRow}>
                <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                {t.addRow}
              </button>
            </div>
          </div>
        ) : null}
        <Foot
          columns={columns}
          rows={rows}
          total={props.total}
          config={config}
          active={activeIn(FOOT)}
          editable={editable}
        />
      </div>
    </div>
  )
}

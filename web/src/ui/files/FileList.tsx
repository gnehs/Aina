// biome-ignore-all lint/a11y/useSemanticElements: a table cannot draw only the rows in view, so the grid is built from roles
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid takes the focus and names the active row
// biome-ignore-all lint/a11y/useKeyWithClickEvents: the grid takes the keys

import { AinaIcon } from '@aina/ui'
import { MenuContextTrigger, MenuTrigger } from '@ui-sdk/react/menu'
import {
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { actorShortName } from '../../../../server/src/core/actor'
import { actorName } from '../../state/feedback'
import type { AppFolder } from '../../state/files'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { dataAttrs } from '../dom'
import { absoluteTime, fileSize, relativeTime } from '../format'
import { useMediaQuery } from '../hooks'
import { InlineRename } from '../InlineRename'
import { NodeIcon } from '../icons'
import { useLines } from '../lines'
import { ActorAvatar } from '../parts'
import { FileIcon } from './fileIcon'
import { fileMenu } from './fileMenu'
import type { Row, Sort, SortKey } from './rows'

/** Below this the size and date go under the name, and the rows are tall enough for both. */
const NARROW = 560
/** From here on there is room for who added each. */
const ROOM_FOR_WHO = 720
const ROW = { wide: 38, coarse: 48, narrow: 60 } as const
/** Rows on each side of the visible ones, on average. */
const SPARE = 8

export type Selection = { readonly keys: ReadonlySet<string>; readonly active: string | null; readonly anchor: number }
export const noSelection: Selection = { keys: new Set(), active: null, anchor: 0 }

const rowId = (index: number) => `file-row-${index}`

/** The row whose name is open for editing, and what was typed in it before. */
export type Renaming = { readonly key: string; readonly draft?: string }

type ListProps = {
  rows: readonly Row[]
  /** By folder: the app that keeps its files there. */
  apps: ReadonlyMap<string, AppFolder>
  selection: Selection
  sort: Sort
  readOnly: boolean
  trash: boolean
  /** Whether rows come from many folders, so each says which. */
  flat: boolean
  renaming: Renaming | null
  /** The folder a drag of files is over. */
  dropFolder: string | null
  onSelect: (s: Selection) => void
  onSort: (key: SortKey) => void
  onOpen: (row: Row) => void
  onRename: (row: Row, name: string | null) => void
  onRefuseName: (row: Row, name: string, leaving: boolean) => boolean
  onKey: (e: KeyboardEvent) => void
}

/**
 * The files as a grid that draws only the rows in view, so ten thousand scroll like ten. Focus stays on the
 * grid and the active row is named to assistive technology, because the row itself may scroll away.
 */
export function FileList(props: ListProps) {
  const { rows, selection, renaming } = props
  // Held as state: the menu's trigger can replace the elements inside it, and what is measured must follow.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const coarse = useMediaQuery('(pointer: coarse)')
  const narrow = width > 0 && width < NARROW
  const guest = useWorkspace((s) => s.guest)
  const who = width >= ROOM_FOR_WHO && !props.trash && !guest
  const rowHeight = narrow ? ROW.narrow : coarse ? ROW.coarse : ROW.wide

  const [lines, look] = useLines(rowHeight, SPARE)

  useLayoutEffect(() => {
    const el = scroller
    if (!el) return
    const measure = () => {
      setWidth(el.clientWidth)
      look(el)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [scroller, look])

  const active = selection.active === null ? -1 : rows.findIndex((r) => r.key === selection.active)
  // Only a new active row is brought into view. Files arriving above it must not pull the list back to it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useLayoutEffect(() => {
    const el = scroller
    if (!el || active < 0) return
    const top = active * rowHeight
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight
  }, [scroller, selection.active])

  const wasRenaming = useRef(false)
  useEffect(() => {
    if (wasRenaming.current && renaming === null) grid.current?.focus({ preventScroll: true })
    wasRenaming.current = renaming !== null
  }, [renaming])

  const last = Math.min(rows.length, lines.to)
  const first = Math.max(0, Math.min(lines.from, last - (lines.to - lines.from)))
  // A name being typed stays on the page however far the list scrolls. The rows stay in order, because
  // moving an element takes the focus out of it.
  const kept = [active, renaming === null ? -1 : rows.findIndex((r) => r.key === renaming.key)]
  const shown = [
    ...new Set([
      ...kept.filter((i) => i >= 0 && i < first),
      ...Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i),
      ...kept.filter((i) => i >= last),
    ]),
  ].sort((a, b) => a - b)

  const range = (from: number, to: number) =>
    new Set(rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.key))
  const goTo = (index: number, extend: boolean) => {
    const to = Math.max(0, Math.min(rows.length - 1, index))
    const row = rows[to]
    if (!row) return
    const anchor = extend ? selection.anchor : to
    props.onSelect({ keys: extend ? range(anchor, to) : new Set([row.key]), active: row.key, anchor })
  }
  const toggle = (index: number) => {
    const row = rows[index]
    if (!row) return
    const keys = new Set(selection.keys)
    if (!keys.delete(row.key)) keys.add(row.key)
    props.onSelect({ keys, active: row.key, anchor: index })
  }
  const takeKeys = () => grid.current?.focus({ preventScroll: true })
  const all = rows.length > 0 && selection.keys.size === rows.length
  const selectAll = () => props.onSelect({ ...selection, keys: all ? new Set() : new Set(rows.map((r) => r.key)) })

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    const page = Math.max(1, Math.floor((scroller?.clientHeight ?? 0) / rowHeight) - 1)
    const moves: Record<string, number> = {
      ArrowDown: active + 1,
      ArrowUp: active < 0 ? 0 : active - 1,
      PageDown: active + page,
      PageUp: active - page,
      Home: 0,
      End: rows.length - 1,
    }
    const to = moves[e.key]
    const current = rows[active]
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      if (!current) return
      void fileMenu.open({ payload: current.key, anchor: document.getElementById(rowId(active)) ?? undefined })
    } else if (to !== undefined) goTo(to, e.shiftKey)
    else if (e.key === ' ') toggle(active)
    else if (e.key === 'Enter' && current) props.onOpen(current)
    else if (e.key.toLowerCase() === 'a' && (e.metaKey || e.ctrlKey)) selectAll()
    else return props.onKey(e)
    e.preventDefault()
  }

  const onClick = (e: MouseEvent, index: number) => {
    const row = rows[index]
    if (!row) return
    if (coarse) props.onOpen(row)
    else if (e.metaKey || e.ctrlKey) toggle(index)
    else goTo(index, e.shiftKey)
  }

  const handlers: RowHandlers = {
    onClick,
    onToggle(index) {
      toggle(index)
      takeKeys()
    },
    onOpen: props.onOpen,
    onRename: props.onRename,
    onRefuseName: props.onRefuseName,
  }
  const on = useRef(handlers)
  useLayoutEffect(() => {
    on.current = handlers
  })

  return (
    <MenuContextTrigger
      controller={fileMenu}
      className="files-grid-area"
      disabled={coarse || !rows.length}
      onContextMenuCapture={(e: MouseEvent<HTMLElement>) => {
        const at = (e.target as HTMLElement).closest<HTMLElement>('[data-index]')?.dataset.index
        const row = at === undefined ? undefined : rows[Number(at)]
        if (row && !selection.keys.has(row.key)) goTo(Number(at), false)
        else if (!row && !selection.keys.size) e.stopPropagation()
      }}
    >
      <div
        ref={grid}
        role="grid"
        className="files-grid"
        {...dataAttrs({ 'data-narrow': narrow, 'data-who': who, 'data-many': selection.keys.size > 1 })}
        tabIndex={0}
        aria-label={props.trash ? text.files.trash : text.files.list}
        aria-multiselectable="true"
        aria-rowcount={rows.length + 1}
        aria-colcount={who ? 6 : 5}
        aria-activedescendant={active >= 0 ? rowId(active) : undefined}
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          // A press picks its own row; the keyboard starts from the first one in view.
          if (e.target !== e.currentTarget || active >= 0 || !e.currentTarget.matches(':focus-visible')) return
          const index = Math.min(rows.length - 1, Math.ceil((scroller?.scrollTop ?? 0) / rowHeight))
          const row = rows[index]
          if (row) props.onSelect({ ...selection, active: row.key, anchor: index })
        }}
      >
        <Header
          {...props}
          who={who}
          all={all}
          some={selection.keys.size > 0}
          onSelectAll={() => {
            selectAll()
            if (!document.activeElement?.matches(':focus-visible')) takeKeys()
          }}
        />
        <div
          ref={setScroller}
          className="files-scroll"
          role="rowgroup"
          onScroll={(e) => {
            const el = e.currentTarget
            flushSync(() => look(el))
          }}
        >
          <div className="files-space" role="presentation" style={{ blockSize: rows.length * rowHeight }}>
            {shown.map((index) => {
              const row = rows[index]
              return row ? (
                <FileRow
                  key={row.key}
                  row={row}
                  index={index}
                  top={index * rowHeight}
                  height={rowHeight}
                  who={who}
                  narrow={narrow}
                  trash={props.trash}
                  flat={props.flat}
                  app={row.kind === 'folder' ? props.apps.get(row.path) : undefined}
                  renaming={renaming?.key === row.key ? renaming : null}
                  over={row.kind === 'folder' && props.dropFolder === row.path}
                  selected={selection.keys.has(row.key)}
                  active={index === active}
                  on={on}
                />
              ) : null
            })}
          </div>
        </div>
      </div>
    </MenuContextTrigger>
  )
}

function Header({
  sort,
  trash,
  who,
  onSort,
  all,
  some,
  onSelectAll,
}: Pick<ListProps, 'sort' | 'trash' | 'onSort'> & {
  who: boolean
  all: boolean
  some: boolean
  onSelectAll: () => void
}) {
  const column = (key: SortKey, label: string, className: string) => {
    const on = sort.key === key
    return (
      <span
        role="columnheader"
        className={className}
        aria-sort={on ? (sort.descending ? 'descending' : 'ascending') : 'none'}
      >
        <button type="button" className="files-sort" onClick={() => onSort(key)}>
          {label}
          {on ? <AinaIcon name={sort.descending ? 'alt-arrow-down' : 'alt-arrow-up'} /> : null}
        </button>
      </span>
    )
  }
  return (
    <div role="row" aria-rowindex={1} className="files-head">
      <span role="columnheader" className="files-cell-check">
        <input
          type="checkbox"
          className="files-check"
          aria-label={text.files.selectAll}
          ref={(box) => {
            if (box) box.indeterminate = !all && some
          }}
          checked={all}
          onChange={onSelectAll}
        />
      </span>
      {column('name', text.files.columns.name, 'files-cell-name')}
      {column('size', text.files.columns.size, 'files-cell-size')}
      {who ? (
        <span role="columnheader" className="files-cell-who">
          {text.files.columns.updatedBy}
        </span>
      ) : null}
      {column('updatedAt', trash ? text.files.field.deleted : text.files.columns.updatedAt, 'files-cell-time')}
      <span role="columnheader" className="files-cell-more">
        <span className="visually-hidden">{text.files.columns.actions}</span>
      </span>
    </div>
  )
}

type RowHandlers = Pick<ListProps, 'onOpen' | 'onRename' | 'onRefuseName'> & {
  onClick: (e: MouseEvent, index: number) => void
  onToggle: (index: number) => void
}

/** Drawn again only when something about it changed: while the list scrolls, most of its rows stay as they are. */
const FileRow = memo(function FileRow({
  row,
  index,
  top,
  height,
  who,
  narrow,
  trash,
  flat,
  app,
  renaming,
  over,
  selected,
  active,
  on,
}: {
  row: Row
  index: number
  top: number
  height: number
  who: boolean
  narrow: boolean
  trash: boolean
  flat: boolean
  app: AppFolder | undefined
  /** What is being typed for its name, or null when it is not being renamed. */
  renaming: Renaming | null
  /** Files are being dragged over it. */
  over: boolean
  selected: boolean
  active: boolean
  on: RefObject<RowHandlers>
}) {
  const file = row.kind === 'file' ? row.file : null
  const at = file
    ? trash
      ? (file.deletedAt ?? file.updatedAt)
      : file.updatedAt
    : row.kind === 'folder' && row.updatedAt
  const size = fileSize(file ? file.size : row.kind === 'folder' ? row.size : 0)
  const count = row.kind === 'folder' ? text.files.count(row.count) : null
  return (
    <div
      id={rowId(index)}
      role="row"
      aria-rowindex={index + 2}
      aria-selected={selected}
      className="files-row"
      data-index={index}
      {...dataAttrs({
        'data-selected': selected,
        'data-active': active,
        'data-folder': row.kind === 'folder' ? row.path : undefined,
        'data-drop': over,
      })}
      style={{ translate: `0 ${top}px`, blockSize: height }}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[data-own-press]')) on.current.onClick(e, index)
      }}
      onDoubleClick={(e) => {
        if (!(e.target as HTMLElement).closest('[data-own-press]')) on.current.onOpen(row)
      }}
    >
      <span role="gridcell" className="files-cell-check" data-own-press="">
        <input
          type="checkbox"
          className="files-check"
          tabIndex={-1}
          aria-label={text.files.select(row.name)}
          checked={selected}
          onChange={() => on.current.onToggle(index)}
        />
      </span>
      <span role="gridcell" className="files-cell-name">
        <FileIcon family={file ? file.family : 'folder'} />
        <span className="files-name-lines">
          {renaming ? (
            <span data-own-press="" className="files-rename-box">
              <InlineRename
                className="files-rename"
                initial={row.name}
                draft={renaming.draft}
                keepExtension={file !== null}
                onCommit={(name) => on.current.onRename(row, name)}
                onCancel={() => on.current.onRename(row, null)}
                refuse={(name, leaving) => on.current.onRefuseName(row, name, leaving)}
              />
            </span>
          ) : (
            <span className="files-name-line">
              <FileName name={row.name} />
              {app ? (
                <span className="files-app" title={text.files.ofApp(app.title)}>
                  <NodeIcon kind="app" icon={app.icon} size={14} />
                  <span className="visually-hidden">{text.files.ofApp(app.title)}</span>
                  <span aria-hidden="true">{app.title}</span>
                </span>
              ) : null}
              {file && file.version > 1 ? (
                <span className="files-versions">{text.files.versionCount(file.version)}</span>
              ) : null}
              {file?.tags.length ? (
                <span className="files-tags">
                  {file.tags.slice(0, 3).map((t) => (
                    <span key={t} className="file-tag">
                      {t}
                    </span>
                  ))}
                  {file.tags.length > 3 ? <span className="file-tag">+{file.tags.length - 3}</span> : null}
                </span>
              ) : null}
            </span>
          )}
          {file && flat ? (
            <span className={narrow ? 'visually-hidden' : 'files-where'}>{file.folder || text.files.top}</span>
          ) : null}
          <span className="files-sub" aria-hidden="true">
            {file && flat && narrow ? `${file.folder || text.files.top} · ` : ''}
            {count ?? size}
            {at ? ` · ${relativeTime(at)}` : ''}
          </span>
        </span>
      </span>
      <span role="gridcell" className="files-cell-size">
        {count ?? size}
      </span>
      {who ? (
        <span role="gridcell" className="files-cell-who">
          {file?.updatedBy ? (
            <>
              <ActorAvatar actor={file.updatedBy} />
              <span title={actorName(file.updatedBy)}>
                {file.updatedBy.kind === 'automation' ? '' : actorShortName(file.updatedBy)}
              </span>
            </>
          ) : null}
        </span>
      ) : null}
      <span role="gridcell" className="files-cell-time">
        {at ? (
          <time dateTime={at} title={absoluteTime(at)}>
            {relativeTime(at)}
          </time>
        ) : null}
      </span>
      <span role="gridcell" className="files-cell-more" data-own-press="">
        <MenuTrigger
          controller={fileMenu}
          className="aina-icon-button"
          tabIndex={-1}
          aria-label={text.files.actionsOf(row.name)}
          payload={row.key}
        >
          <AinaIcon name="menu-dots" />
        </MenuTrigger>
      </span>
    </div>
  )
})

/** A long name is cut in the middle: the extension says what the file is, so it always stays. */
export function FileName({ name }: { name: string }) {
  const dot = name.lastIndexOf('.')
  const split = dot > 0 && name.length - dot <= 12
  return (
    <span className="file-name" title={name}>
      <span>{split ? name.slice(0, dot) : name}</span>
      {split ? name.slice(dot) : null}
    </span>
  )
}

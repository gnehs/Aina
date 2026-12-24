import { AinaIcon, Button, Loading } from '@aina/ui'
import { shownAgent } from '../../../../server/src/core/actor'
import './database/database.css'
import '../../styles/files.css'
import { createMenuController } from '@ui-sdk/react/menu'
import { createPopoverController, Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { type DragEvent, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { familyOf } from '../../../../server/src/core/filetype'
import {
  type CellValue,
  type Column,
  cellText,
  idsOf,
  isBlank,
  limits,
  type Option,
  type Ref,
  slotColumn,
  slotsOf,
} from '../../../../server/src/kinds/database/model'
import { api } from '../../api/client'
import type { NodeId, ProjectId, RestorePointId } from '../../domain'
import { notify, reportFailure, takeBack } from '../../state/feedback'
import { receiveFiles } from '../../state/imports'
import { recallTable, rememberTable, rememberView } from '../../state/lastView'
import { type Shown, useShown } from '../../state/past'
import { navigate, useRoute } from '../../state/router'
import { addUploads, whenUploaded } from '../../state/uploads'
import { nodeById, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { carriesFiles, readDrop } from '../files/drop'
import { Preview as FilePreview, type Previewed } from '../files/Preview'
import { useMediaQuery } from '../hooks'
import { SaveStatus } from '../main/SaveStatus'
import { openHistory } from '../overlays'
import { ActorAvatar } from '../parts'
import { type CellActions, CellPanel } from './database/CellPanel'
import { CellClashCard, RefusedCard, RowClashCard } from './database/clashes'
import { type Dates, today } from './database/dates'
import { ConfirmChange, OptionsDialog, type Pending, RelateDialog } from './database/dialogs'
import type { Leave, OpenEditor } from './database/editing'
import { CellInput, isTyped } from './database/editors'
import { type Fresh, useFresh } from './database/fresh'
import { Gallery } from './database/Gallery'
import { ADD, type At, FOOT, Grid, type GridHandle, GUTTER, HEAD } from './database/Grid'
import { layoutFor } from './database/layout'
import { filesIn, refOfFile } from './database/linked'
import { Month } from './database/Month'
import { type ColumnAction, ColumnMenu, type RowAction, RowMenu, SummaryMenu } from './database/menus'
import { usePasting } from './database/Pasting'
import { type OpenRow, RowDialog } from './database/RowDialog'
import { writable } from './database/rules'
import {
  type ColumnOp,
  clashKey,
  type Preview,
  type TableSession,
  type TableState,
  type ViewChange,
  type ViewPatch,
} from './database/session'
import { pastSession, sessionFor } from './database/sessions'
import type { Step } from './database/steps'
import { TableTabs } from './database/TableTabs'
import { Timeline } from './database/Timeline'
import { type Draft, draftFor, draftsOf, NewColumnForm, type TableChoice, Toolbar } from './database/Toolbar'
import {
  changeTables,
  knownTables,
  openTables,
  readTables,
  type TableInfo,
  type TableOp,
  useTables,
} from './database/tables'
import { ViewMenu } from './database/ViewMenu'
import { InProject } from './database/values'

const t = text.database
const POLL_MS = 3000
const FLASH_MS = 2400

/** Reads others' changes every few seconds while the page is visible, and right after any write here. */
function usePolling(session: TableSession | null) {
  const revision = useWorkspace((s) => s.revision)
  useEffect(() => {
    void revision
    void session?.sync()
  }, [session, revision])
  useEffect(() => {
    if (!session) return
    const tick = () => {
      if (document.visibilityState === 'visible') void session.sync()
    }
    const timer = setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    // Back after signing in again: what waited for that goes out now.
    session.retry()
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
    }
  }, [session])
}

function Status({ state, editable, onRetry }: { state: TableState; editable: boolean; onRetry: () => void }) {
  const guest = useWorkspace((s) => s.guest)
  if (!editable) return guest ? null : <p className="db-status">{t.readOnly}</p>
  const { save } = state
  return (
    <>
      <SaveStatus is={save.kind} />
      <p className="db-status" role="status" data-state={save.kind}>
        {save.kind === 'failed' || save.kind === 'offline' ? (
          <>
            <span className="db-status-text">
              {save.kind === 'failed' ? t.save.failed(save.message) : t.save.offline}
            </span>
            <Button small variant="ghost" onClick={onRetry}>
              {t.save.retry}
            </Button>
          </>
        ) : null}
      </p>
    </>
  )
}

/** That an agent changed something here since this person was last here, and the way to what it was. */
function News({ fresh, onOpen }: { fresh: Fresh; onOpen: () => void }) {
  return (
    <p className="db-news">
      <ActorAvatar actor={fresh.by} size={20} />
      <span className="db-news-words">
        {t.fresh.said(shownAgent(fresh.by).name, fresh.others, fresh.added, fresh.changed)}
      </span>
      <Button small variant="ghost" onClick={onOpen}>
        {t.fresh.see}
      </Button>
    </p>
  )
}

/** The notice that something was undone, with the way to do it again. */
const UNDONE = 'database undone'
const deletedNotice = (rowId: string) => `deleted ${rowId}`

/** The cell an editor is open for, and what was in it when it opened. */
type Editing = { readonly at: At; readonly column: Column; readonly value: CellValue | null }

function OpenTable({
  projectId,
  nodeId,
  table,
  siblings,
  panelId,
  editable,
  past,
}: {
  projectId: ProjectId
  nodeId: NodeId
  table: TableInfo
  /** The tables of this database, this one included. */
  siblings: readonly TableInfo[]
  panelId: string
  editable: boolean
  /** The restore point it is seen in, or null for now. */
  past: RestorePointId | null
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: another name is not another table
  const session = useMemo(
    () => (past ? pastSession(projectId, nodeId, table, past) : sessionFor(projectId, nodeId, table)),
    [projectId, nodeId, table.id, past],
  )
  useEffect(() => {
    session.setEditable(editable)
    void session.open()
    return () => session.flush()
  }, [session, editable])
  usePolling(past ? null : session)
  const state = useSyncExternalStore(session.subscribe, session.snapshot)
  const { columns, config, rows } = state
  const compact = useMediaQuery('(max-width: 640px), (pointer: coarse)')
  const layout = useMemo(() => layoutFor(compact), [compact])
  const shown = useMemo(() => columns.filter((c, i) => i === 0 || !config.hidden.includes(c.id)), [columns, config])

  const view = state.views.find((v) => v.id === state.viewId)?.type ?? 'table'
  const dateColumn = slotsOf[view].includes('date') ? slotColumn('date', config, columns) : undefined
  const endColumn = view === 'timeline' ? slotColumn('end', config, columns) : undefined
  useEffect(() => {
    if (state.viewId && !past) rememberView(table.id, state.viewId)
  }, [table.id, state.viewId, past])
  // Someone else may have deleted it: the list, read again, says where to go.
  useEffect(() => {
    if (state.phase === 'missing') void readTables(projectId, nodeId, past)
  }, [projectId, nodeId, state.phase, past])

  const guest = useWorkspace((s) => s.guest)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a row is looked up again once there are others
  const has = useCallback((rowId: string) => session.row(rowId) !== null, [session, rows])
  const fresh = useFresh(
    { projectId, nodeId, tableId: table.id },
    { wanted: editable && !guest && state.phase === 'ready', arrivals: state.arrivals, has },
  )

  const grid = useRef<GridHandle>(null)
  const [popovers] = useState(() => ({
    editor: createPopoverController(),
    newColumn: createPopoverController(),
    filter: createPopoverController(),
    column: createMenuController(),
    row: createMenuController(),
    summary: createMenuController(),
  }))
  const [inCell, setInCell] = useState<Editing | null>(null)
  const [beside, setBeside] = useState<Editing | null>(null)
  /** The editor that is open in the table or beside it. */
  const editorRef = useRef<OpenEditor | null>(null)
  useEffect(() => {
    session.takeOpen = () => editorRef.current?.save() ?? true
    return () => {
      session.takeOpen = () => true
    }
  }, [session])
  const [renaming, setRenaming] = useState<string | null>(null)
  const [options, setOptions] = useState<string | null>(null)
  const [relating, setRelating] = useState<string | null>(null)
  const targets = useTargets(projectId, nodeId, table, siblings)
  const [confirm, setConfirm] = useState<Pending | null>(null)
  const [busy, setBusy] = useState(false)
  const [drafts, setDrafts] = useState<readonly Draft[]>([])
  /** Someone can delete the row or the column, or a filter can leave it out, while its cell is open. */
  const cellThere = !inCell || (rows.some((r) => r.id === inCell.at.row) && shown.some((c) => c.id === inCell.at.col))
  useEffect(() => {
    if (!cellThere) setInCell(null)
  }, [cellThere])
  const [flashing, setFlashing] = useState<string | null>(null)

  const openCell = useCallback(
    (at: At, element: HTMLElement) => {
      const column = columns.find((c) => c.id === at.col)
      const row = session.row(at.row)
      if (!column || !row) return
      const value = row.cells[column.id] ?? null
      if (!editable || !writable(column)) {
        if (value === null || column.type === 'bool') return
        if (editable ? column.to !== null && isBlank(value, column) : isBlank(value, column)) return
        setBeside({ at, column, value })
        return void popovers.editor.open({ anchor: element })
      }
      if (column.type === 'bool') return session.edit(at.row, column, value === true ? null : true, value)
      const next = { at, column, value }
      if (isTyped(column) && !compact) return setInCell(next)
      setBeside(next)
      void popovers.editor.open({ anchor: element })
    },
    [columns, compact, editable, popovers, session],
  )

  // Losing the right to edit closes what is open; what was typed in it is kept with the rest that was not saved.
  useEffect(() => {
    if (editable) return
    editorRef.current?.close()
    setInCell(null)
  }, [editable])

  /** Goes to the cell beside one just edited and edits that too, so a row fills in without the mouse. */
  const leave = (at: At, how: Leave) => {
    const line = rows.findIndex((r) => r.id === at.row)
    if (how === 'stay' || line < 0) return grid.current?.focus(at)
    const cells = shown.map((c) => ({ row: at.row, col: c.id }))
    const i = cells.findIndex((c) => c.col === at.col) + (how === 'next' ? 1 : -1)
    const other = rows[line + (how === 'next' ? 1 : -1)]
    const edge = how === 'next' ? shown[0] : shown.at(-1)
    const to = cells[i] ?? (other && edge ? { row: other.id, col: edge.id } : at)
    openAfterMove(to, to !== at)
  }
  const openAfterMove = (to: At, open: boolean) => {
    grid.current?.focus(to)
    const column = columns.find((c) => c.id === to.col)
    if (!open || column?.type === 'bool') return
    // The cell may have to be scrolled into the page before there is an element to open at.
    requestAnimationFrame(() => {
      const el = grid.current?.element(to)
      if (el) openCell(to, el)
    })
  }

  const store = (e: Editing, value: CellValue | null) => session.edit(e.at.row, e.column, value, e.value)
  const alsoPick = (rowId: string, column: Column, id: string) => {
    const now = session.row(rowId)?.cells[column.id] ?? null
    session.edit(rowId, column, column.type === 'multi' ? [...(now === null ? [] : idsOf(now)), id] : id, now)
  }
  const refused = (typed: string, why: string) =>
    notify(t.edit.notKept(typed.length > 40 ? `${typed.slice(0, 40)}…` : typed), { type: 'warning', description: why })

  /** By cell: files on their way there. */
  const uploading = useRef(new Map<string, number>())
  /** Puts files in a cell once they are uploaded; each goes in as soon as it is there. */
  const uploadTo = (rowId: string, column: Column, files: readonly File[]) => {
    const cell = `${rowId} ${column.id}`
    const coming = uploading.current.get(cell) ?? 0
    const has = idsOf(session.row(rowId)?.cells[column.id] ?? []).length + coming
    if (has + files.length > limits.links) {
      const description = t.links.fullUpload(has, files.length)
      return notify(t.links.full, { type: 'warning', description })
    }
    uploading.current.set(cell, coming + files.length)
    for (const id of addUploads(
      projectId,
      files.map((file) => ({ file, folder: '' })),
    )) {
      void whenUploaded(id).then((file) => {
        uploading.current.set(cell, (uploading.current.get(cell) ?? 1) - 1)
        if (!file) return
        const row = session.row(rowId)
        const live = session.snapshot().columns.find((c) => c.id === column.id)
        if (!row || live?.type !== 'file') return notify(t.links.uploadedLate(file.name), { type: 'warning' })
        const now = row.cells[column.id] ?? null
        if (idsOf(now ?? []).length >= limits.links) return notify(t.links.uploadedFull(file.name), { type: 'warning' })
        session.pick(column.id, [refOfFile(file)])
        const named = session.snapshot().columns.find((c) => c.id === column.id) ?? live
        session.edit(rowId, named, [...new Set([...idsOf(now ?? []), file.id])], now)
      })
    }
  }
  const [previewing, setPreviewing] = useState<{ files: readonly Ref[]; at: string } | null>(null)

  const actionsFor = (rowId: string, column: Column): CellActions => ({
    onPick: session.pick,
    onUpload: (files) => uploadTo(rowId, column, files),
    onPreview: (files, at) => setPreviewing({ files, at }),
    onCreate: (name) => createOption(column, name),
    onCreatedLate: (id) => alsoPick(rowId, column, id),
  })

  const [opened, setOpened] = useState<OpenRow | null>(null)
  const openRow = (rowId: string, columnId?: string) => {
    const column = columns.find((c) => c.id === columnId)
    const value = columnId ? (session.row(rowId)?.cells[columnId] ?? null) : null
    setOpened({ rowId, field: column ? { column, value } : null })
  }
  /**
   * A new row starts with the options every row on screen has, or the filter would leave it out as soon as it is
   * drawn again. Only what a filter names exactly is filled in; a comparison leaves too much to guess.
   */
  const create = (after: string | null | undefined, step: Step) => {
    const id = session.create(after, step)
    if (config.match === 'any' && config.filters.length > 1) return id
    for (const f of config.filters) {
      const column = columns.find((c) => c.id === f.column)
      if (f.op !== 'eq' || column?.type !== 'select' || typeof f.value !== 'string') continue
      session.edit(id, column, f.value, null, step)
    }
    return id
  }
  /** Where a view goes by dates, a new row gets one, or it would not show. */
  const addDated = (day: string) => {
    const step = session.step('add')
    const id = create(undefined, step)
    if (dateColumn) session.edit(id, dateColumn, day, null, step)
    openRow(id, columns[0]?.id)
  }
  /** Only the date that changed is written, over what it was when the person took hold of it. */
  const editDates = (rowId: string, from: Dates, to: Dates) => {
    const step = session.step('dates')
    if (dateColumn) session.edit(rowId, dateColumn, to.start, from.start, step)
    if (endColumn) session.edit(rowId, endColumn, to.end, from.end, step)
  }

  const addRow = (after?: string | null) => {
    if (view !== 'table') {
      if (dateColumn) return addDated(today())
      return openRow(create(undefined, session.step('add')), columns[0]?.id)
    }
    const id = create(after, session.step('add'))
    const [first] = shown
    if (first) requestAnimationFrame(() => openAfterMove({ row: id, col: first.id }, true))
  }

  const removeRow = (rowId: string) => {
    const [title] = columns
    const row = session.row(rowId)
    const name = title && row ? cellText(row.cells[title.id], title) : ''
    setOpened(null)
    const undo = session.remove(rowId)
    notify(t.row.deleted(name.slice(0, 40)), {
      id: deletedNotice(rowId),
      duration: 8000,
      action: { label: t.row.undo, onAction: () => void undo() },
    })
  }

  useEffect(() => {
    for (const c of state.clashes) if (c.kind === 'row') takeBack(deletedNotice(c.rowId))
  }, [state.clashes])

  /** Filters and sorts are saved as they are set and have no undo, which is worth saying to whoever tries. */
  const viewChanged = useRef(false)
  const setView = (patch: ViewPatch) => {
    if (patch.filters || patch.sorts) viewChanged.current = true
    session.setView(patch)
  }

  /** Undoes the newest thing done here, or `step`, and says what became of that. */
  const travel = async (which: 'undo' | 'redo', step?: Step) => {
    const went = await (which === 'undo' ? session.undo(step) : session.redo())
    const u = t.undo
    const say = (title: string, more: Parameters<typeof notify>[1]) => {
      takeBack('database undo')
      notify(title, { id: 'database undo', ...more })
    }
    if (went.kind === 'nothing') {
      if (which === 'undo' && viewChanged.current) return say(u.viewOnly, { type: 'info', description: u.viewOnlyHint })
      return say(which === 'undo' ? u.nothing : u.nothingAgain, { type: 'info' })
    }
    if (went.kind === 'waiting') return say(u.waiting, { type: 'warning', description: u.waitingHint })
    const { deed, at, again } = went.step
    if (went.kind === 'dropped') return say(u.dropped(u.deeds[deed]), { type: 'success' })
    if (went.kind === 'unsure') return say(u.unsure(u.deeds[deed]), { type: 'warning', duration: 9000 })
    if (went.kind === 'refused') {
      const who = went.who.join('、')
      const what = which === 'undo' ? u.button : u.again
      const title = (went.partly ? u.refusedPartly : u.refused)(u.deeds[deed], what)
      const description = went.rule ?? (went.partly ? u.partly(who) : u.refusedWhy(who))
      return say(title, { type: 'warning', duration: 9000, description })
    }
    if (again) takeBack(deletedNotice(again))
    if (at && session.row(at.row)) grid.current?.focus(at)
    if (which === 'undo') {
      const action = { label: u.again, onAction: () => void travel('redo') }
      return say(u.undone(u.deeds[deed]), { id: UNDONE, type: 'success', action })
    }
    const action = { label: u.button, onAction: () => void travel('undo', went.step) }
    say(u.redone(u.deeds[deed]), { type: 'success', action })
  }
  // Something new was done since: there is nothing left to do again.
  useEffect(() => {
    if (!state.canRedo) takeBack(UNDONE)
  }, [state.canRedo])
  const section = useRef<HTMLElement>(null)
  const travelRef = useRef(travel)
  travelRef.current = travel
  useEffect(() => {
    if (!editable) return
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase()
      const redo = (key === 'z' && e.shiftKey) || (key === 'y' && e.ctrlKey && !e.shiftKey)
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing || e.defaultPrevented || !(redo || key === 'z')) return
      const target = e.target as HTMLElement
      // What is being typed has an undo of its own.
      if (target.closest('input, textarea, select, [contenteditable]')) return
      if (target !== document.body && !section.current?.contains(target) && !target.closest('.db-row-dialog')) return
      e.preventDefault()
      void travelRef.current(redo ? 'redo' : 'undo')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editable])

  const undoable = (message: string, step: Step) =>
    notify(message, {
      type: 'success',
      duration: 8000,
      ...(step.changes.length ? { action: { label: t.row.undo, onAction: () => void travel('undo', step) } } : {}),
    })
  const pasting = usePasting({
    ...{ projectId, nodeId, session, grid, shown },
    onUndo: (step) => void travel('undo', step),
  })

  /**
   * Changes a column, asking first when that touches what is in it. Only what the person was told of is
   * done: when the values have changed since, they are asked again with the new numbers.
   */
  const changeColumn = async (column: Column, op: ColumnOp, agreed: Preview | null = null) => {
    setBusy(true)
    const step = session.step('column')
    let preview = agreed
    let done: Awaited<ReturnType<typeof session.changeAgreed>> = 'stale'
    while (done === 'stale') {
      if (preview) done = await session.changeAgreed([op], preview, step)
      if (done !== 'stale') break
      preview = await session.preview([op])
      const effect = preview?.effects[0]
      if (!preview) done = null
      else if (effect && (effect.lost > 0 || effect.rewritten > 0)) {
        setConfirm({ column, op, preview, again: agreed !== null })
        return setBusy(false)
      }
    }
    setBusy(false)
    setConfirm(null)
    if (!done) return
    if (op.op === 'retype') undoable(t.columnMenu.retyped(column.name, t.types[op.type]), step)
    if (op.op === 'delete') undoable(t.columnMenu.deleted(column.name), step)
  }

  const changeView = async (change: ViewChange) => {
    const name = change.op === 'delete' && state.views.find((v) => v.id === change.viewId)?.name
    const step = session.step('view')
    const done = await session.changeView(change, step)
    if (done && name) undoable(t.views.deleted(name), step)
  }

  const onColumn = (action: ColumnAction, column: Column) => {
    const i = shown.indexOf(column)
    if (action.startsWith('type:')) {
      const type = action.slice(5) as Column['type']
      if (type === 'relation') return setRelating(column.id)
      if (type !== column.type) void changeColumn(column, { op: 'retype', column: column.id, type })
      return
    }
    switch (action) {
      case 'rename':
        return setRenaming(column.id)
      case 'options':
        return setOptions(column.id)
      case 'filter':
        setDrafts([...draftsOf(config), draftFor(column)])
        void popovers.filter.open()
        return
      case 'ascending':
      case 'descending':
        return setView({ sorts: [{ column: column.id, desc: action === 'descending' }] })
      case 'left':
        void session.change([{ op: 'move', column: column.id, after: shown[i - 2]?.id ?? null }])
        return
      case 'right':
        void session.change([{ op: 'move', column: column.id, after: shown[i + 1]?.id ?? null }])
        return
      case 'hide':
        return session.setView({ hidden: [...config.hidden, column.id] })
      case 'delete':
        void changeColumn(column, { op: 'delete', column: column.id })
    }
  }

  const onRow = (action: RowAction, rowId: string) => {
    const i = rows.findIndex((r) => r.id === rowId)
    if (i === -1) return
    const before = (n: number) => rows[n]?.id ?? null
    if (action === 'above') addRow(before(i - 1))
    else if (action === 'below') addRow(rowId)
    else if (action === 'up' && i > 0) session.move(rowId, before(i - 2))
    else if (action === 'down' && i < rows.length - 1) session.move(rowId, before(i + 1))
    else if (action === 'copy') pasting.copyRow(rowId)
    else if (action === 'paste') pasting.askFrom(rowId)
    else if (action === 'delete') removeRow(rowId)
  }

  const onOpen = (at: At, element: HTMLElement) => {
    if (at.row === HEAD && at.col === ADD) void popovers.newColumn.open({ anchor: element })
    else if (at.row === HEAD) void popovers.column.open({ payload: at.col, anchor: element })
    else if (at.row === FOOT) {
      if (editable && at.col !== shown[0]?.id) void popovers.summary.open({ payload: at.col, anchor: element })
    } else if (at.col === GUTTER) {
      if (editable) void popovers.row.open({ payload: at.row, anchor: element })
    } else openCell(at, element)
  }

  const onRename = (columnId: string, name: string | null) => {
    setRenaming(null)
    grid.current?.focus({ row: HEAD, col: columnId })
    if (!name) return
    if (columns.some((c) => c.id !== columnId && c.name === name)) {
      return notify(t.columnMenu.nameTaken(name), { type: 'warning' })
    }
    void session.change([{ op: 'rename', column: columnId, name }])
  }

  const createOption = async (column: Column, name: string): Promise<Option | null> => {
    const done = await session.change([{ op: 'add_options', column: column.id, options: [name] }], null)
    if (!done) return null
    const now = session.snapshot().columns.find((c) => c.id === column.id)
    return now?.options.find((o) => o.name === name) ?? null
  }

  const jump = useWorkspace((s) => s.jump)
  const ready = state.phase === 'ready'
  useEffect(() => {
    if (!ready || !jump || jump.nodeId !== nodeId || (jump.tableId && jump.tableId !== table.id)) return
    workspace.clearJump()
    const [first] = session.snapshot().columns
    if (!jump.blockId.startsWith('row_')) return grid.current?.focus({ row: HEAD, col: jump.blockId })
    if (!first || !session.reveal(jump.blockId)) return notify(t.jump.gone, { type: 'warning' })
    setFlashing(jump.blockId)
    if (view !== 'table') return setOpened({ rowId: jump.blockId, field: null })
    requestAnimationFrame(() => grid.current?.focus({ row: jump.blockId, col: first.id }))
  }, [jump, nodeId, table.id, ready, session, view])
  useEffect(() => {
    if (!flashing) return
    const timer = setTimeout(() => setFlashing(null), FLASH_MS)
    return () => clearTimeout(timer)
  }, [flashing])

  const fileDrop = useFileDropOnDatabase(editable, (data, at) => {
    const column = at && columns.find((c) => c.id === at.col)
    void readDrop(data, '').then((picked) => {
      if (at && column)
        uploadTo(
          at.row,
          column,
          picked.map((p) => p.file),
        )
      else receiveFiles(projectId, { kind: 'rows', nodeId, tableId: table.id }, picked)
    })
  })

  if (state.phase === 'loading') return <Blank />
  if (state.phase === 'missing') return <Blank says={t.gone} />
  if (state.phase === 'failed') return <Blank says={t.loadFailed} onRetry={() => void session.load()} />

  // The live column, so an option added while the list is open appears in it. Once it has another type or is
  // gone, the editor stays as it was opened: what is in it is told apart from the new column when it is saved.
  const besideColumn =
    beside && (columns.find((c) => c.id === beside.column.id && c.type === beside.column.type) ?? beside.column)
  const commitBeside = (value: CellValue | null, how: Leave) => {
    if (!beside) return
    store(beside, value)
    popovers.editor.close()
    leave(beside.at, how)
  }
  const cancelBeside = () => popovers.editor.close()
  const filtered = config.filters.length > 0
  const nothing = (
    <>
      <p>{filtered ? t.noMatches : editable ? t.noRows : t.noRowsReadOnly}</p>
      {filtered ? (
        <Button small onClick={() => setView({ filters: [] })}>
          {t.clearFilters}
        </Button>
      ) : null}
    </>
  )
  const laid = { rows, columns, editable, compact, onOpen: (rowId: string) => openRow(rowId) }
  const addDateColumn = () => {
    const names = new Set(columns.map((c) => c.name))
    let name: string = t.types.date
    for (let n = 2; names.has(name); n++) name = `${t.types.date} ${n}`
    return session.change([{ op: 'add', name, type: 'date' }])
  }
  return (
    <InProject value={projectId}>
      <section ref={section} className="db" aria-label={t.label} {...fileDrop.props}>
        {fileDrop.over ? (
          <div className="files-drop db-drop" aria-hidden="true">
            <p>
              <AinaIcon name="upload" />
              <strong>{text.imports.dropOnDatabase}</strong>
              <span>{text.imports.dropOnDatabaseHint}</span>
            </p>
          </div>
        ) : null}
        <Toolbar
          views={
            <ViewMenu
              views={state.views}
              current={state.viewId}
              columns={columns}
              config={config}
              editable={editable}
              onSelect={(viewId) => session.selectView(viewId)}
              onChange={(change) => void changeView(change)}
              onView={setView}
            />
          }
          fields={view === 'table' || view === 'gallery'}
          columns={columns}
          config={config}
          editable={editable}
          filterPopover={popovers.filter}
          drafts={drafts}
          setDrafts={setDrafts}
          onView={setView}
          onAddColumn={(anchor) => void popovers.newColumn.open({ anchor: anchor ?? undefined })}
          compact={compact}
          onAddRow={editable && view !== 'table' ? () => addRow() : undefined}
          canUndo={state.canUndo}
          onUndo={() => void travel('undo')}
          status={past ? null : <Status state={state} editable={editable} onRetry={() => session.again()} />}
        />
        {state.clashes.length || state.refused.length ? (
          <ul className="db-clashes" aria-live="polite">
            {state.refused.map((r) => (
              <RefusedCard key={r.step.n} refusal={r} session={session} />
            ))}
            {state.clashes.map((c) =>
              c.kind === 'cell' ? (
                <CellClashCard key={clashKey(c)} clash={c} session={session} />
              ) : (
                <RowClashCard
                  key={clashKey(c)}
                  clash={c}
                  onKeep={() => session.settle(c)}
                  onDelete={() => removeRow(c.rowId)}
                />
              ),
            )}
          </ul>
        ) : null}
        <div className="db-stage" id={panelId} role="tabpanel" aria-label={t.label}>
          {view === 'table' ? (
            <Grid
              handle={grid}
              columns={shown}
              rows={rows}
              total={state.total}
              config={config}
              layout={layout}
              editable={editable}
              busy={busy}
              renaming={renaming}
              flashing={flashing}
              fresh={fresh?.rows ?? null}
              editing={cellThere ? (inCell?.at ?? null) : null}
              marked={beside?.at ?? null}
              editor={
                inCell && cellThere ? (
                  <CellInput
                    key={`${inCell.at.row}:${inCell.at.col}`}
                    column={inCell.column}
                    value={inCell.value}
                    open={editorRef}
                    onCommit={(value, how) => {
                      store(inCell, value)
                      setInCell(null)
                      leave(inCell.at, how)
                    }}
                    onCancel={() => {
                      setInCell(null)
                      grid.current?.focus(inCell.at)
                    }}
                    onRefused={refused}
                  />
                ) : null
              }
              empty={rows.length === 0 ? <div className="db-empty">{nothing}</div> : null}
              onRename={onRename}
              onOpen={onOpen}
              onClear={(area) => (editable ? pasting.clear(area) : undefined)}
              onClipboard={(what, e) => pasting.onClipboard(what, e, editable)}
              onFile={(at, fileId) => {
                const column = columns.find((c) => c.id === at.col)
                const files = column && filesIn(session.row(at.row)?.cells[at.col], column)
                const file = files?.find((f) => f.id === fileId)
                if (files && file && !file.file?.gone) return setPreviewing({ files, at: fileId })
                const element = grid.current?.element(at)
                if (element) openCell(at, element)
              }}
              onAddRow={() => addRow()}
              onResize={(columnId, width) => session.setView({ widths: { [columnId]: width } })}
              onMenu={(at, element) => {
                if (at.row === HEAD || at.row === FOOT) onOpen(at, element)
                else if (editable) void popovers.row.open({ payload: at.row, anchor: element })
              }}
            />
          ) : (view === 'calendar' || view === 'timeline') && !dateColumn ? (
            <div className="db-needs">
              <p>{t.views.needsDate}</p>
              {editable ? <Button onClick={() => void addDateColumn()}>{t.views.addDate}</Button> : null}
            </div>
          ) : view === 'calendar' && dateColumn ? (
            <Month
              {...laid}
              key={state.viewId}
              column={dateColumn}
              onDate={(rowId, from, to) => session.edit(rowId, dateColumn, to, from, session.step('dates'))}
              onAdd={addDated}
            />
          ) : view === 'timeline' && dateColumn ? (
            <Timeline
              {...laid}
              key={state.viewId}
              start={dateColumn}
              end={endColumn}
              sorted={config.sorts.length > 0}
              onDates={editDates}
            />
          ) : (
            <Gallery
              {...laid}
              key={state.viewId}
              projectId={projectId}
              shown={shown}
              cover={slotColumn('cover', config, columns)}
            />
          )}
          {view !== 'table' && rows.length === 0 && (view === 'gallery' || filtered) ? (
            <div className="db-needs">{nothing}</div>
          ) : null}
        </div>
        {view !== 'table' || fresh ? (
          <div className="db-status-bar">
            {view !== 'table' ? <span className="db-count">{t.count(rows.length, state.total)}</span> : null}
            {fresh ? <News fresh={fresh} onOpen={() => openHistory({ projectId, nodeId })} /> : null}
          </div>
        ) : null}

        <Popover
          controller={popovers.editor}
          presentation={compact ? 'sheet' : 'popover'}
          onOpenChange={(open, details) => {
            if (open) return
            if (details.reason === 'escape-key') editorRef.current?.drop()
            else editorRef.current?.close()
          }}
          onOpenChangeComplete={(open) => {
            if (!open && !popovers.editor.isOpen()) setBeside(null)
          }}
        >
          <PopoverContent
            className="aina-popover db-editor"
            align="start"
            sideOffset={2}
            initialFocus="input, textarea"
            finalFocus={() => (beside && grid.current?.element(beside.at)) || grid.current?.active() || null}
          >
            {beside && besideColumn ? (
              <>
                <PopoverTitle className={compact ? 'aina-popover-title' : 'visually-hidden'}>
                  {t.edit.title(besideColumn.name)}
                </PopoverTitle>
                <CellPanel
                  key={`${beside.at.row}:${beside.at.col}`}
                  projectId={projectId}
                  editable={editable}
                  column={besideColumn}
                  value={beside.value}
                  open={editorRef}
                  onCommit={commitBeside}
                  onCancel={cancelBeside}
                  onRefused={refused}
                  actions={actionsFor(beside.at.row, besideColumn)}
                />
              </>
            ) : null}
          </PopoverContent>
        </Popover>

        <Popover controller={popovers.newColumn} presentation={compact ? 'sheet' : 'popover'}>
          <PopoverContent className="aina-popover db-popover" align="end" sideOffset={4} initialFocus="input">
            <PopoverTitle className="aina-popover-title">{t.newColumn.title}</PopoverTitle>
            <NewColumnForm
              targets={targets}
              suggested={newColumnName(columns)}
              taken={(name) => columns.some((c) => c.name === name)}
              onSubmit={(column) => {
                popovers.newColumn.close()
                void session.change([{ op: 'add', ...column }]).then((done) => {
                  const added = done && session.snapshot().columns.findLast((c) => !c.inverseOf)
                  if (added) requestAnimationFrame(() => grid.current?.focus({ row: HEAD, col: added.id }))
                })
              }}
            />
          </PopoverContent>
        </Popover>

        <ColumnMenu controller={popovers.column} columns={shown} editable={editable} onAction={onColumn} />
        <RowMenu controller={popovers.row} sorted={config.sorts.length > 0} onAction={onRow} />
        <SummaryMenu
          controller={popovers.summary}
          columns={shown}
          chosen={config.summaries}
          onChoose={(columnId, kind) => session.setView({ summaries: { [columnId]: kind } })}
        />
        <OptionsDialog
          column={columns.find((c) => c.id === options) ?? null}
          onClose={() => setOptions(null)}
          onSave={(column, list) => {
            setOptions(null)
            void changeColumn(column, { op: 'set_options', column: column.id, options: list })
          }}
        />
        <ConfirmChange
          pending={confirm}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={(p) => void changeColumn(p.column, p.op, p.preview)}
        />
        <RelateDialog
          column={columns.find((c) => c.id === relating) ?? null}
          targets={targets}
          onClose={() => setRelating(null)}
          onRelate={(column, target) => {
            setRelating(null)
            if (target !== column.target)
              void changeColumn(column, { op: 'retype', column: column.id, type: 'relation', table: target })
          }}
        />
        <RowDialog
          projectId={projectId}
          open={opened}
          row={opened && session.row(opened.rowId)}
          columns={columns}
          editable={editable}
          editor={editorRef}
          actionsFor={actionsFor}
          onField={(columnId) => opened && openRow(opened.rowId, columnId ?? undefined)}
          onEdit={(rowId, column, value, seen) => session.edit(rowId, column, value, seen)}
          onRefused={refused}
          onDelete={removeRow}
          onClose={() => setOpened(null)}
        />
        {pasting.dialogs}
        <CellFiles projectId={projectId} open={previewing} onStep={setPreviewing} />
      </section>
    </InProject>
  )
}

function newColumnName(columns: readonly Column[]): string {
  const taken = new Set(columns.map((c) => c.name))
  let n = columns.length + 1
  while (taken.has(t.newColumn.newName(n))) n++
  return t.newColumn.newName(n)
}

/**
 * The tables a relation can point at: the others of this database, this one, since pointing at itself is
 * the rarer wish, and then those of the project's other databases.
 */
function useTargets(
  projectId: ProjectId,
  nodeId: NodeId,
  table: TableInfo,
  siblings: readonly TableInfo[],
): readonly TableChoice[] {
  const [all, setAll] = useState<readonly (TableInfo & { readonly nodeId: string })[]>([])
  const revision = useWorkspace((s) => s.revision)
  useEffect(() => {
    void revision
    api.call('database.table_names', { projectId }).then(
      (r) => setAll(r.tables),
      // Those of this database are still there to choose from.
      () => {},
    )
  }, [projectId, revision])
  return useMemo(() => {
    const choice = (of: string) => (t: TableInfo) => ({ id: t.id, name: t.name, nodeId: of, database: titleOf(of) })
    const own = [...siblings.filter((t) => t.id !== table.id), table].map(choice(nodeId))
    return [...own, ...all.filter((t) => t.nodeId !== nodeId).map((t) => choice(t.nodeId)(t))]
  }, [all, nodeId, table, siblings])
}
const titleOf = (nodeId: string) => nodeById(nodeId)?.title ?? ''

function CellFiles({
  projectId,
  open,
  onStep,
}: {
  projectId: ProjectId
  open: { readonly files: readonly Ref[]; readonly at: string } | null
  onStep: (next: { files: readonly Ref[]; at: string } | null) => void
}) {
  const files = open?.files.filter((f) => f.file && !f.file.gone) ?? []
  const i = files.findIndex((f) => f.id === open?.at)
  const { id, name, file } = files[i] ?? {}
  return (
    <FilePreview
      projectId={projectId}
      file={
        id && name !== undefined && file
          ? {
              id: id as Previewed['id'],
              name,
              version: file.version,
              size: file.size,
              mime: file.mime,
              family: familyOf(file.mime),
            }
          : null
      }
      missing={false}
      onStep={
        files.length > 1
          ? (by) => {
              const next = files[(i + by + files.length) % files.length]
              if (open && next) onStep({ files: open.files, at: next.id })
            }
          : null
      }
      onClose={() => onStep(null)}
    />
  )
}

/** A file dragged over the database imports its rows into it, except over a cell that holds files. */
function useFileDropOnDatabase(editable: boolean, onDrop: (data: DataTransfer, at: At | null) => void) {
  const [over, setOver] = useState(false)
  const cell = useRef<HTMLElement | null>(null)
  /** Marked straight on the element: a drag moves over cells faster than the table should be drawn again. */
  const mark = (el: HTMLElement | null) => {
    if (cell.current === el) return
    if (cell.current) delete cell.current.dataset.drop
    if (el) el.dataset.drop = t.links.drop
    cell.current = el
  }
  if (!editable) return { over: false, props: {} }
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!carriesFiles(e.nativeEvent)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        const el = (e.target as HTMLElement).closest<HTMLElement>(
          '.db-body .db-cell[data-type="file"], .db-card[data-at]',
        )
        mark(el)
        setOver(!el)
      },
      onDragLeave: (e: DragEvent) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        mark(null)
        setOver(false)
      },
      onDrop: (e: DragEvent) => {
        if (!carriesFiles(e.nativeEvent)) return
        e.preventDefault()
        const [row, col] = cell.current?.dataset.at?.split('|') ?? []
        mark(null)
        setOver(false)
        onDrop(e.dataTransfer, row && col ? { row, col } : null)
      },
    },
  }
}

/** In place of the table: lines where its rows will be, or why there are none. */
function Blank({ says, onRetry }: { says?: string | undefined; onRetry?: (() => void) | undefined }) {
  return (
    <div className="db-blank-page">
      {says === undefined ? (
        <Loading of="list" count={8}>
          {text.main.loading}
        </Loading>
      ) : (
        <p>{says}</p>
      )}
      {onRetry ? (
        <Button small onClick={onRetry}>
          {t.retry}
        </Button>
      ) : null}
    </div>
  )
}

/** The tables of a database, and the one on screen: the one in the address, or the one last looked at here. */
function Database({
  shown: { projectId, nodeId, editable, at: past },
  asked,
}: {
  shown: Shown
  asked: string | undefined
}) {
  const tables = useTables(projectId, nodeId, past)
  const panelId = useId()
  const [renaming, setRenaming] = useState<string | null>(null)
  const list = tables.status === 'ready' ? tables.list : []
  const find = (id: string | null | undefined) => list.find((x) => x.id === id)
  const current = find(asked) ?? find(recallTable(nodeId)) ?? list[0]
  const currentId = current?.id
  const show = useCallback(
    (tableId?: string) =>
      navigate({ name: 'node', projectId, nodeId, tableId, ...(past ? { at: past } : {}) }, { replace: true }),
    [projectId, nodeId, past],
  )
  /** The table asked for that was looked for once more. One just made elsewhere is not in the list yet. */
  const [sought, setSought] = useState<string>()
  const seeking = tables.status === 'ready' && asked !== undefined && !find(asked) && sought !== asked
  useEffect(() => {
    if (seeking) void readTables(projectId, nodeId, past).then(() => setSought(asked))
  }, [seeking, asked, projectId, nodeId, past])
  // The address says which one it is, for a link to it and for reloading; with only one there is nothing to say.
  const addressed = list.length > 1 ? currentId : undefined
  useEffect(() => {
    if (!currentId) return
    if (!past) rememberTable(nodeId, currentId)
    if (!seeking && addressed !== asked) show(addressed)
  }, [nodeId, currentId, addressed, asked, seeking, show, past])

  /** The table that was on screen, to tell when someone else takes it away. */
  const seen = useRef<TableInfo | null>(null)
  useEffect(() => {
    const was = seen.current
    if (was && tables.status === 'ready' && !tables.list.some((x) => x.id === was.id)) {
      notify(t.tables.goneHere(was.name), { type: 'warning' })
    }
    seen.current = current ?? null
  }, [tables, current])

  const change = async (op: TableOp) => {
    const target = op.op === 'add' ? undefined : find(op.table)
    // What was typed in it goes with it, and comes back with it.
    if (target && op.op !== 'rename') await sessionFor(projectId, nodeId, target).save()
    const at = list.findIndex((x) => x.id === target?.id)
    const beside = list[at + 1] ?? list[at - 1]
    const leaving = op.op === 'delete' && target?.id === currentId
    if (leaving && beside) show(beside.id)
    const done = await changeTables(projectId, nodeId, op)
    if (!done) {
      if (leaving && target) show(target.id)
      return
    }
    if (op.op === 'add' || op.op === 'duplicate') {
      show(done.tableId)
      setRenaming(done.tableId)
    } else if (op.op === 'delete' && target) {
      const { changeId } = done
      notify(t.tables.deleted(target.name), {
        duration: 8000,
        ...(changeId ? { action: { label: t.row.undo, onAction: () => void restore(target, changeId) } } : {}),
      })
    }
  }
  const restore = async (table: TableInfo, changeId: string) => {
    const from = seen.current?.id
    const done = await workspace.undo(projectId, { changeId })
    if (!done.ok) return reportFailure(done.error)
    await readTables(projectId, nodeId)
    // Whoever went to another table meanwhile stays there.
    if (seen.current?.id === from) show(table.id)
    notify(t.tables.restored(table.name), { type: 'success' })
  }

  if (tables.status !== 'ready' || !current) {
    return (
      <Blank
        says={tables.status === 'missing' ? t.gone : tables.status === 'failed' ? t.loadFailed : undefined}
        onRetry={tables.status === 'failed' ? () => void readTables(projectId, nodeId, past) : undefined}
      />
    )
  }
  return (
    <div className="db-book">
      {editable || list.length > 1 ? (
        <TableTabs
          tables={list}
          current={current.id}
          editable={editable}
          panelId={panelId}
          renaming={renaming}
          onRename={setRenaming}
          onSelect={show}
          onChange={(op) => void change(op)}
        />
      ) : null}
      <OpenTable
        key={current.id}
        projectId={projectId}
        nodeId={nodeId}
        table={current}
        siblings={list}
        panelId={panelId}
        editable={editable}
        past={past}
      />
    </div>
  )
}

/** Reads the table of a database that will most likely be opened next: the one last looked at here. */
export async function ahead(projectId: ProjectId, nodeId: NodeId) {
  let tables = knownTables(nodeId)
  if (tables.status !== 'ready') {
    await openTables(projectId, nodeId)
    tables = knownTables(nodeId)
  }
  if (tables.status !== 'ready' || !nodeById(nodeId)) return
  const last = recallTable(nodeId)
  const table = tables.list.find((x) => x.id === last) ?? tables.list[0]
  if (!table) return
  const session = sessionFor(projectId, nodeId, table)
  if (!session.ready) void session.open()
}

/** A database. Loaded on its own, only when one is opened. */
export default function View() {
  const shown = useShown()
  const route = useRoute()
  const asked = route.name === 'node' ? route.tableId : undefined
  return shown && <Database key={`${shown.nodeId} ${shown.at}`} shown={shown} asked={asked} />
}

import {
  type Cells,
  type CellValue,
  type Column,
  cellText,
  digestOf,
  type Filter,
  filterFits,
  fitsSlot,
  idsOf,
  type Links,
  limits,
  linkColumns,
  type Ref,
  sameValue,
  searchText,
  slots,
  sortFor,
  summariesOf,
  type TableRow,
  typeSpecs,
  type View,
  withCells,
} from '../../../../../server/src/kinds/database/model'
import type { ApiFailure } from '../../../api/client'
import type { Input, Output } from '../../../api/contract'
import { language } from '../../../language'
import { failureOf, whyOf } from '../../../state/feedback'
import type { StrandedWork } from '../../../state/stranded'
import { text } from '../../../text'
import { toTsv } from './clipboard'
import { addPatch, applyPatch, namedIn, TableLook } from './look'
import { askedOf, type CellEdit, type CellNow, carry, changedSince, judge, type Theirs } from './rules'
import { type Deed, type Step, Steps } from './steps'

type Loaded = Extract<Output<'database.rows'>, { unchanged: false }>
type ServerRow = Loaded['rows'][number]
sortFor(() => language)

export type ColumnOp = Input<'database.change_schema'>['ops'][number]
type SentChange = Input<'database.change_view'>['change']
type ViewSettings = NonNullable<Input<'database.change_view'>['config']>
/** What a screen changes about a view. Its filters are whole ones, with values as they are stored. */
export type ViewPatch = Omit<ViewSettings, 'filters'> & {
  filters?: (Omit<Filter, 'value'> & { value?: string | number | true | string[] })[] | undefined
}
/** What is done to the list of views. Their settings go through `setView`, which waits and sends them together. */
export type ViewChange = Exclude<SentChange, { op: 'set' }>
export type Effects = Output<'database.change_schema'>['effects']

/** A cell someone else changed, or whose row or column is gone, while the person had their own value for it. */
export type CellClash = {
  readonly kind: 'cell'
  readonly rowId: string
  /** The column as it was when `mine` was typed; it may have another type now. */
  readonly column: Column
  /** The row by its first column, as it was. */
  readonly label: string
  readonly mine: CellValue | null
  readonly theirs: Theirs
  readonly who: string | null
}

/** A row someone else changed before the person's deletion of it arrived. It stays until they choose. */
export type RowClash = {
  readonly kind: 'row'
  readonly rowId: string
  readonly label: string
  readonly changed: readonly CellNow[]
  readonly who: string | null
  /** What the person had in view when they deleted it. */
  readonly removed: Removed
}
export type Clash = CellClash | RowClash

export const clashKey = (c: Clash) => (c.kind === 'row' ? c.rowId : `${c.rowId} ${c.column.id}`)

export type CellFill = { readonly rowId: string; readonly column: Column; readonly value: CellValue | null }

/** One end of something that lasts: where it goes, and where it was when the person took hold of it. */
export type DateEdit = { readonly column: Column; readonly value: string | null; readonly seen: string | null }

/** What changing the columns does to the values in them, as of `basis`. */
export type Preview = { readonly effects: Effects; readonly basis: number }
export type SchemaChange = { readonly effects: Effects; readonly changeId: string | null }

export type SaveStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'failed'; readonly message: string }

/** Something the person did that the server would not have: how much of it is only here, and why. */
export type Refusal = {
  readonly step: Step
  readonly message: string
  readonly rows: number
  readonly cells: number
  /** Whether some of it was saved before that. */
  readonly partly: boolean
}

type Target = 'projectId' | 'nodeId' | 'table'
/** Everything a session may send. */
export type Writes = {
  /** The id of the change it became, or null when it changed nothing. */
  writeRows(input: Omit<Input<'database.save_rows'>, Target>): Promise<string | null>
  setView(input: { basis: number; viewId: string; config: ViewPatch }): Promise<void>
  changeView(input: Omit<Input<'database.change_view'>, Target>): Promise<{ viewId: string; changeId: string | null }>
  changeSchema(input: Omit<Input<'database.change_schema'>, Target> & { dry_run?: boolean }): Promise<SchemaChange>
  /** Undoes a change in the history; the id is of the change that did it. Throws when that was refused or got no answer. */
  undo(changeId: string): Promise<string | null>
}
/** What a session needs from around it, so its timing can be tested without a network or a clock. */
export type Link = {
  /** The table, or `unchanged` when nothing in it is newer than `since`. `links`: the mark of the links read before. */
  rows(since?: number, links?: string): Promise<Output<'database.rows'>>
  /** null for a table that can only be looked at, as a restore point has it: it never becomes editable. */
  readonly write: Writes | null
  /** Who last wrote each row, among the latest changes. */
  writers(): Promise<ReadonlyMap<string, string>>
  /** False once the tree, read since, no longer has this node (deleted here or by someone else). */
  inTree(): boolean
  /** Tells the person why something they asked for did not happen. */
  report(error: unknown): void
  /** Runs `job` after `ms`; the function returned stops it. */
  later(ms: number, job: () => void): () => void
}

export type TableState = {
  readonly phase: 'loading' | 'ready' | 'missing' | 'failed'
  readonly save: SaveStatus
  readonly clashes: readonly Clash[]
  readonly refused: readonly Refusal[]
  readonly columns: readonly Column[]
  readonly views: readonly View[]
  readonly total: number
  readonly canUndo: boolean
  readonly canRedo: boolean
  /** Set while there are unsaved changes and no right, or nowhere, to save them. */
  readonly stranded: Pick<StrandedWork, 'why' | 'text'> | null
}

/** What the person did to one row that the server has not confirmed. `base` is the value they saw when they did it. */
type Pending = {
  /**
   * Set while the row is made here and not yet seen on the server: `new` has not gone out, `sent` may
   * have arrived, `made` did, so when it is not there after that, someone has deleted it.
   */
  create: null | 'new' | 'sent' | 'made'
  /** Where the row goes: after this one, first (null), or last (undefined, for a new row). */
  move: { after: string | null | undefined } | null
  /** What made or moved it. */
  by: Step | null
  cells: Map<string, WaitingCell>
}
type WaitingCell = CellEdit & { readonly by: Step }

/** How undoing, or doing again, went. */
export type Travelled =
  | { readonly kind: 'done'; readonly step: Step }
  | { readonly kind: 'nothing' }
  /** Something has not been saved yet, so what it would go back to is not settled. */
  | { readonly kind: 'waiting' }
  | { readonly kind: 'unsure'; readonly step: Step }
  /** It had been refused, so it was only here, and there is nothing to do again. */
  | { readonly kind: 'dropped'; readonly step: Step }
  /** Mostly because someone changed it since. `partly`: some of it was put back before that came up. */
  | {
      readonly kind: 'refused'
      readonly step: Step
      readonly who: readonly string[]
      readonly partly: boolean
      /** Set when it was not that, but what putting it back would break. */
      readonly rule: string | null
    }

const placed = (p: Pending) => p.create !== null || p.move !== null
/** Whether anything of it is still to be sent. */
const owed = (p: Pending) => (placed(p) && !p.by?.refused) || [...p.cells.values()].some((e) => !e.by.refused)

/** A row's part in one write. */
type Outgoing = {
  readonly id: string
  readonly p: Pending
  /** Whether the row itself goes: made, or put in its place. */
  readonly place: boolean
  readonly after: string | null | undefined
  readonly cells: ReadonlyMap<string, WaitingCell>
}
/** A row the person took away, as it was then with what they had done to it: what "undo" brings back. */
type Removed = {
  readonly row: ServerRow | null
  readonly own: Pending | undefined
  readonly columns: readonly Column[]
  readonly after: string | null
  /** What was open about its cells. */
  readonly clashes: readonly CellClash[]
  /** Someone else had changed the row: it was not deleted, and what is above has been put back. */
  calledOff: boolean
}

const RETRY_MS = [2000, 4000, 8000, 15000]
/** Resizing and typing into a filter send a change per step; the last one a moment later is enough. */
const VIEW_QUIET_MS = 500
/** The server takes this many in one write. */
const ROWS_AT_ONCE = 1000
/** This many steps go out one by one. Further behind, as after a while offline, the older ones go in one change. */
const APART = 20

/** Nothing was said about the request itself: it is sent again later, by the same person. */
export const unanswered = (f: ApiFailure) => f.code === 'network' || f.code === 'unauthenticated'

export const newRowId = () =>
  `row_${[...crypto.getRandomValues(new Uint8Array(13))].map((b) => b.toString(16).padStart(2, '0')).join('')}`

/**
 * The server refuses a change to the view that names a column nobody has any more, or one whose type it
 * does not fit, and all else in it. Someone else may have deleted or retyped one since it was chosen.
 */
function withColumns(patch: ViewPatch, known: ReadonlySet<string>, columns: readonly Column[]): ViewPatch {
  const byId = new Map(columns.map((c) => [c.id, c]))
  const fits = (id: string, test: (column: Column) => boolean) => {
    const column = byId.get(id)
    return column ? test(column) : known.has(id)
  }
  const only = <V>(record: { readonly [k: string]: V }) =>
    Object.fromEntries(Object.entries(record).filter(([id]) => known.has(id)))
  const laid = slots.filter((slot) => patch[slot] && !fits(patch[slot], (c) => fitsSlot(slot, c)))
  return {
    ...patch,
    ...Object.fromEntries(laid.map((slot) => [slot, undefined])),
    ...(patch.filters && { filters: patch.filters.filter((f) => fits(f.column, (c) => filterFits(f, c))) }),
    ...(patch.sorts && { sorts: patch.sorts.filter((s) => known.has(s.column)) }),
    ...(patch.hidden && { hidden: patch.hidden.filter((id) => known.has(id)) }),
    ...(patch.widths && { widths: only(patch.widths) }),
    ...(patch.summaries && {
      summaries: Object.fromEntries(
        Object.entries(only(patch.summaries)).filter(
          ([id, kind]) => kind === null || fits(id, (c) => summariesOf(c.type).includes(kind)),
        ),
      ),
    }),
  }
}

/**
 * One open table: the server's rows, columns and views as last read (`basis`), and over them what
 * the person changed. There is one for each table, however many places on screen show it: what each of
 * those shows is its `TableLook`. They show both together at once; saves send only the changes, one at a
 * time. A refused save reads what is there now: changes to other cells are kept and sent again, and
 * only a cell that someone else changed too is put to the person. A session outlives its page while
 * something in it is unsaved.
 */
export class TableSession {
  private basis = -1
  /** How far the project had come when this last asked. Not what a change is sent with: that stays `basis`. */
  private readAt = -1
  private server = new Map<string, ServerRow>()
  /** The columns as they are shown: the stored ones with what their links stand for, then other tables' relations. */
  private columns: readonly Column[] = []
  private stored: Loaded['columns'] = []
  private links: Links = { to: {}, refs: {}, inverse: [], inverseCells: {} }
  /** `links.inverseCells`. As a map: every row asks at every edit, and asking an object fifty thousand names it lacks shows. */
  private linkedCells: ReadonlyMap<string, Cells> = new Map()
  private mark: string | undefined
  /** By column: rows and files picked here that the server has not named yet. */
  private readonly picked = new Map<string, Map<string, Ref>>()
  private views: readonly View[] = []

  private readonly steps = new Steps()
  private pending = new Map<string, Pending>()
  private deletes = new Map<string, Removed>()
  /** Changes to views, by view. */
  private viewPatches = new Map<string, ViewPatch>()
  /** What a viewer filters and resizes is their look's own, and is never sent. */
  private editable = false

  /** What is showing this table. */
  private readonly looks = new Set<TableLook>()

  private queue: Promise<unknown> = Promise.resolve()
  private viewTimer: (() => void) | null = null
  private retryTimer: (() => void) | null = null
  private retries = 0
  private state: TableState = {
    phase: 'loading',
    save: { kind: 'idle' },
    clashes: [],
    refused: [],
    columns: [],
    views: [],
    total: 0,
    canUndo: false,
    canRedo: false,
    stranded: null,
  }
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly link: Link,
    readonly tableId = '',
  ) {}

  /**
   * Puts what is in editors that are still open with the other changes here. False when one of them
   * cannot be read as what its column holds, and so would be lost with the page.
   */
  takeOpen(): boolean {
    // Each of them is asked, also after one has said no.
    return [...this.looks].map((look) => look.takeOpen()).every(Boolean)
  }

  /** One more place that shows this table, starting with this view. `close` it when it goes. */
  look(viewId: string | null): TableLook {
    const look = new TableLook(
      this,
      {
        columns: () => this.columns,
        views: () => this.views,
        patch: (id) => this.viewPatches.get(id),
        row: (id) => this.withEdits(id),
        ordered: () => this.ordered(),
      },
      viewId,
    )
    this.looks.add(look)
    return look
  }
  /** For `TableLook.close`. */
  forget(look: TableLook) {
    this.looks.delete(look)
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  snapshot = () => this.state
  private set(patch: Partial<TableState>) {
    this.state = { ...this.state, ...patch }
    for (const look of this.looks) look.merge()
    for (const l of this.listeners) l()
    for (const look of this.looks) look.tell()
  }

  get ready() {
    return this.state.phase === 'ready'
  }
  /** Whether the person may change this table now; losing that keeps what they had not saved yet where they can copy it. */
  setEditable(may: boolean) {
    const editable = may && this.link.write !== null
    if (editable === this.editable) return
    if (!editable && this.ready) this.strand('readOnly')
    this.editable = editable
    if (editable) {
      const arranged = [...this.looks].filter((look) => look.dropOwn())
      for (const look of arranged) look.arrange()
      if (arranged.length) this.render()
    }
    if (editable && this.state.stranded) this.set({ stranded: null })
    if (editable) void this.save()
  }
  unsaved(): boolean {
    if (this.basis < 0) return false
    if (this.state.phase === 'missing' || !this.editable) return this.state.stranded !== null
    return (
      this.pending.size > 0 ||
      this.deletes.size > 0 ||
      this.state.clashes.length > 0 ||
      (this.editable && this.viewPatches.size > 0)
    )
  }

  /** Only asked for what an editable table does, and one without these is never editable. */
  private get writes(): Writes {
    if (!this.link.write) throw new Error('this table can only be looked at')
    return this.link.write
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task)
    this.queue = next.catch(() => undefined)
    return next
  }

  /** An edit that was still open when the table, or the right to change it, went away. */
  private keep() {
    if (this.state.phase === 'missing') this.strand('gone')
    else if (!this.editable && this.link.write) this.strand('readOnly')
  }

  private strand(why: StrandedWork['why']) {
    const t = text.database.strandedCell
    const lines = [...this.pending].flatMap(([id, p]) =>
      [...p.cells.values()].flatMap(({ value, column }) =>
        value === null ? [] : [t(this.labelOf(id), column.name, typeSpecs[column.type].text(value, column))],
      ),
    )
    for (const c of this.state.clashes) {
      if (c.kind === 'cell' && c.mine !== null)
        lines.push(t(c.label, c.column.name, typeSpecs[c.column.type].text(c.mine, c.column)))
    }
    this.set({ stranded: lines.length ? { why, text: lines.join('\n') } : null })
  }

  /** The person has what they need of what could not be saved: back to what the server has. */
  discard() {
    this.pending.clear()
    this.deletes.clear()
    this.overlaid.clear()
    this.viewPatches.clear()
    this.basis = -1
    this.set({ phase: 'loading', save: { kind: 'idle' }, clashes: [], stranded: null })
    void this.load()
  }

  private missing() {
    this.strand('gone')
    this.set({ phase: 'missing' })
  }

  // What is on screen

  /** The rows with the person's changes in them. Rows and cells that did not change keep their identity. */
  private overlaid = new Map<
    string,
    { row: ServerRow | null; edit: number; linked: Cells | undefined; out: TableRow }
  >()
  private edits = new Map<string, number>()
  private withEdits(id: string): TableRow | null {
    const row = this.server.get(id) ?? null
    const p = this.pending.get(id)
    if ((!row && !p?.create) || this.deletes.has(id)) return null
    const edit = p ? (this.edits.get(id) ?? 0) : -1
    const had = this.overlaid.get(id)
    const linked = this.linkedCells.get(id)
    if (had && had.row === row && had.edit === edit && had.linked === linked) return had.out
    let cells: Cells = linked ? { ...row?.cells, ...linked } : (row?.cells ?? {})
    if (p) cells = withCells(cells, Object.fromEntries([...p.cells].map(([c, e]) => [c, e.value])))
    const out = { id, pos: row?.pos ?? '', cells }
    this.overlaid.set(id, { row, edit, linked, out })
    return out
  }
  private touch(id: string) {
    this.edits.set(id, (this.edits.get(id) ?? 0) + 1)
  }

  /** Every row's id in the table's own order: the server's, with rows added or moved here put in place. */
  private ordered(): string[] {
    const moving = new Set([...this.pending].filter(([, p]) => p.move).map(([id]) => id))
    const ids = [...this.server.values()]
      .filter((r) => !moving.has(r.id))
      .sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : 1))
      .map((r) => r.id)
    for (const [id, p, after] of this.inOrder()) {
      if (!p.move) continue
      const at = after === undefined ? -1 : after === null ? 0 : ids.indexOf(after) + 1
      if (at === -1 || (after !== null && at === 0)) ids.push(id)
      else ids.splice(at, 0, id)
    }
    return ids
  }

  /** Every look filters and sorts from scratch; `render` alone only redraws the rows each already shows. */
  private arrange() {
    for (const look of this.looks) look.arrange()
    this.render()
  }

  render() {
    for (const look of this.looks) look.draw()
    const created = [...this.pending].filter(([id, p]) => p.create && !this.server.has(id)).length
    const total = this.server.size + created - [...this.deletes.keys()].filter((id) => this.server.has(id)).length
    const seen = { columns: this.columns, views: this.views }
    this.set({ total, ...seen, refused: this.refusals(), ...this.travels() })
  }

  private refusals(): readonly Refusal[] {
    const found = new Map<Step, { rows: Set<string>; cells: number }>()
    const count = (step: Step | null, id: string, cells: number) => {
      if (!step?.refused) return
      const of = found.get(step) ?? { rows: new Set(), cells: 0 }
      found.set(step, of)
      of.rows.add(id)
      of.cells += cells
    }
    for (const [id, p] of this.pending) {
      if (placed(p)) count(p.by, id, 0)
      for (const e of p.cells.values()) count(e.by, id, 1)
    }
    const now = [...found].map(([step, { rows, cells }]) => ({
      ...{ step, message: step.refused ?? '', rows: rows.size, cells, partly: step.changes.length > 0 },
    }))
    return JSON.stringify(now) === JSON.stringify(this.state.refused) ? this.state.refused : now
  }

  private travels() {
    return { canUndo: this.steps.done.length > 0, canRedo: this.steps.undone.length > 0 }
  }

  row(id: string): TableRow | null {
    return this.withEdits(id)
  }
  /** Every row with the person's changes in it, in the table's own order, whatever any view leaves out. */
  allRows(): TableRow[] {
    return this.ordered().flatMap((id) => this.withEdits(id) ?? [])
  }

  /** A row by its first column, as the server has it. */
  private labelOf(id: string, had: ReadonlyMap<string, ServerRow> = this.server): string {
    const [title] = this.columns
    const row = this.server.get(id) ?? had.get(id)
    const own = title && this.pending.get(id)?.cells.get(title.id)
    const value = own?.base ?? (title && row?.cells[title.id])
    return title && value !== undefined && value !== null ? typeSpecs[title.type].text(value, title) : ''
  }

  // Reading

  private opening: Promise<boolean> | null = null
  /** The table is about to be on the screen: reads what is new, or all of it if that is not under way already. */
  open(): Promise<boolean> {
    if (this.ready) return this.sync()
    this.opening ??= this.load().finally(() => {
      this.opening = null
    })
    return this.opening
  }

  /** False as for `sync`. */
  load(): Promise<boolean> {
    return this.run(async () => {
      this.set({ phase: 'loading' })
      try {
        const r = await this.link.rows()
        if (r.unchanged) return true
        const had = this.server
        this.take(r, new Map(r.rows.map((x) => [x.id, x])))
        // Opened again after it was out of reach: what was not saved then still stands, or is a clash now.
        this.rebase(had)
        this.arrange()
        this.set({ phase: 'ready', stranded: null })
        void this.save()
      } catch (error) {
        if (failureOf(error).code !== 'not_found') {
          this.set({ phase: 'failed' })
          return false
        }
        this.missing()
      }
      return true
    })
  }

  private take(r: Loaded, rows: Map<string, ServerRow>) {
    this.basis = r.basis
    this.readAt = r.basis
    this.server = rows
    if (JSON.stringify(r.views) !== JSON.stringify(this.views)) this.views = r.views
    for (const id of this.viewPatches.keys()) if (!r.views.some((v) => v.id === id)) this.viewPatches.delete(id)
    this.mark = r.links.mark
    if (r.links.now) {
      this.links = r.links.now
      this.linkedCells = new Map(Object.entries(r.links.now.inverseCells))
    }
    const waiting = new Set(
      [...this.pending.values()].flatMap((p) => [...p.cells.values()]).flatMap((e) => idsOf(e.value ?? [])),
    )
    let settled = false
    for (const refs of this.picked.values()) {
      for (const id of refs.keys()) if (!waiting.has(id)) settled = refs.delete(id)
    }
    const stored = JSON.stringify(r.columns) !== JSON.stringify(this.stored)
    if (stored) this.stored = r.columns
    if (stored || r.links.now || settled) this.nameLinks()
  }

  private nameLinks() {
    const refs = { ...this.links.refs }
    for (const [columnId, picked] of this.picked) {
      const known = refs[columnId] ?? []
      const ids = new Set(known.map((r) => r.id))
      if (picked.size) refs[columnId] = [...known, ...[...picked.values()].filter((r) => !ids.has(r.id))]
    }
    this.columns = linkColumns(this.stored, { ...this.links, refs })
  }

  /** What the rows or files a person is about to put in a cell are called, to show them before the server does. */
  pick = (columnId: string, refs: readonly Ref[]) => {
    const picked = this.picked.get(columnId) ?? new Map<string, Ref>()
    this.picked.set(columnId, picked)
    for (const r of refs) picked.set(r.id, r)
    this.nameLinks()
    this.render()
  }

  /** Whether the project moved on since this last asked. What was written may be in another page of it. */
  behind(clock: number): boolean {
    return this.ready && clock > this.readAt
  }

  /**
   * Reads what changed since `basis` and folds it in under the person's own changes. False when the reading
   * did not get an answer, and so is worth asking again.
   */
  sync(): Promise<boolean> {
    return this.run(async () => {
      try {
        await this.syncNow()
      } catch (error) {
        if (failureOf(error).code !== 'not_found') return false
        this.missing()
      }
      return true
    })
  }

  /** False when there is nothing to read: the table is out of reach, or no longer in the tree. */
  private async syncNow(): Promise<boolean> {
    if (this.state.phase !== 'ready' || !this.link.inTree()) return false
    const r = await this.link.rows(this.basis, this.mark)
    if (r.unchanged) {
      this.readAt = r.basis
      this.rebase(this.server)
      return true
    }
    let next = new Map(this.server)
    for (const row of r.rows) next.set(row.id, row)
    let read: Loaded = r
    if (next.size !== r.total || digestOf([...next.values()].map((x) => [x.id, x.rev])) !== r.digest) {
      const all = await this.link.rows()
      if (all.unchanged) return false
      read = all
      next = new Map(all.rows.map((x) => [x.id, x]))
      // An unchanged row stays the same object, so its line on screen is not drawn again.
      for (const [id, row] of next) {
        const had = this.server.get(id)
        if (had?.rev === row.rev && had.pos === row.pos) next.set(id, had)
      }
    }
    const before = [...this.looks].map((look) => [look, look.seen()] as const)
    const stored = this.stored
    const had = this.server
    this.take(read, next)
    const back = this.rebase(had)
    // The person's own save coming back is no reason to filter and sort again under their hands.
    for (const [look, seen] of before) {
      if (back || stored !== this.stored || !look.stays(seen, had, next)) look.arrive()
    }
    this.render()
    return true
  }

  /**
   * Checks each change waiting here, and each one put to the person already, against the rows just read.
   * True when a row the person had deleted is back.
   */
  private rebase(had: ReadonlyMap<string, ServerRow>): boolean {
    const fresh: Clash[] = []
    const byId = new Map(this.columns.map((c) => [c.id, c]))
    let back = false
    for (const [id, removed] of this.deletes) {
      const changed = this.changesTo(id, removed)
      if (changed?.length === 0) continue
      this.deletes.delete(id)
      if (!changed) continue
      removed.calledOff = true
      // What they typed before deleting it goes on as if they had not; the clash keeps its own record of it.
      const own = removed.own && { ...removed.own, cells: new Map(removed.own.cells) }
      if (own) this.pending.set(id, own)
      for (const look of this.looks) look.comeBack(id)
      fresh.push(...removed.clashes, { kind: 'row', rowId: id, label: this.labelOf(id), changed, who: null, removed })
      back = true
    }
    for (const [id, p] of this.pending) {
      const row = this.server.get(id)
      this.touch(id)
      const label = this.labelOf(id, had)
      if (row || p.create === 'made') {
        if (p.create) p.move = null
        p.create = null
      }
      const judged = [...p.cells].map(([columnId, edit]) => {
        const verdict = judge(edit, byId.get(columnId), row ?? (p.create ? 'new' : 'gone'))
        return { columnId, edit, verdict }
      })
      // Where one end of something that was moved clashes, the other does not go on without it.
      const stuck = new Set(
        judged.flatMap(({ edit: { by }, verdict }) =>
          by.deed === 'dates' && typeof verdict === 'object' && 'clash' in verdict ? [by] : [],
        ),
      )
      for (const { columnId, edit, verdict } of judged) {
        const { column, value: mine, by } = edit
        if (typeof verdict === 'object' && 'keep' in verdict && !stuck.has(by)) {
          p.cells.set(columnId, { ...verdict.keep, by })
          continue
        }
        p.cells.delete(columnId)
        if (verdict !== 'done')
          fresh.push({ kind: 'cell', rowId: id, column, label, mine, theirs: askedOf(verdict), who: null })
      }
      if (!row && !p.create) this.pending.delete(id)
      const after = p.move?.after
      if (typeof after === 'string' && !this.server.has(after) && !this.pending.get(after)?.create) {
        p.move = p.create ? { after: undefined } : null
      }
      if (!p.create && !p.move && p.cells.size === 0) this.pending.delete(id)
    }
    if (fresh.length) this.clash(fresh)
    this.retell()
    return back
  }

  /** What others did to a row since the person deleted it; null when it is not there any more. */
  private changesTo(id: string, { row, own, columns }: Removed): readonly CellNow[] | null {
    const now = this.server.get(id)
    return now
      ? changedSince({ cells: row?.cells ?? {}, own: own?.cells ?? new Map(), columns }, now.cells, this.columns)
      : null
  }

  /** What the person is choosing between has to be what is there: brings open clashes up to date. */
  private retell() {
    const next = this.state.clashes.flatMap((c): Clash[] => {
      if (c.kind === 'row') {
        const changed = this.changesTo(c.rowId, c.removed)
        if (!changed) return []
        return JSON.stringify(changed) === JSON.stringify(c.changed) ? [c] : [{ ...c, changed, who: null }]
      }
      const row = this.server.get(c.rowId)
      const column = this.columns.find((x) => x.id === c.column.id)
      const theirs: Theirs =
        !row && !this.pending.get(c.rowId)?.create
          ? { gone: 'row' }
          : !column
            ? { gone: 'column' }
            : { value: row?.cells[column.id] ?? null, column }
      if ('gone' in theirs) return c.mine === null ? [] : 'gone' in c.theirs ? [c] : [{ ...c, theirs, who: null }]
      const mine = carry(c.mine, c.column, theirs.column)
      if (!mine.lost && sameValue(mine.value, theirs.value)) return []
      const told = 'column' in c.theirs && sameValue(c.theirs.value, theirs.value)
      return told && c.theirs.column === theirs.column ? [c] : [{ ...c, theirs, who: told ? c.who : null }]
    })
    if (next.length === this.state.clashes.length && next.every((c, i) => c === this.state.clashes[i])) return
    this.set({ clashes: next })
    void this.nameWriters(new Set(next.filter((c) => !c.who).map((c) => c.rowId)))
  }

  /** Puts these to the person, each in place of an earlier one about the same cell or row. */
  private clash(fresh: readonly Clash[]) {
    const about = new Set(fresh.map(clashKey))
    this.set({ clashes: [...this.state.clashes.filter((c) => !about.has(clashKey(c))), ...fresh] })
    void this.nameWriters(new Set(fresh.map((c) => c.rowId)))
  }

  private async nameWriters(rows: ReadonlySet<string>) {
    try {
      const who = await this.link.writers()
      this.set({
        clashes: this.state.clashes.map((c) =>
          rows.has(c.rowId) && !c.who ? { ...c, who: who.get(c.rowId) ?? null } : c,
        ),
      })
    } catch {
      // Without a name the clash still says someone else changed it.
    }
  }

  // Changing rows

  private pendingFor(id: string): Pending {
    const p = this.pending.get(id) ?? { create: null, move: null, by: null, cells: new Map() }
    this.pending.set(id, p)
    this.touch(id)
    return p
  }

  /** Tells every look of rows changed `from` one of them. `step`: what that is part of, if it can also have made them. */
  private changedRows(from: TableLook, ids: Iterable<string>, step?: Step) {
    const changed = new Set(ids)
    const isMade = (p: Pending | undefined) => p?.create && p.by === step
    const made = new Set([...changed].filter((id) => isMade(this.pending.get(id))))
    for (const look of this.looks) {
      if (look === from) look.pin(changed)
      else look.follow(changed, made)
    }
  }

  /** One thing to undo, for a change that takes several calls. It counts from the first that does something. */
  step = (deed: Deed, at: Step['at'] = null): Step => this.steps.begin(deed, at)

  /**
   * One cell. `column` and `seen` are the column and what the cell held when the person started on it:
   * if someone else has changed the cell or taken it away since, that shows up as a clash, with what was
   * typed, instead of being overwritten or dropped.
   */
  edit(
    from: TableLook,
    rowId: string,
    column: Column,
    value: CellValue | null,
    seen: CellValue | null,
    step = this.step('edit', { row: rowId, col: column.id }),
  ) {
    if (sameValue(value, seen) || column.inverseOf) return
    if (!this.put(rowId, column, value, seen, step)) return
    this.changedRows(from, [rowId], step)
    this.render()
    this.keep()
    void this.save()
  }

  /** Both ends of something that lasts, moved as one: where either cannot be, both are put to the person. */
  editDates(from: TableLook, rowId: string, dates: readonly DateEdit[], step: Step) {
    const row = this.withEdits(rowId) ?? 'gone'
    const moved = dates.filter(({ value, seen }) => !sameValue(value, seen))
    const judged = moved.map(({ column, value, seen }) => {
      const now = this.columns.find((c) => c.id === column.id)
      return { column, value, verdict: judge({ column, value, base: seen, sent: [] }, now, row) }
    })
    if (moved.length < 2 || !judged.some(({ verdict: v }) => typeof v === 'object' && 'clash' in v)) {
      for (const { column, value, seen } of moved) this.edit(from, rowId, column, value, seen, step)
      return
    }
    const label = this.labelOf(rowId)
    this.clash(
      judged.flatMap(({ column, value: mine, verdict }) =>
        verdict === 'done'
          ? []
          : [{ kind: 'cell' as const, rowId, column, label, mine, theirs: askedOf(verdict), who: null }],
      ),
    )
    this.keep()
  }

  /** Many cells at once, over whatever is in them now. */
  fill(from: TableLook, cells: readonly CellFill[], step: Step) {
    const changed = new Set<string>()
    for (const { rowId, column, value } of cells) {
      const now = this.withEdits(rowId)?.cells[column.id] ?? null
      if (!sameValue(value, now) && this.put(rowId, column, value, now, step)) changed.add(rowId)
    }
    this.changedRows(from, changed, step)
    this.render()
    this.keep()
    void this.save()
  }

  /** False when it was put to the person instead. */
  private put(rowId: string, column: Column, value: CellValue | null, seen: CellValue | null, step: Step): boolean {
    const row = this.withEdits(rowId)
    const to = this.columns.find((c) => c.id === column.id)
    // An option added while its list was open is only in the column as it is now.
    const from = to?.type === column.type && !carry(value, to, to).lost ? to : column
    const clash = (theirs: Theirs) => {
      // Emptying a cell that is no longer there leaves nothing to tell.
      if ('gone' in theirs && value === null) return false
      this.clash([{ kind: 'cell', rowId, column: from, label: this.labelOf(rowId), mine: value, theirs, who: null }])
      this.keep()
      return false
    }
    if (!row) return clash({ gone: 'row' })
    if (!to) return clash({ gone: 'column' })
    const now = row.cells[to.id] ?? null
    const mine = carry(value, from, to)
    if (mine.lost || (!sameValue(now, carry(seen, column, to).value) && !sameValue(now, mine.value))) {
      return clash({ value: now, column: to })
    }
    const p = this.pendingFor(rowId)
    const had = p.cells.get(to.id)
    const { base, sent } = had ?? { base: now, sent: [] }
    p.cells.set(to.id, { column: to, value: mine.value, base, sent, by: this.steps.use(step) })
    // One end moved again before either was saved: the other still goes with it.
    if (step.deed === 'dates' && had?.by.deed === 'dates')
      for (const [id, e] of p.cells) if (e.by === had.by) p.cells.set(id, { ...e, by: step })
    // Back to what it was: nothing to send, unless a value in between may have reached the server, or did
    // and has not been read back.
    const known = this.server.get(rowId)?.cells[to.id] ?? null
    if (sameValue(mine.value, base) && sameValue(base, known) && !p.create && sent.length === 0) p.cells.delete(to.id)
    if (!p.create && !p.move && p.cells.size === 0) this.pending.delete(rowId)
    // Working on a row they were asked about is choosing to keep it.
    this.settleRow(rowId)
    return true
  }

  /** A new row after `after` (null: first; undefined: last), shown at once. Returns its id. */
  create(from: TableLook, after: string | null | undefined, step = this.step('add')): string {
    const id = newRowId()
    this.make(from, [id], after, step)
    return id
  }

  /** New rows after all others. */
  append(from: TableLook, count: number, step: Step): string[] {
    const ids = Array.from({ length: count }, newRowId)
    this.make(from, ids, undefined, step)
    return ids
  }

  private make(from: TableLook, ids: readonly string[], after: string | null | undefined, step: Step) {
    for (const id of ids) {
      this.place(id, { create: 'new', move: { after }, by: this.steps.use(step), cells: new Map() }, after)
    }
    from.insert(ids, after)
    this.changedRows(from, ids, step)
    this.render()
    void this.save()
  }

  move(from: TableLook, rowId: string, after: string | null) {
    const p = this.pendingFor(rowId)
    this.closeGap(rowId)
    this.pending.delete(rowId)
    this.place(rowId, { ...p, move: { after }, by: this.steps.use(this.step('move')) }, after)
    this.changedRows(from, [rowId])
    this.arrange()
    void this.save()
  }

  /** A change that places a row. Whatever was to follow the same neighbour now follows this row, which is nearer. */
  private place(id: string, p: Pending, after: string | null | undefined) {
    if (after !== undefined) {
      for (const x of this.pending.values()) if (x !== p && x.move?.after === after) x.move = { after: id }
    }
    this.pending.set(id, p)
    this.touch(id)
  }

  /**
   * The waiting changes in an order they can be carried out in, one after the other: each row that goes
   * beside another waits until that one is in its own place. One whose neighbour will not be there goes last.
   */
  private inOrder(): [string, Pending, after: string | null | undefined][] {
    const out: [string, Pending, string | null | undefined][] = []
    const seen = new Set<string>()
    const placed = new Set(this.server.keys())
    const visit = (id: string, p: Pending) => {
      if (seen.has(id)) return
      seen.add(id)
      const after = p.move?.after
      const beside = typeof after === 'string' ? this.pending.get(after) : undefined
      if (typeof after === 'string' && beside) visit(after, beside)
      out.push([id, p, typeof after === 'string' && !placed.has(after) ? undefined : after])
      placed.add(id)
    }
    for (const [id, p] of this.pending) visit(id, p)
    return out
  }

  /** A row leaves its place: what was to follow it follows what is before it now. */
  private closeGap(id: string) {
    const followers = [...this.pending.values()].filter((x) => x.move?.after === id)
    if (followers.length === 0) return
    const move = this.pending.get(id)?.move
    const all = this.ordered()
    const after = move ? move.after : (all[all.indexOf(id) - 1] ?? null)
    for (const x of followers) x.move = { after }
  }

  /**
   * Takes a row away at once. The returned function brings it back with everything the person had typed
   * in it, whether or not that and the deletion had reached the server.
   */
  remove(from: TableLook, rowId: string): () => Promise<void> {
    const own = this.pending.get(rowId)
    const before = this.ordered().filter((id) => id === rowId || this.withEdits(id))
    const removed: Removed = {
      row: this.server.get(rowId) ?? null,
      own,
      columns: this.columns,
      after: before[before.indexOf(rowId) - 1] ?? null,
      clashes: this.state.clashes.filter((c): c is CellClash => c.kind === 'cell' && c.rowId === rowId),
      calledOff: false,
    }
    this.closeGap(rowId)
    this.pending.delete(rowId)
    for (const look of this.looks) look.leave(rowId, look === from)
    // One that never went out is simply forgotten. One that may have arrived is deleted once a read shows it there.
    if (own?.create !== 'new') this.deletes.set(rowId, removed)
    this.set({ clashes: this.state.clashes.filter((c) => c.rowId !== rowId) })
    let asked = false
    const bring = async () => {
      if (asked) return
      asked = true
      this.steps.forget(step)
      await this.bringBack(rowId, removed)
    }
    const step = this.steps.use(this.steps.begin('delete', null, { bring, again: rowId }))
    this.render()
    void this.save()
    return async () => {
      // In its turn, after the save above: by then the deletion has an answer, or is known to have none.
      await this.run(bring)
      void this.save()
    }
  }

  private async bringBack(rowId: string, { row, own, columns, after, clashes, calledOff }: Removed): Promise<void> {
    if (calledOff) return this.settleRow(rowId)
    const changeId = this.deletedBy.get(rowId)
    this.deletedBy.delete(rowId)
    // Refused, because someone else brought it back for one, or without an answer: the row below comes to the same.
    const undone =
      changeId !== undefined &&
      (await this.writes.undo(changeId).then(
        () => true,
        () => false,
      ))
    // A row that was gone and is back in another way may have come back without what it held.
    const waiting = this.deletes.delete(rowId)
    const intact = undone || waiting
    const cells = new Map<string, WaitingCell>()
    // Not a step of its own: it is the undoing of one.
    const by = this.step('delete')
    for (const column of columns) {
      const value = row?.cells[column.id]
      if (value !== undefined) cells.set(column.id, { column, value, base: value, sent: [], by })
    }
    for (const [id, edit] of own?.cells ?? []) cells.set(id, edit)
    if (!intact) for (const [id, e] of cells) if (sameValue(e.value, e.base)) cells.set(id, { ...e, base: null })
    // Someone else can have brought it back while this waited its turn, and the person gone on in it.
    const since = this.pending.get(rowId)
    for (const [id, edit] of since?.cells ?? []) cells.set(id, edit)
    // As a row to be made: where it turns out to be on the server, only what is not there is left to save.
    this.place(rowId, { create: since?.create ?? 'new', move: since?.move ?? { after }, by, cells }, after)
    for (const look of this.looks) look.comeBack(rowId)
    this.set({ clashes: [...this.state.clashes, ...clashes] })
    // Others may have been at work in the row since, which comes first. Not while the deletion had no answer:
    // then the row is known as it was, and may be gone.
    if (!waiting) this.rebase(this.server)
    if (changeId) await this.syncNow().catch(() => undefined)
    this.arrange()
  }
  private deletedBy = new Map<string, string>()

  // Saving

  save(): Promise<void> {
    // Said right away: a read may be in front of it in the queue, and "saved" would be wrong meanwhile.
    if (this.editable && this.ready && this.waiting()) this.set({ save: { kind: 'saving' } })
    return this.run(() => this.saveNow())
  }

  /** Whether there is something to send now; the view waits for its quiet moment. */
  private waiting(): boolean {
    return this.owing() || (this.viewPatches.size > 0 && this.viewTimer === null)
  }
  private owing(): boolean {
    return this.deletes.size > 0 || [...this.pending.values()].some(owed)
  }

  private async saveNow(): Promise<void> {
    if (this.state.phase !== 'ready' || !this.editable) return
    for (let tries = 0; this.waiting(); tries++) {
      this.set({ save: { kind: 'saving' } })
      const basis = this.basis
      try {
        await this.sendRows()
        await this.sendViews()
        this.retries = 0
        if (!(await this.syncNow())) return this.set({ save: { kind: 'idle' } })
        this.render()
        // Each of the person's steps is a round of its own, and only one that fails counts as a try.
        tries = -1
      } catch (error) {
        let f = failureOf(error)
        if (f.code === 'conflict' || f.code === 'invalid') {
          await this.syncNow().catch((again) => {
            f = failureOf(again)
          })
        }
        if (unanswered(f)) {
          this.set({ save: { kind: 'offline' } })
          this.retryLater()
          return
        }
        if (f.code === 'conflict' || f.code === 'invalid') {
          // Reading moved us forward, so what was refused may fit now; the same refusal twice is final.
          if (this.basis !== basis && tries < 5) continue
        }
        if (f.code === 'not_found') return this.missing()
        if (f.code === 'forbidden' || f.code === 'read_only') this.strand('readOnly')
        const message = whyOf(f)
        if ((f.code === 'invalid' || f.code === 'not_allowed') && this.going.length) {
          this.refuse(message)
          tries = -1
          continue
        }
        this.set({ save: { kind: 'failed', message } })
        return
      }
    }
    const [refused] = this.state.refused
    if (refused) this.set({ save: { kind: 'failed', message: refused.message } })
    else if (this.state.save.kind !== 'idle') this.set({ save: { kind: 'saved' } })
  }

  /** What the write under way is of, the earliest first; empty when it is not about rows. */
  private going: readonly Step[] = []
  /** Set to find which of several things sent together is the one refused. */
  private alone = false

  /** The server read what was sent and will not have it, and would say so again. */
  private refuse(message: string) {
    const [first, ...others] = this.going
    if (others.length && !this.alone) this.alone = true
    else if (first) {
      first.refused = message
      this.alone = false
    }
    this.render()
  }

  /** What was refused goes out once more, or only this. */
  again = (step?: Step) => {
    for (const r of this.state.refused) if (!step || r.step === step) r.step.refused = null
    this.render()
    this.retry()
  }

  /** What was refused of this is let go: the cells are as the server has them. What had been saved of it stays. */
  abandon(step: Step) {
    this.drop(step)
    if (step.changes.length === 0) this.steps.forget(step)
    this.arrange()
    void this.save()
  }

  /** The refused cells, as they can be pasted into this table or any other, in the order of `order`. */
  refusedText(step: Step, order: readonly string[]): string {
    const mine = [...this.pending].flatMap(([id, p]) => {
      const cells = new Map([...p.cells].filter(([, e]) => e.by === step))
      return cells.size ? [[id, cells] as const] : []
    })
    const at = new Map(order.map((id, i) => [id, i]))
    mine.sort(([a], [b]) => (at.get(a) ?? 0) - (at.get(b) ?? 0))
    const columns = this.columns.filter((c) => mine.some(([, cells]) => cells.has(c.id)))
    return toTsv(mine.map(([, cells]) => columns.map((c) => cellText(cells.get(c.id)?.value ?? undefined, c))))
  }

  private drop(step: Step) {
    for (const [id, p] of [...this.pending]) {
      for (const [columnId, e] of [...p.cells]) if (e.by === step) p.cells.delete(columnId)
      if (placed(p) && p.by === step) {
        // Someone went on to fill in a row it made: that keeps the row.
        const [since] = [...p.cells.values()].map((e) => e.by)
        if (!p.create) p.move = null
        else if (since) p.by = since
        else {
          this.closeGap(id)
          this.pending.delete(id)
          for (const look of this.looks) look.drop(id)
          continue
        }
      }
      this.touch(id)
      if (!placed(p) && p.cells.size === 0) this.pending.delete(id)
    }
    step.refused = null
  }

  /**
   * What goes out next. Each thing the person did becomes a change of its own, the earliest first, so
   * that each can be undone without the others. A row that goes beside another takes that one along.
   */
  private due(): Outgoing[] {
    const steps = new Set<Step>()
    for (const p of this.pending.values()) {
      if (p.by && !p.by.refused && placed(p)) steps.add(p.by)
      for (const e of p.cells.values()) if (!e.by.refused) steps.add(e.by)
    }
    const last = [...steps].sort((a, b) => b.n - a.n)[Math.min(steps.size, this.alone ? steps.size : APART) - 1]
    const due = (s: Step | null) => s !== null && !s.refused && last !== undefined && s.n <= last.n
    /** Beside a row that is not going to be there, it goes where that one would have gone. */
    const besideOne = (after: string | null | undefined): string | null | undefined => {
      const p = typeof after === 'string' ? this.pending.get(after) : undefined
      return p?.create && !owed(p) && p.create !== 'made' ? besideOne(p.move?.after) : after
    }
    const out = this.inOrder().map(([id, p, after]) => [id, p, besideOne(after)] as const)
    const placing = new Set<string>()
    for (const [id, p, after] of out.toReversed()) {
      if (placed(p) && (due(p.by) || (p.create && [...p.cells.values()].some((e) => due(e.by))))) placing.add(id)
      const beside = placing.has(id) && typeof after === 'string' && this.pending.get(after)
      if (beside && placed(beside)) placing.add(String(after))
    }
    return out.flatMap(([id, p, after]) => {
      const cells = new Map([...p.cells].filter(([, e]) => due(e.by)))
      const place = placing.has(id)
      return place || cells.size ? [{ id, p, place, after: place ? after : undefined, cells }] : []
    })
  }

  /** As much of it as one write may hold. The server counts the words in a row before and after. One row always fits. */
  private portion(due: readonly Outgoing[]): readonly Outgoing[] {
    let chars = 0
    const end = due.findIndex(({ id, cells }, i) => {
      const before = this.server.get(id)?.cells ?? {}
      const after = withCells(before, Object.fromEntries([...cells].map(([c, e]) => [c, e.value])))
      chars += searchText(before).length + searchText(after).length
      return i === ROWS_AT_ONCE || (i > 0 && chars > limits.write)
    })
    return end === -1 ? due : due.slice(0, end)
  }

  private async sendRows(): Promise<void> {
    this.going = []
    const out = this.portion(this.due())
    if (out.length) {
      const by = new Set<Step>()
      const sent = out.map(({ id, p, place, after, cells }) => {
        for (const e of cells.values()) {
          e.sent = [...e.sent, e.value]
          by.add(e.by)
        }
        if (place && p.by) by.add(p.by)
        const create = place ? p.create : null
        if (create === 'new') p.create = 'sent'
        return { id, p, place, after, create, cells: new Map([...cells].map(([c, e]) => [c, e.value])) }
      })
      this.going = [...by].sort((a, b) => a.n - b.n)
      const write = this.writes.writeRows({
        basis: this.basis,
        rows: sent.map(({ id, after, create, cells }) => ({
          rowId: id,
          ...(create ? { create: true } : {}),
          ...(after !== undefined ? { after } : {}),
          cells: Object.fromEntries(
            [...cells].map(([c, v]) => [c, typeof v === 'object' && v ? [...v] : (v as string | number | true | null)]),
          ),
        })),
      })
      const changeId = await write.catch((error) => {
        // A refusal is an answer: nothing of this write is there.
        if (failureOf(error).code !== 'network') {
          for (const { p, create, cells } of sent) {
            if (create) p.create = create
            for (const c of cells.keys()) {
              const e = p.cells.get(c)
              if (e) e.sent = e.sent.slice(0, -1)
            }
          }
        } else for (const step of by) step.unsure = true
        throw error
      })
      if (changeId) {
        for (const step of by) {
          step.changes.push(changeId)
          step.unsure = false
        }
      }
      this.going = []
      // From here on the person's next change to one of these cells is on top of what was just saved.
      for (const { p, place, cells } of sent) {
        if (place && p.create) p.create = 'made'
        else if (place) p.move = null
        for (const [columnId, value] of cells) {
          const now = p.cells.get(columnId)
          if (now) {
            now.base = value
            now.sent = []
          }
        }
      }
    }
    // One change for each row, so that undoing one deletion leaves the others be.
    for (const id of [...this.deletes.keys()].filter((id) => this.server.has(id))) {
      const changeId = await this.writes.writeRows({ basis: this.basis, deletes: [id] })
      if (changeId) this.deletedBy.set(id, changeId)
      this.deletes.delete(id)
      this.server.delete(id)
    }
  }
  private async sendViews(): Promise<void> {
    if (this.viewTimer) return
    for (const [viewId, patch] of [...this.viewPatches]) {
      const view = this.views.find((v) => v.id === viewId)
      if (view) {
        const known = new Set([...this.columns.map((c) => c.id), ...namedIn(view.config)])
        await this.writes.setView({ basis: this.basis, viewId, config: withColumns(patch, known, this.columns) })
        const config = applyPatch(view.config, patch)
        this.views = this.views.map((v) => (v.id === viewId ? { ...v, config } : v))
      }
      if (this.viewPatches.get(viewId) === patch) this.viewPatches.delete(viewId)
    }
  }

  private retryLater() {
    if (this.retryTimer) return
    const wait = RETRY_MS[Math.min(this.retries, RETRY_MS.length - 1)] ?? 15000
    this.retries++
    this.retryTimer = this.link.later(wait, () => {
      this.retryTimer = null
      void this.save()
    })
  }

  /** The browser is back online, or the person asked to try again. */
  retry = () => {
    this.retryTimer?.()
    this.retryTimer = null
    this.retries = 0
    if (this.unsaved()) void this.save()
  }

  /** Takes back the newest thing the person did here, or this one, by undoing its changes in the history. */
  undo(at: TableLook, step?: Step) {
    const { done, undone } = this.steps
    if (step && !done.includes(step)) return Promise.resolve<Travelled>({ kind: 'nothing' })
    if (step) done.push(...done.splice(done.indexOf(step), 1))
    return this.travel(at, done, undone)
  }
  /** Does the last undone thing again. */
  redo(at: TableLook) {
    return this.travel(at, this.steps.undone, this.steps.done)
  }

  private travel(at: TableLook, from: Step[], to: Step[]): Promise<Travelled> {
    return this.run(async () => {
      await this.saveNow()
      if (!this.ready || !this.editable) return { kind: 'nothing' }
      if (this.owing()) return { kind: 'waiting' }
      let went: Travelled = { kind: 'nothing' }
      while (went.kind === 'nothing') {
        const step = from.pop()
        if (!step) break
        if (step.bring) {
          await step.bring()
          to.push(this.steps.begin('delete', null, { again: step.again ?? '' }))
          went = { kind: 'done', step }
        } else if (step.again !== undefined) {
          const rest = from.slice()
          if (!this.withEdits(step.again)) continue
          this.remove(at, step.again)
          from.push(...rest)
          went = { kind: 'done', step }
        } else if (step.refused) {
          // What was saved of it before that is in the history, and is undone there.
          this.drop(step)
          went = step.changes.length ? await this.reverse(step, from, to) : { kind: 'dropped', step }
        } else if (step.changes.length) went = await this.reverse(step, from, to)
        // What came to nothing, or went into a later step, is passed over.
        else if (step.unsure) went = { kind: 'unsure', step }
      }
      await this.syncNow().catch(() => undefined)
      this.arrange()
      void this.save()
      return went
    })
  }

  private async reverse(step: Step, from: Step[], to: Step[]): Promise<Travelled> {
    const back = this.steps.begin(step.deed, step.at)
    const keep = () => {
      if (back.changes.length) to.push(back)
    }
    for (const changeId of step.changes.toReversed()) {
      try {
        const undoing = await this.writes.undo(changeId)
        this.steps.settle(changeId)
        step.changes = step.changes.filter((id) => id !== changeId)
        if (undoing) back.changes.push(undoing)
      } catch (error) {
        const f = failureOf(error)
        keep()
        if (unanswered(f)) {
          from.push(step)
          return { kind: 'waiting' }
        }
        const rows = new Set(f.code === 'undo_conflict' ? f.conflicts.map((c) => c.key[1]) : [])
        const who = await this.link.writers().catch(() => new Map<string, string>())
        const names = new Set([...who].filter(([row]) => rows.has(row)).map(([, name]) => name))
        const rule = (f.code === 'undo_conflict' && f.conflicts.find((c) => c.rule)?.rule) || null
        return { kind: 'refused', step, who: [...names], partly: back.changes.length > 0, rule }
      }
    }
    keep()
    return { kind: 'done', step }
  }

  /** Sends what is still waiting for a quiet moment, for leaving the page. */
  flush() {
    this.viewTimer?.()
    this.viewTimer = null
    if (this.unsaved()) void this.save()
  }

  /** Nothing more to choose here. For a deleted row this keeps it; `remove` deletes it after all. */
  settle(clash: Clash) {
    this.set({ clashes: this.state.clashes.filter((c) => clashKey(c) !== clashKey(clash)) })
  }

  private settleRow(rowId: string) {
    const about = this.state.clashes.find((c) => c.kind === 'row' && c.rowId === rowId)
    if (about) this.settle(about)
  }

  /** The person picked a version. Theirs is on screen already; mine goes on top of it. */
  resolve(from: TableLook, clash: CellClash, keep: 'mine' | 'theirs') {
    this.settle(clash)
    const { rowId, column, theirs } = clash
    if (keep === 'theirs' || 'gone' in theirs) return
    // What they typed there since then gives way as well: they chose with both in view.
    const own = this.pending.get(rowId)?.cells.get(column.id)
    const mine = carry(clash.mine, column, theirs.column).value
    this.edit(from, rowId, theirs.column, mine, own ? own.value : theirs.value)
  }

  // The view and the columns

  /** For `TableLook.changeView`: a view added from there is the one it shows. */
  changeView(from: TableLook, change: ViewChange, step: Step): Promise<{ changeId: string | null } | null> {
    return this.run(async () => {
      await this.saveNow()
      const done = await this.insist((basis) => this.writes.changeView({ basis, change }))
      if (!done) return null
      const { viewId, changeId } = done
      this.became(step, changeId)
      if (change.op === 'add') from.chosen = viewId
      if (change.op === 'delete') this.viewPatches.delete(viewId)
      await this.syncNow().catch(() => undefined)
      this.arrange()
      return { changeId }
    })
  }

  /** For `TableLook.setView`. What someone who may edit sets is everyone's, and so is every look's at that view. */
  setView(from: TableLook, viewId: string, patch: ViewPatch) {
    if (this.editable) this.viewPatches.set(viewId, addPatch(this.viewPatches.get(viewId), patch))
    else from.keepOwn(viewId, patch)
    if (patch.filters || patch.sorts || patch.match) {
      for (const look of this.editable ? this.looks : [from]) if (look.viewId === viewId) look.refilter()
    }
    this.render()
    if (!this.editable) return
    this.viewTimer?.()
    this.viewTimer = this.link.later(VIEW_QUIET_MS, () => {
      this.viewTimer = null
      void this.save()
    })
  }

  /** What changing the columns this way would do, without doing it. null: it could not be asked. */
  preview(ops: ColumnOp[]): Promise<Preview | null> {
    return this.run(async () => {
      await this.saveNow()
      return this.insist(async (basis) => {
        const { effects } = await this.writes.changeSchema({ basis, ops, discard: true, dry_run: true })
        return { effects, basis }
      })
    })
  }

  /**
   * Changes the columns. These need the server: what they do to ten thousand cells is not guessed here.
   * `step`: what it is part of; null when it is nothing to undo by itself, as an option made while choosing it.
   */
  change(ops: ColumnOp[], step: Step | null = this.step('column')): Promise<SchemaChange | null> {
    return this.run(async () => {
      await this.saveNow()
      return this.insist(async (basis) => this.changed(await this.writes.changeSchema({ basis, ops }), step))
    })
  }

  /**
   * Changes them as `agreed`: with what that preview said is lost, and nothing more. `stale` when the
   * values it was about have changed since; then nothing was done, and there is a new preview to agree to.
   */
  changeAgreed(ops: ColumnOp[], agreed: Preview, step = this.step('column')): Promise<SchemaChange | 'stale' | null> {
    return this.run(async () => {
      await this.saveNow()
      try {
        const discard = agreed.effects.some((e) => e.lost > 0)
        return await this.changed(await this.writes.changeSchema({ basis: agreed.basis, ops, discard }), step)
      } catch (error) {
        if (failureOf(error).code === 'conflict') return 'stale'
        this.link.report(error)
        return null
      }
    })
  }

  private became(step: Step | null, changeId: string | null) {
    if (step && changeId) this.steps.use(step).changes.push(changeId)
  }

  private async changed(done: SchemaChange, step: Step | null): Promise<SchemaChange> {
    this.became(step, done.changeId)
    // It is done, whether or not it can be read just now; the next read shows it.
    await this.syncNow().catch(() => undefined)
    for (const look of this.looks) look.refilter()
    this.render()
    return done
  }

  /** Asks again from what is there now while something changed under it: nothing is lost by that. */
  private async insist<T>(ask: (basis: number) => Promise<T>): Promise<T | null> {
    for (let tries = 0; ; tries++) {
      try {
        return await ask(this.basis)
      } catch (error) {
        if (failureOf(error).code !== 'conflict' || tries === 3) {
          this.link.report(error)
          return null
        }
        await this.syncNow().catch(() => undefined)
      }
    }
  }
}

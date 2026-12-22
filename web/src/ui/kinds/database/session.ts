import {
  type Cells,
  type CellValue,
  type Column,
  convertCell,
  digestOf,
  emptyConfig,
  filterRows,
  fitConfig,
  sameValue,
  sortRows,
  type TableRow,
  typeSpecs,
  type ViewConfig,
  withCells,
} from '../../../../../server/src/kinds/database/model'
import { api } from '../../../api/client'
import type { Input, Output } from '../../../api/contract'
import type { NodeId, ProjectId } from '../../../domain'
import { actorName, failureOf, reportFailure } from '../../../state/feedback'
import { getWorkspace, workspace } from '../../../state/workspace'

type Loaded = Extract<Output<'database.rows'>, { unchanged: false }>
type ServerRow = Loaded['rows'][number]
export type ColumnOp = Input<'database.change_schema'>['ops'][number]
export type ViewPatch = Input<'database.set_view'>['config']
export type Effects = Output<'database.change_schema'>['effects']

/** A cell someone else changed, or whose row or column is gone, while the person had their own value for it. */
export type CellClash = {
  readonly rowId: string
  readonly column: Column
  /** The row by its first column, as it was. */
  readonly label: string
  readonly mine: CellValue | null
  /** What is there now; `gone` when the row or the column no longer is. */
  readonly theirs: { readonly gone: 'row' | 'column' } | { readonly value: CellValue | null }
  readonly who: string | null
}

export type SaveStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'failed'; readonly message: string }

export type TableState = {
  readonly phase: 'loading' | 'ready' | 'missing' | 'failed'
  readonly save: SaveStatus
  readonly clashes: readonly CellClash[]
  readonly columns: readonly Column[]
  readonly config: ViewConfig
  /** The rows to show, in order, with what the person typed already in them. */
  readonly rows: readonly TableRow[]
  readonly total: number
}

/** What the person did to one row that the server has not confirmed. `base` is the value they saw when they did it. */
type Pending = {
  /** The row is new: made here and not on the server yet. */
  create: boolean
  /** Where the row goes: after this one, first (null), or last (undefined, for a new row). */
  move: { after: string | null | undefined } | null
  cells: Map<string, CellEdit>
}
type CellEdit = {
  value: CellValue | null
  base: CellValue | null
  /**
   * Values for this cell that went out and may be on the server: the write is under way, or its
   * answer never came. Finding one of these there later is the person's own work, not someone else's.
   */
  sent: readonly (CellValue | null)[]
}

const RETRY_MS = [2000, 4000, 8000, 15000]
/** Resizing and typing into a filter send a change per step; the last one a moment later is enough. */
const VIEW_QUIET_MS = 500

export const newRowId = () =>
  `row_${[...crypto.getRandomValues(new Uint8Array(13))].map((b) => b.toString(16).padStart(2, '0')).join('')}`

const applyPatch = (config: ViewConfig, { widths, summaries, ...rest }: ViewPatch): ViewConfig => {
  const merged = <V>(now: { readonly [k: string]: V }, patch: { readonly [k: string]: V | null } | undefined) =>
    Object.fromEntries(Object.entries({ ...now, ...patch }).filter((e): e is [string, V] => e[1] !== null))
  return {
    ...config,
    ...(rest as Partial<ViewConfig>),
    widths: merged(config.widths, widths),
    summaries: merged(config.summaries, summaries),
  }
}

/**
 * One open database: the server's rows, columns and view as last read (`basis`), and over them what
 * the person changed. The screen shows both together at once; saves send only the changes, one at a
 * time. A refused save reads what is there now: changes to other cells are kept and sent again, and
 * only a cell that someone else changed too is put to the person. A session outlives its page while
 * something in it is unsaved.
 */
export class TableSession {
  private basis = -1
  private server = new Map<string, ServerRow>()
  private columns: readonly Column[] = []
  private config: ViewConfig = emptyConfig

  private pending = new Map<string, Pending>()
  private deletes = new Set<string>()
  private viewPatch: ViewPatch | null = null
  /** A viewer may filter and resize for themselves; it is never sent. */
  private editable = false

  /** The ids shown, in order. Kept while the person types, so a row does not jump or vanish under them. */
  private shown: string[] = []
  /** Rows touched here stay in view until the filters or sorting change. */
  private pinned = new Set<string>()

  private queue: Promise<unknown> = Promise.resolve()
  private viewTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retries = 0
  private state: TableState = {
    phase: 'loading',
    save: { kind: 'idle' },
    clashes: [],
    columns: [],
    config: emptyConfig,
    rows: [],
    total: 0,
  }
  private readonly listeners = new Set<() => void>()

  constructor(
    readonly projectId: ProjectId,
    readonly nodeId: NodeId,
  ) {}

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  snapshot = () => this.state
  private set(patch: Partial<TableState>) {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l()
  }

  get ready() {
    return this.state.phase === 'ready'
  }
  setEditable(editable: boolean) {
    this.editable = editable
  }
  unsaved(): boolean {
    return (
      this.pending.size > 0 ||
      this.deletes.size > 0 ||
      this.state.clashes.length > 0 ||
      (this.editable && this.viewPatch !== null)
    )
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task)
    this.queue = next.catch(() => undefined)
    return next
  }

  // What is on screen

  /** The rows with the person's changes in them. Rows and cells that did not change keep their identity. */
  private overlaid = new Map<string, { row: ServerRow | null; edit: number; out: TableRow }>()
  private edits = new Map<string, number>()
  private withEdits(id: string): TableRow | null {
    const row = this.server.get(id) ?? null
    const p = this.pending.get(id)
    if ((!row && !p?.create) || this.deletes.has(id)) return null
    const edit = p ? (this.edits.get(id) ?? 0) : -1
    const had = this.overlaid.get(id)
    if (had && had.row === row && had.edit === edit) return had.out
    let cells: Cells = row?.cells ?? {}
    if (p) cells = withCells(cells, Object.fromEntries([...p.cells].map(([c, e]) => [c, e.value])))
    const out = { id, pos: row?.pos ?? '', cells }
    this.overlaid.set(id, { row, edit, out })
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
    for (const [id, p] of this.pending) {
      if (!p.move) continue
      const { after } = p.move
      const at = after === undefined ? -1 : after === null ? 0 : ids.indexOf(after) + 1
      if (at === -1 || (after !== null && at === 0)) ids.push(id)
      else ids.splice(at, 0, id)
    }
    return ids
  }

  /** Filters and sorts from scratch; `render` alone only redraws the rows already shown. */
  private arrange() {
    const config = this.shownConfig()
    const all = this.ordered().flatMap((id) => this.withEdits(id) ?? [])
    const kept = new Set(filterRows(all, this.columns, config.filters, config.match).map((r) => r.id))
    const rows = all.filter((r) => kept.has(r.id) || this.pinned.has(r.id))
    this.shown = sortRows(rows, this.columns, config.sorts).map((r) => r.id)
    this.render()
  }

  private shownConfig(): ViewConfig {
    return fitConfig(this.viewPatch ? applyPatch(this.config, this.viewPatch) : this.config, this.columns)
  }

  private render(patch: Partial<TableState> = {}) {
    const rows = this.shown.flatMap((id) => this.withEdits(id) ?? [])
    const created = [...this.pending].filter(([id, p]) => p.create && !this.server.has(id)).length
    const total = this.server.size + created - [...this.deletes].filter((id) => this.server.has(id)).length
    this.set({ rows, total, columns: this.columns, config: this.shownConfig(), ...patch })
  }

  row(id: string): TableRow | null {
    return this.withEdits(id)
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

  load(): Promise<void> {
    return this.run(async () => {
      this.set({ phase: 'loading' })
      try {
        const r = await api.call('database.rows', { projectId: this.projectId, nodeId: this.nodeId })
        if (r.unchanged) return
        this.take(r, new Map(r.rows.map((x) => [x.id, x])))
        this.arrange()
        this.set({ phase: 'ready' })
      } catch (error) {
        this.set({ phase: failureOf(error).code === 'not_found' ? 'missing' : 'failed' })
      }
    })
  }

  private take(r: Loaded, rows: Map<string, ServerRow>) {
    this.basis = r.basis
    this.server = rows
    this.columns = r.columns
    this.config = r.config
  }

  /** Reads what changed since `basis` and folds it in under the person's own changes. */
  sync(): Promise<void> {
    return this.run(async () => {
      try {
        await this.syncNow()
      } catch (error) {
        if (failureOf(error).code === 'not_found') this.set({ phase: 'missing' })
      }
    })
  }

  /** False once the tree, read since, no longer has this node (deleted here or by someone else). */
  private inTree(): boolean {
    const tree = getWorkspace().trees[this.projectId]
    return tree?.status !== 'ready' || tree.nodes.some((n) => n.id === this.nodeId)
  }

  private async syncNow(): Promise<void> {
    if (this.state.phase !== 'ready' || !this.inTree()) return
    const at = { projectId: this.projectId, nodeId: this.nodeId }
    const r = await api.call('database.rows', { ...at, since: this.basis })
    if (r.unchanged) return this.rebase(this.server)
    let next = new Map(this.server)
    for (const row of r.rows) next.set(row.id, row)
    let read: Loaded = r
    if (next.size !== r.total || digestOf([...next.values()].map((x) => [x.id, x.rev])) !== r.digest) {
      const all = await api.call('database.rows', at)
      if (all.unchanged) return
      read = all
      next = new Map(all.rows.map((x) => [x.id, x]))
      // An unchanged row stays the same object, so its line on screen is not drawn again.
      for (const [id, row] of next) {
        const had = this.server.get(id)
        if (had?.rev === row.rev && had.pos === row.pos) next.set(id, had)
      }
    }
    const before = this.shown.map((id) => this.withEdits(id))
    const [columns, config] = [JSON.stringify(this.columns), JSON.stringify(this.config)]
    const had = this.server
    this.take(read, next)
    if (JSON.stringify(read.columns) === columns) this.columns = this.state.columns
    this.rebase(had)
    const same =
      JSON.stringify(read.columns) === columns &&
      JSON.stringify(read.config) === config &&
      [...next.keys()].every((id) => had.has(id) || this.shown.includes(id)) &&
      this.shown.every((id, i) => {
        const [a, b] = [before[i], this.withEdits(id)]
        return (a && b && (a.pos === b.pos || a.pos === '') && sameCells(a.cells, b.cells)) || a === b
      })
    // The person's own save coming back is no reason to filter and sort again under their hands.
    if (same) this.render()
    else this.arrange()
  }

  /**
   * Checks each change waiting here against the rows just read. Most still stand on what the person
   * saw and go out again as they are; one on a cell that now holds something else becomes a clash.
   */
  private rebase(had: ReadonlyMap<string, ServerRow>) {
    const fresh: CellClash[] = []
    const byId = new Map(this.columns.map((c) => [c.id, c]))
    const old = new Map(this.state.columns.map((c) => [c.id, c]))
    for (const id of this.deletes) if (!this.server.has(id)) this.deletes.delete(id)
    for (const [id, p] of this.pending) {
      const row = this.server.get(id)
      this.touch(id)
      const label = this.labelOf(id, had)
      const clash = (columnId: string, mine: CellValue | null, theirs: CellClash['theirs']) => {
        const column = old.get(columnId) ?? byId.get(columnId)
        if (column) fresh.push({ rowId: id, column, label, mine, theirs, who: null })
        p.cells.delete(columnId)
      }
      for (const [columnId, edit] of [...p.cells]) {
        const column = byId.get(columnId)
        const was = old.get(columnId)
        if (!row && !p.create) clash(columnId, edit.value, { gone: 'row' })
        else if (!column) clash(columnId, edit.value, { gone: 'column' })
        else {
          const now = row?.cells[columnId] ?? null
          let mine = edit.value
          if (mine !== null && was && !typeSpecs[column.type].valid(mine, column)) {
            const converted = was.type === column.type ? { value: null, lost: true } : convertCell(mine, was, column)
            if (converted.lost) {
              clash(columnId, edit.value, { value: now })
              continue
            }
            mine = converted.value
            edit.value = mine
            edit.base = now
          }
          if (sameValue(now, mine)) p.cells.delete(columnId)
          else if (row && ![edit.base, ...edit.sent].some((v) => sameValue(now, v)))
            clash(columnId, mine, { value: now })
          else if (row) {
            edit.base = now
            edit.sent = []
          }
        }
      }
      if (row && p.create) {
        p.create = false
        p.move = null
      }
      if (!row && !p.create) this.pending.delete(id)
      const after = p.move?.after
      if (typeof after === 'string' && !this.server.has(after) && !this.pending.get(after)?.create) {
        p.move = p.create ? { after: undefined } : null
      }
      if (!p.create && !p.move && p.cells.size === 0) this.pending.delete(id)
    }
    if (fresh.length === 0) return
    const again = (c: CellClash) => fresh.some((f) => f.rowId === c.rowId && f.column.id === c.column.id)
    this.set({ clashes: [...this.state.clashes.filter((c) => !again(c)), ...fresh] })
    void this.nameWriters(new Set(fresh.map((c) => c.rowId)))
  }

  private async nameWriters(rows: ReadonlySet<string>) {
    try {
      const { changes } = await api.call('history.list_changes', { projectId: this.projectId, limit: 30 })
      const who = new Map<string, string>()
      for (const c of changes) {
        for (const r of c.rows) {
          const id = r.key[1]
          if (r.table === '_aina_db_rows' && r.key[0] === this.nodeId && typeof id === 'string' && !who.has(id)) {
            who.set(id, actorName(c.actor))
          }
        }
      }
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
    const p = this.pending.get(id) ?? { create: false, move: null, cells: new Map() }
    this.pending.set(id, p)
    this.touch(id)
    this.pinned.add(id)
    return p
  }

  /**
   * One cell. `seen` is what the cell held when the person started on it: if someone else has changed
   * it since, that shows up as a clash instead of being overwritten.
   */
  edit(rowId: string, columnId: string, value: CellValue | null, seen: CellValue | null) {
    const now = this.withEdits(rowId)?.cells[columnId] ?? null
    const column = this.columns.find((c) => c.id === columnId)
    if (sameValue(value, seen) && this.withEdits(rowId)) return
    if (!column || !this.withEdits(rowId) || (!sameValue(now, seen) && !sameValue(now, value))) {
      const known = column ?? this.state.columns.find((c) => c.id === columnId)
      if (!known) return
      const gone = !column ? ('column' as const) : !this.withEdits(rowId) ? ('row' as const) : null
      const clash: CellClash = {
        rowId,
        column: known,
        label: this.labelOf(rowId),
        mine: value,
        theirs: gone ? { gone } : { value: now },
        who: null,
      }
      this.set({ clashes: [...this.state.clashes, clash] })
      void this.nameWriters(new Set([rowId]))
      return
    }
    const p = this.pendingFor(rowId)
    const { base, sent } = p.cells.get(columnId) ?? { base: seen, sent: [] }
    p.cells.set(columnId, { value, base, sent })
    // Back to what it was: nothing to send, unless a value in between may have reached the server.
    if (sameValue(value, base) && !p.create && sent.length === 0) p.cells.delete(columnId)
    if (!p.create && !p.move && p.cells.size === 0) this.pending.delete(rowId)
    this.render()
    void this.save()
  }

  /** A new row after `after` (null: first; undefined: last), shown at once. Returns its id. */
  create(after: string | null | undefined): string {
    const id = newRowId()
    this.place(id, { create: true, move: { after }, cells: new Map() }, after)
    const at = after === undefined ? 0 : after === null ? 0 : this.shown.indexOf(after) + 1
    const known = after === null || at > 0
    this.shown = known ? this.shown.toSpliced(at, 0, id) : [...this.shown, id]
    this.render()
    void this.save()
    return id
  }

  move(rowId: string, after: string | null) {
    const p = this.pendingFor(rowId)
    this.pending.delete(rowId)
    this.closeGap(rowId, p)
    this.place(rowId, { ...p, move: { after } }, after)
    this.arrange()
    void this.save()
  }

  /**
   * Puts a change that places a row among the ones waiting. They are carried out in order, each beside
   * a row that must be there by then, so it goes right behind its neighbour if that one is waiting too.
   * Whatever was to follow the same neighbour now follows this row, which is nearer.
   */
  private place(id: string, p: Pending, after: string | null | undefined) {
    if (after !== undefined) {
      for (const x of this.pending.values()) if (x.move?.after === after) x.move = { after: id }
    }
    const waiting = [...this.pending]
    const beside = waiting.findIndex(([k]) => k === after) + 1
    this.pending = new Map(waiting.toSpliced(after === undefined ? waiting.length : beside, 0, [id, p]))
    this.touch(id)
    this.pinned.add(id)
  }

  /** A waiting row leaves its place: what was to follow it follows what it was to follow. */
  private closeGap(id: string, left: Pending) {
    if (!left.move) return
    for (const x of this.pending.values()) if (x.move?.after === id) x.move = { after: left.move.after }
  }

  /**
   * Takes a row away at once. The returned function brings it back: by dropping the deletion if it has
   * not gone out, else by undoing it on the server.
   */
  remove(rowId: string): () => Promise<void> {
    const waiting = this.pending.get(rowId)
    const place = this.shown.indexOf(rowId)
    this.pending.delete(rowId)
    if (waiting) this.closeGap(rowId, waiting)
    this.shown = this.shown.filter((id) => id !== rowId)
    this.deletes.add(rowId)
    this.set({ clashes: this.state.clashes.filter((c) => c.rowId !== rowId) })
    this.render()
    const sent = this.save()
    return async () => {
      const putBack = () => {
        this.deletes.delete(rowId)
        if (waiting) this.pending.set(rowId, waiting)
        this.touch(rowId)
        this.shown = this.shown.toSpliced(place, 0, rowId)
        this.render()
        void this.save()
      }
      if (this.deletes.has(rowId) && this.state.save.kind === 'offline') return putBack()
      await sent
      const changeId = this.deletedBy.get(rowId)
      if (!changeId) return this.deletes.has(rowId) || waiting ? putBack() : undefined
      const r = await workspace.undo(this.projectId, { changeId })
      if (!r.ok) return reportFailure(r.error)
      this.pinned.add(rowId)
      await this.sync()
    }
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
    // A row that was made and removed again before it was ever sent leaves nothing to delete.
    for (const id of this.deletes) if (!this.server.has(id)) this.deletes.delete(id)
    return this.pending.size > 0 || this.deletes.size > 0 || (this.viewPatch !== null && this.viewTimer === null)
  }

  private async saveNow(): Promise<void> {
    if (this.state.phase !== 'ready' || !this.editable) return
    for (let tries = 0; this.waiting(); tries++) {
      this.set({ save: { kind: 'saving' } })
      const basis = this.basis
      try {
        await this.sendRows()
        await this.sendView()
        this.retries = 0
        await this.syncNow()
        this.render()
      } catch (error) {
        const f = failureOf(error)
        if (f.code === 'network') {
          this.set({ save: { kind: 'offline' } })
          this.retryLater()
          return
        }
        if (f.code === 'conflict' || f.code === 'invalid') {
          await this.syncNow().catch(() => undefined)
          // Reading moved us forward, so what was refused may fit now; the same refusal twice is final.
          if (this.basis !== basis && tries < 5) continue
        }
        if (f.code === 'not_found') return this.set({ phase: 'missing' })
        const message = f.code === 'invalid' ? f.issues.map((i) => i.message).join('；') || f.message : f.message
        this.set({ save: { kind: 'failed', message } })
        return
      }
    }
    if (this.state.save.kind !== 'idle') this.set({ save: { kind: 'saved' } })
  }

  private async sendRows(): Promise<void> {
    let wrote = false
    const at = { projectId: this.projectId, nodeId: this.nodeId }
    if (this.pending.size) {
      const sent = [...this.pending].slice(0, 1000).map(([id, p]) => {
        for (const e of p.cells.values()) e.sent = [...e.sent, e.value]
        return { id, p, cells: new Map([...p.cells].map(([c, e]) => [c, e.value])) }
      })
      const write = api.commit('database.write_rows', {
        ...at,
        basis: this.basis,
        rows: sent.map(({ id, p, cells }) => ({
          rowId: id,
          ...(p.create ? { create: true } : {}),
          ...(p.move && p.move.after !== undefined ? { after: p.move.after } : {}),
          cells: Object.fromEntries(
            [...cells].map(([c, v]) => [c, typeof v === 'object' && v ? [...v] : (v as string | number | true | null)]),
          ),
        })),
      })
      await write.catch((error) => {
        // A refusal is an answer: nothing of this write is there.
        if (failureOf(error).code !== 'network') {
          for (const { p } of sent) for (const e of p.cells.values()) e.sent = e.sent.slice(0, -1)
        }
        throw error
      })
      // From here on the person's next change to one of these cells is on top of what was just saved.
      for (const { p, cells } of sent) {
        p.move = p.create ? p.move : null
        for (const [columnId, value] of cells) {
          const now = p.cells.get(columnId)
          if (now) {
            now.base = value
            now.sent = []
          }
        }
      }
      wrote = true
    }
    const ids = [...this.deletes].filter((id) => this.server.has(id))
    if (ids.length) {
      const { change } = await api.commit('database.write_rows', { ...at, basis: this.basis, deletes: ids })
      for (const id of ids) {
        if (change) this.deletedBy.set(id, change.changeId)
        this.deletes.delete(id)
        this.server.delete(id)
      }
      wrote = true
    }
    if (wrote) workspace.contentChanged()
  }
  private async sendView(): Promise<void> {
    if (!this.viewPatch || this.viewTimer) return
    const patch = this.viewPatch
    await api.commit('database.set_view', {
      projectId: this.projectId,
      nodeId: this.nodeId,
      basis: this.basis,
      config: patch,
    })
    this.config = applyPatch(this.config, patch)
    if (this.viewPatch === patch) this.viewPatch = null
  }

  private retryLater() {
    if (this.retryTimer) return
    const wait = RETRY_MS[Math.min(this.retries, RETRY_MS.length - 1)] ?? 15000
    this.retries++
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.save()
    }, wait)
  }

  /** The browser is back online, or the person asked to try again. */
  retry = () => {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.retries = 0
    if (this.unsaved()) void this.save()
  }

  /** Sends what is still waiting for a quiet moment, for leaving the page. */
  flush() {
    if (this.viewTimer) clearTimeout(this.viewTimer)
    this.viewTimer = null
    if (this.unsaved()) void this.save()
  }

  /** The person picked a version. Theirs is on screen already; mine goes on top of it. */
  resolve(clash: CellClash, keep: 'mine' | 'theirs') {
    this.set({ clashes: this.state.clashes.filter((c) => c !== clash) })
    if (keep === 'theirs' || 'gone' in clash.theirs) return
    const now = this.withEdits(clash.rowId)?.cells[clash.column.id] ?? null
    this.edit(clash.rowId, clash.column.id, clash.mine, now)
  }

  // The view and the columns

  setView(patch: ViewPatch) {
    const { widths, summaries, ...rest } = patch
    this.viewPatch = {
      ...this.viewPatch,
      ...rest,
      ...(widths ? { widths: { ...this.viewPatch?.widths, ...widths } } : {}),
      ...(summaries ? { summaries: { ...this.viewPatch?.summaries, ...summaries } } : {}),
    }
    if (patch.filters || patch.sorts || patch.match) {
      this.pinned.clear()
      this.arrange()
    } else this.render()
    if (!this.editable) return
    if (this.viewTimer) clearTimeout(this.viewTimer)
    this.viewTimer = setTimeout(() => {
      this.viewTimer = null
      void this.save()
    }, VIEW_QUIET_MS)
  }

  /** Shows a row the filters would leave out, for a search that led to it. False when there is no such row. */
  reveal(rowId: string): boolean {
    if (!this.withEdits(rowId)) return false
    if (this.shown.includes(rowId)) return true
    this.pinned.add(rowId)
    this.arrange()
    return true
  }

  /** What changing the columns this way would do, without doing it. null: it could not be asked. */
  preview(ops: ColumnOp[]): Promise<Effects | null> {
    return this.change(ops, { discard: true, dry_run: true }).then((r) => r?.effects ?? null)
  }

  /**
   * Changes the columns. These need the server: what they do to ten thousand cells is not guessed here.
   * A refusal because something changed meanwhile is tried again, except when values are being thrown
   * away on purpose: the person agreed to what was there then.
   */
  async change(
    ops: ColumnOp[],
    options: { discard?: boolean; dry_run?: boolean } = {},
  ): Promise<{ effects: Effects; changeId: string | null } | null> {
    return this.run(async () => {
      await this.saveNow()
      for (let tries = 0; ; tries++) {
        try {
          const { value, change } = await api.commit('database.change_schema', {
            projectId: this.projectId,
            nodeId: this.nodeId,
            basis: this.basis,
            ops,
            ...options,
          })
          if (options.dry_run) return { effects: value.effects, changeId: null }
          await this.syncNow()
          this.pinned.clear()
          this.arrange()
          workspace.contentChanged()
          return { effects: value.effects, changeId: change?.changeId ?? null }
        } catch (error) {
          const stale = failureOf(error).code === 'conflict' && (options.dry_run || !options.discard)
          if (stale && tries < 3) {
            await this.syncNow().catch(() => undefined)
            continue
          }
          reportFailure(error)
          return null
        }
      }
    })
  }
}

function sameCells(a: Cells, b: Cells): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => sameValue(a[k], b[k]))
}

const sessions = new Map<NodeId, TableSession>()

/** The session for a database, kept while it has unsaved work so leaving the page does not drop it. */
export function sessionFor(projectId: ProjectId, nodeId: NodeId): TableSession {
  const s = sessions.get(nodeId) ?? new TableSession(projectId, nodeId)
  sessions.set(nodeId, s)
  return s
}

export const anyUnsaved = () => [...sessions.values()].some((s) => s.unsaved())

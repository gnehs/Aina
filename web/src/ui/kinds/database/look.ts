import {
  type Cells,
  type CellValue,
  type Column,
  emptyConfig,
  filterRows,
  fitConfig,
  isLink,
  sameValue,
  sortRows,
  type TableRow,
  type View,
  type ViewConfig,
} from '../../../../../server/src/kinds/database/model'
import type { CellClash, CellFill, DateEdit, TableSession, TableState, ViewChange, ViewPatch } from './session'
import type { Step } from './steps'

/** What one place on screen shows of a table. */
export type LookState = TableState & {
  /** The view on screen, with what the person changed about it in `config`. */
  readonly viewId: string
  readonly config: ViewConfig
  /** The rows to show, in order, with what the person typed already in them. */
  readonly rows: readonly TableRow[]
  /** How often something came in that was not already on screen: mostly what others did. */
  readonly arrivals: number
}
type Own = Pick<LookState, 'viewId' | 'config' | 'rows' | 'arrivals'>

/** What a look reads of its table: as it is this moment, which the table's snapshot need not be yet. */
export type Table = {
  columns(): readonly Column[]
  views(): readonly View[]
  /** What is being changed about a view for everyone, and not yet on the server. */
  patch(viewId: string): ViewPatch | undefined
  /** Every row's id in the table's own order. */
  ordered(): string[]
  /** A row with the person's changes in it; null when there is no such row. */
  row(id: string): TableRow | null
}

/** What was on screen before something read was taken in. */
type Seen = { readonly rows: readonly (TableRow | null)[]; readonly columns: readonly Column[]; readonly view: string }

/**
 * One place on screen that shows a table: which view, and which rows in which order. The rows, the
 * unsaved changes and undo are the table's (`session`), which also tells each look when they change.
 */
export class TableLook {
  /** The view the person chose; the first one while that is not there. */
  chosen: string | null
  /** The ids shown, in order. Kept while the person types, so a row does not jump or vanish under them. */
  private ids: string[] = []
  /**
   * Rows that stay whatever the filters say, until the view, filters or sorting change: those changed from
   * here, and those changed elsewhere while they were shown here.
   */
  private readonly pinned = new Set<string>()
  /** Rows deleted from here, or elsewhere while they were shown here. One that is back is pinned again. */
  private readonly left = new Set<string>()
  /** How someone who may only look has arranged views for themselves. Never sent, and let go when they may change them. */
  private readonly own = new Map<string, ViewPatch>()
  private arrivals = 0
  private drawn: Own = { viewId: '', config: emptyConfig, rows: [], arrivals: 0 }
  private state!: LookState
  private readonly listeners = new Set<() => void>()

  /** Made by `TableSession.look`. */
  constructor(
    readonly session: TableSession,
    private readonly table: Table,
    viewId: string | null,
  ) {
    this.chosen = viewId
    this.arrange()
    this.draw()
    this.merge()
  }

  /**
   * Set by the screen: puts what is in an editor that is still open there with the other changes. False
   * when it cannot be read as what the column holds, and so would be lost with the screen.
   */
  takeOpen: () => boolean = () => true

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  snapshot = () => this.state

  /** Nothing of the table comes here any more. */
  close() {
    this.session.forget(this)
    this.listeners.clear()
  }

  // What the person does here

  /** Shows another view. Which one is each person's own business; before the table is read, it is the one to open with. */
  select(viewId: string) {
    if (this.view()?.id === viewId) return
    this.chosen = viewId
    if (!this.session.ready) return
    this.refilter()
    this.session.render()
  }

  setView(patch: ViewPatch) {
    const id = this.view()?.id
    if (id !== undefined) this.session.setView(this, id, patch)
  }

  /** Adds, renames, moves or deletes a view; an added one is shown here. Null when that did not happen. */
  changeView(change: ViewChange, step: Step = this.session.step('view')) {
    return this.session.changeView(this, change, step)
  }

  // Changes to the table made from here. What each does is said where the session does it.

  edit(rowId: string, column: Column, value: CellValue | null, seen: CellValue | null, step?: Step) {
    this.session.edit(this, rowId, column, value, seen, step)
  }
  editDates(rowId: string, dates: readonly DateEdit[], step: Step) {
    this.session.editDates(this, rowId, dates, step)
  }
  fill(cells: readonly CellFill[], step: Step) {
    this.session.fill(this, cells, step)
  }
  create(after: string | null | undefined, step?: Step): string {
    return this.session.create(this, after, step)
  }
  append(count: number, step: Step): string[] {
    return this.session.append(this, count, step)
  }
  move(rowId: string, after: string | null) {
    this.session.move(this, rowId, after)
  }
  remove(rowId: string): () => Promise<void> {
    return this.session.remove(this, rowId)
  }
  resolve(clash: CellClash, keep: 'mine' | 'theirs') {
    this.session.resolve(this, clash, keep)
  }
  undo(step?: Step) {
    return this.session.undo(this, step)
  }
  redo() {
    return this.session.redo(this)
  }

  /** Shows a row the filters would leave out, for a search that led to it. False when there is no such row. */
  reveal(rowId: string): boolean {
    if (!this.table.row(rowId)) return false
    if (this.ids.includes(rowId)) return true
    this.pinned.add(rowId)
    this.arrange()
    this.session.render()
    return true
  }

  refusedText(step: Step): string {
    return this.session.refusedText(step, this.ids)
  }

  // For the table: what happens to it, told to each of its looks

  get viewId(): string | undefined {
    return this.view()?.id
  }

  /** Filters and sorts from scratch. */
  arrange() {
    const columns = this.table.columns()
    const config = this.config()
    const all = this.table.ordered().flatMap((id) => this.table.row(id) ?? [])
    const kept = new Set(filterRows(all, columns, config.filters, config.match).map((r) => r.id))
    const rows = all.filter((r) => kept.has(r.id) || this.pinned.has(r.id))
    this.ids = sortRows(rows, columns, config.sorts).map((r) => r.id)
  }

  /** As `arrange`, letting go of the rows that were only here because they had been touched. */
  refilter() {
    this.pinned.clear()
    this.arrange()
  }

  /** Reads the rows it shows, without moving them. */
  draw() {
    const rows = this.ids.flatMap((id) => this.table.row(id) ?? [])
    this.drawn = { viewId: this.view()?.id ?? '', config: this.config(), rows, arrivals: this.arrivals }
  }

  /** Puts its own together with the table's; `tell` then says so. */
  merge() {
    this.state = { ...this.session.snapshot(), ...this.drawn }
  }
  tell() {
    for (const l of this.listeners) l()
  }

  /** Rows changed from here. */
  pin(ids: Iterable<string>) {
    for (const id of ids) this.pinned.add(id)
  }

  /** New rows made here, after `after` (null: first). Last when that is undefined, or not shown here. */
  insert(ids: readonly string[], after: string | null | undefined) {
    const at = typeof after === 'string' ? this.ids.indexOf(after) + 1 : 0
    this.ids = after === null || at > 0 ? this.ids.toSpliced(at, 0, ...ids) : [...this.ids, ...ids]
  }

  /**
   * Rows changed elsewhere. One shown here stays. Any other is here if the filters let it in, as is one
   * `made` in the step under way, of which only the outcome counts; it goes where it belongs without
   * moving the rest.
   */
  follow(changed: ReadonlySet<string>, made: ReadonlySet<string>) {
    const shown = new Set(this.ids)
    const open = [...changed].filter((id) => made.has(id) || !shown.has(id))
    this.pin([...changed].filter((id) => !made.has(id) && shown.has(id)))
    if (!open.length) return
    const columns = this.table.columns()
    const { filters, match, sorts } = this.config()
    const read = (ids: readonly string[]) => ids.flatMap((id) => this.table.row(id) ?? [])
    const coming = new Set(filterRows(read(open), columns, filters, match).map((r) => r.id))
    const rest = this.ids.filter((id) => !made.has(id))
    this.ids = rest
    if (!coming.size) return
    const there = new Set([...rest, ...coming])
    /** By the row they come after; null: those that come first. */
    const after = new Map<string | null, string[]>()
    let last: string | null = null
    for (const { id } of sortRows(read(this.table.ordered().filter((id) => there.has(id))), columns, sorts)) {
      if (!coming.has(id)) last = id
      else if (!after.get(last)?.push(id)) after.set(last, [id])
    }
    this.ids = [...(after.get(null) ?? []), ...rest.flatMap((id) => [id, ...(after.get(id) ?? [])])]
  }

  /** A row was deleted, `here` or elsewhere. */
  leave(id: string, here: boolean) {
    if (here || this.ids.includes(id)) this.left.add(id)
    else this.left.delete(id)
    this.drop(id)
  }
  /** It is back: undone, or not deleted after all because someone else had changed it. */
  comeBack(id: string) {
    if (this.left.has(id)) this.pinned.add(id)
  }
  drop(id: string) {
    this.ids = this.ids.filter((x) => x !== id)
  }

  keepOwn(viewId: string, patch: ViewPatch) {
    this.own.set(viewId, addPatch(this.own.get(viewId), patch))
  }
  /** Lets go of what was arranged only here. False when there was nothing. */
  dropOwn(): boolean {
    if (!this.own.size) return false
    this.own.clear()
    return true
  }

  seen(): Seen {
    const rows = this.ids.map((id) => this.table.row(id))
    return { rows, columns: this.table.columns(), view: JSON.stringify(this.view()) }
  }

  /** Whether what is on screen can stay where it is after `next` was read in place of `had`. */
  stays(seen: Seen, had: ReadonlyMap<string, unknown>, next: ReadonlyMap<string, unknown>): boolean {
    const onScreen = new Set(this.ids)
    return (
      !this.reordering(seen.columns) &&
      JSON.stringify(this.view()) === seen.view &&
      ((this.view()?.config.sorts.length ?? 0) > 0 ||
        String(this.ids) === String(this.table.ordered().filter((id) => onScreen.has(id)))) &&
      [...next.keys()].every((id) => had.has(id) || this.ids.includes(id)) &&
      this.ids.every((id, i) => {
        const [a, b] = [seen.rows[i], this.table.row(id)]
        return a === b || (a && b && sameCells(a.cells, b.cells))
      })
    )
  }

  /** Something came in that was not on screen. */
  arrive() {
    this.arrivals++
    this.arrange()
  }

  private view(): View | undefined {
    const views = this.table.views()
    return views.find((v) => v.id === this.chosen) ?? views[0]
  }

  private config(): ViewConfig {
    const view = this.view()
    if (!view) return emptyConfig
    const patches = [this.table.patch(view.id), this.own.get(view.id)]
    return fitConfig(
      patches.reduce((config, patch) => (patch ? applyPatch(config, patch) : config), view.config),
      this.table.columns(),
    )
  }

  /** Whether the rows may belong in another order, or in another selection, because what they link to has another name now. */
  private reordering(before: readonly Column[]): boolean {
    const columns = this.table.columns()
    if (before === columns) return false
    const { filters, sorts } = this.config()
    const by = new Set([...filters, ...sorts].map((x) => x.column))
    return before.some((c) => {
      if (!by.has(c.id) || !isLink(c)) return false
      const now = new Map(columns.find((x) => x.id === c.id)?.refs?.map((r) => [r.id, r.name]))
      return (c.refs ?? []).some((r) => now.get(r.id) !== r.name)
    })
  }
}

export const applyPatch = (config: ViewConfig, { widths, summaries, date, end, cover, ...rest }: ViewPatch) => {
  const merged = <V>(now: { readonly [k: string]: V }, patch: { readonly [k: string]: V | null } | undefined) =>
    Object.fromEntries(Object.entries({ ...now, ...patch }).filter((e): e is [string, V] => e[1] !== null))
  const laid = Object.entries({ date, end, cover }).filter(([, id]) => id !== undefined)
  const next: ViewConfig = {
    ...config,
    ...(rest as Partial<ViewConfig>),
    widths: merged(config.widths, widths),
    summaries: merged(config.summaries, summaries),
    ...Object.fromEntries(laid),
  }
  return laid.some(([, id]) => id === null)
    ? (Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null)) as ViewConfig)
    : next
}

/** Every column a view's settings name, whether or not it is still there. */
export const namedIn = ({ filters, sorts, hidden, widths, summaries, date, end, cover }: ViewConfig) => [
  ...[date, end, cover].flatMap((id) => id ?? []),
  ...[...filters, ...sorts].map((x) => x.column),
  ...hidden,
  ...Object.keys(widths),
  ...Object.keys(summaries),
]

export function addPatch(earlier: ViewPatch | undefined, { widths, summaries, ...rest }: ViewPatch): ViewPatch {
  return {
    ...earlier,
    ...rest,
    ...(widths ? { widths: { ...earlier?.widths, ...widths } } : {}),
    ...(summaries ? { summaries: { ...earlier?.summaries, ...summaries } } : {}),
  }
}

function sameCells(a: Cells, b: Cells): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => sameValue(a[k], b[k]))
}

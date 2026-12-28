import { z } from 'zod'
import type { AppFolder } from './apps'
import type { NodeId, Rev } from './ids'

/** Tracked columns hold only these. Booleans are 0/1, JSON is a string. */
export type Cell = string | number | null
export type Row = { readonly [column: string]: Cell }
export type Stamped<R extends Row> = R & { readonly _rev: Rev }

export type Shape = { readonly [column: string]: z.ZodType<Cell> }
export type RowOf<S extends Shape> = { readonly [K in keyof S]: z.infer<S[K]> }

/**
 * A tracked table: every row carries `_rev`, and only the committer writes it. Declare it once and
 * the platform derives versioning, change capture, undo, search indexing and visibility from it.
 * The SQL table itself comes from a migration; tables.test.ts checks the two agree.
 */
export type TableDef<R extends Row = Row> = {
  readonly name: string
  readonly key: readonly (keyof R & string)[]
  readonly columns: readonly (keyof R & string)[]
  readonly parse: (raw: unknown) => R
  /** Which node a row belongs to; null for project-wide rows that are not in the tree. */
  readonly node: (row: R) => NodeId | null
  /** Plain text to index for search, or null. Tokenized by fts/ before it reaches SQLite. */
  readonly search?: (row: R) => string | null
  /**
   * The row as this reader may have it. A row on a node they may see can still name what they may not:
   * a table whose rows name others says here how to leave those out. See `Reach`. 'asStored': they name
   * none. Every table with rows on nodes says which, so that a new one does not give away ids unasked.
   */
  readonly shown?: 'asStored' | ((row: R, to: Reach) => R)
  /**
   * The part of its node a row is in, for a node that has several (the tables of a database), so search
   * can say where a hit is. null: that part is in the trash, and the row is not to be found.
   */
  readonly within?: (row: R, to: Reach) => Part | null
  /**
   * For rows of the file library, which belong to no node: the folder each is in. An app is held to its
   * own folder by this, reading and writing; without it a row of no node is out of every app's reach.
   */
  readonly folder?: (row: R, read: Pick<Reach, 'get'>) => string | null
  /** The files of the library that a row shows to whoever sees it, and the column that names them. */
  readonly files?: { readonly in: keyof R & string; readonly of: (row: R) => readonly FileUse[] }
  /**
   * The row as someone with a view link has it, or null for not at all. A table that does not say so has the
   * rows of the pages they see for them, as `shown` leaves them, and none of those that belong to no node.
   */
  readonly throughLink?: (row: R, library: LinkedLibrary) => R | null
  /** Rules every write to this table must keep, checked by the committer. See RowRule. */
  readonly rules: readonly RowRule<R>[]
  /**
   * A derived table holds values computed from tracked rows (a sheet's formula results). Its rows have
   * no `_rev`, are not logged, not conflict-checked and not undone; they rewind with data.db.
   */
  readonly derived: boolean
  /** What else has to be written so that it keeps saying what these rows say. See Settle. */
  readonly settle?: Settle<R>
}

/**
 * Writes that follow from others, such as the title of a row's document. The committer calls it once per
 * write with the changed rows of the table, after it has checked who may write them and before the rules.
 * What it writes is the platform's: not asked about visibility or versions, and logged like any row.
 */
export type Settle<R> = (
  changes: readonly { readonly before: R | null; readonly after: R | null }[],
  io: SettleWriter,
) => void

export type SettleWriter = Pick<RuleReader, 'get' | 'list'> & {
  put<R extends Row>(table: TableDef<R>, row: R): void
  /** Which nodes are there for a reader changed although none of them was written. */
  moved(): void
}

export type Part = { readonly id: string; readonly name: string }

/** version null: whichever is the current one. */
export type FileUse = { readonly id: string; readonly version: number | null }

/** The file library as far as a view link shows it. */
export type LinkedLibrary = {
  /** All of it, by folder and tag, and not only the files that the pages shown use. */
  readonly whole: boolean
  /** The versions of a file that are shown; undefined: none, or no such file. */
  versionsOf(fileId: string): ReadonlySet<number> | undefined
}

/** What one reader can see, for `shown` to ask. A gate/view.ts ReadView is one. */
export type Reach = {
  get<R extends Row>(table: TableDef<R>, key: KeyOf<R>): R | null
  list<R extends Row>(table: TableDef<R>, where: Partial<R>): R[]
  /** null: it is deleted, or they may not see it; which of the two is not said. */
  findNode(id: NodeId): object | null
  /** Whether they see all rows that belong to no node, which are the file library's. An app may see some. */
  wholeProject(): boolean
  /** The folder of the app they come through; null for everyone else. */
  appFolder(): AppFolder | null
}

/**
 * Reads for rules: the whole project as the write left it, before visibility filtering. A rule may
 * read other tables of its own kind (a sheet's cells checking the layout, for example).
 */
export type RuleReader = {
  get<R extends Row>(table: TableDef<R>, key: KeyOf<R>): R | null
  /** Rows matching every column = value pair in `where`. */
  list<R extends Row>(table: TableDef<R>, where: Partial<R>): R[]
  /** Those of them written at version `rev` or later, leaving out what this write itself writes. */
  listSince<R extends Row>(table: TableDef<R>, where: Partial<R>, rev: number): R[]
}

/**
 * An invariant that must hold after every write that changes a row of the table: an action, an undo,
 * or any write path added later. The committer calls it once per changed row with the row before and
 * after (null for an insert or a delete) and rolls the whole write back when it returns a message.
 * A rule that depends on other rows must also run when those rows change, so it is declared on
 * whichever table's change can break it (deleting a parent breaks its children: that rule lives on
 * the parent's delete).
 */
export type RowRule<R extends Row> = (change: RuleChange<R>, read: RuleReader) => string | null

export type RuleChange<R> = {
  readonly before: R | null
  readonly after: R | null
  /**
   * Set by an undo: the version of the earliest change it takes back, so `after` is what the row held
   * just before that version. A row that means something only next to others (a formula and the order
   * of the rows it names) can then ask what of those changed since.
   */
  readonly undoes: number | null
}

export type KeyOf<R extends Row> = { readonly [column: string]: Cell } & Partial<R>

const identifier = /^[a-z_][a-z0-9_]*$/

/** `node` null: its rows belong to the project and not to anything in the tree. */
type Belonging<R extends Row> =
  | { readonly node: (row: R) => NodeId; readonly shown: 'asStored' | ((row: R, to: Reach) => R) }
  | { readonly node: null; readonly shown?: (row: R, to: Reach) => R }

type TableSpec<S extends Shape> = Belonging<RowOf<S>> & {
  readonly name: string
  readonly key: readonly (keyof S & string)[]
  readonly columns: S
  readonly search?: (row: RowOf<S>) => string | null
  readonly within?: (row: RowOf<S>, to: Reach) => Part | null
  readonly folder?: (row: RowOf<S>, read: Pick<Reach, 'get'>) => string | null
  readonly files?: { readonly in: keyof S & string; readonly of: (row: RowOf<S>) => readonly FileUse[] }
  readonly throughLink?: (row: RowOf<S>, library: LinkedLibrary) => RowOf<S> | null
  readonly rules?: readonly RowRule<RowOf<S>>[]
  readonly derived?: true
  readonly settle?: Settle<RowOf<S>>
}

export function defineTable<S extends Shape>(def: TableSpec<S>): TableDef<RowOf<S>> {
  const columns = Object.keys(def.columns)
  for (const name of [def.name, ...columns]) {
    if (!identifier.test(name)) throw new Error(`defineTable: "${name}" is not a plain SQL identifier`)
  }
  if (columns.includes('_rev')) throw new Error(`defineTable(${def.name}): _rev is added by the platform`)
  for (const k of def.key) {
    if (!columns.includes(k)) throw new Error(`defineTable(${def.name}): key column "${k}" is not declared`)
  }
  const schema = z.strictObject(def.columns as { [k: string]: z.ZodType<Cell> })
  const table: TableDef<RowOf<S>> = {
    name: def.name,
    key: def.key,
    columns: columns as (keyof S & string)[],
    parse: (raw) => schema.parse(raw) as RowOf<S>,
    node: def.node ?? (() => null),
    ...(def.search ? { search: def.search } : {}),
    ...(def.shown ? { shown: def.shown } : {}),
    ...(def.within ? { within: def.within } : {}),
    ...(def.folder ? { folder: def.folder } : {}),
    ...(def.files ? { files: def.files } : {}),
    ...(def.throughLink ? { throughLink: def.throughLink } : {}),
    rules: def.rules ?? [],
    derived: def.derived === true,
    ...(def.settle ? { settle: def.settle } : {}),
  }
  if (table.derived && (table.rules.length > 0 || table.search || table.settle)) {
    throw new Error(`defineTable(${def.name}): a derived table has no rules, search text or follow-up writes`)
  }
  return Object.freeze(table)
}

export function keyValues<R extends Row>(table: TableDef<R>, row: KeyOf<R>): Cell[] {
  return table.key.map((k) => {
    const v = row[k]
    if (v === undefined) throw new Error(`${table.name}: key column "${k}" missing`)
    return v
  })
}

/** Stable string form of a row's key, used in the log and the search index. */
export function rowKey<R extends Row>(table: TableDef<R>, row: KeyOf<R>): string {
  return JSON.stringify(keyValues(table, row))
}

/** The row's declared columns only, in declaration order, without `_rev`. */
export function content(table: { readonly columns: readonly string[] }, row: Row): Row {
  const out: Record<string, Cell> = {}
  for (const c of table.columns) out[c] = row[c] ?? null
  return out
}

export function sameContent(table: { readonly columns: readonly string[] }, a: Row | null, b: Row | null): boolean {
  if (a === null || b === null) return a === b
  return table.columns.every((c) => (a[c] ?? null) === (b[c] ?? null))
}

/**
 * A table with its row type erased, for code that handles rows of many tables at once (the committer,
 * undo). Every row going in is parsed by the table's own schema first, so nothing is trusted blindly.
 */
export type AnyTable = {
  readonly name: string
  readonly key: readonly string[]
  readonly columns: readonly string[]
  readonly parse: (raw: unknown) => Row
  /**
   * The declared columns of a row, checked by the table's schema, for handing to the functions below more
   * than once: they check every other row again. Not to be changed afterwards.
   */
  readonly typed: (row: Row) => Row
  readonly nodeOf: (row: Row) => NodeId | null
  readonly folderOf: (row: Row, read: Pick<Reach, 'get'>) => string | null
  readonly searchOf: ((row: Row) => string | null) | null
  /** The row for a response. Every whole row that goes out to a caller passes through here. */
  readonly shownTo: (row: Row, to: Reach) => Row
  /** Whether `shownTo` leaves every row as it is, because the table said that none names what a reader may not see. */
  readonly asStored: boolean
  /** `TableDef.within`; null where a node has no parts. */
  readonly partOf: ((row: Row, to: Reach) => Part | null) | null
  readonly files: { readonly in: string; readonly of: (row: Row) => readonly FileUse[] } | null
  readonly derived: boolean
  /** The first broken rule's message for this change, or null. */
  readonly brokenRule: (change: RuleChange<Row>, read: RuleReader) => string | null
  /** `TableDef.settle`. */
  readonly settle: ((changes: readonly Omit<RuleChange<Row>, 'undoes'>[], io: SettleWriter) => void) | null
}

const erased = new WeakMap<object, AnyTable>()

/** One for each table, however often it is asked for. */
export function eraseTable<R extends Row>(t: TableDef<R>): AnyTable {
  const known = erased.get(t)
  if (known) return known
  const made = erase(t)
  erased.set(t, made)
  return made
}

function erase<R extends Row>(t: TableDef<R>): AnyTable {
  const { search, shown, within, folder, files, settle } = t
  const checked = new WeakSet<Row>()
  const isChecked = (row: Row): row is R => checked.has(row)
  const asTyped = (row: Row): R => (isChecked(row) ? row : t.parse(content(t, row)))
  const orNull = (row: Row | null) => (row === null ? null : asTyped(row))
  return {
    name: t.name,
    key: t.key,
    columns: t.columns,
    parse: t.parse,
    typed(row) {
      const r = asTyped(row)
      checked.add(r)
      return r
    },
    nodeOf: (row) => t.node(asTyped(row)),
    folderOf: (row, read) => folder?.(asTyped(row), read) ?? null,
    searchOf: search ? (row) => search(asTyped(row)) : null,
    shownTo: typeof shown === 'function' ? (row, to) => shown(asTyped(row), to) : (row) => row,
    asStored: shown === 'asStored',
    partOf: within ? (row, to) => within(asTyped(row), to) : null,
    files: files ? { in: files.in, of: (row) => files.of(asTyped(row)) } : null,
    derived: t.derived,
    brokenRule({ before, after, undoes }, read) {
      const change = { before: orNull(before), after: orNull(after), undoes }
      for (const rule of t.rules) {
        const broken = rule(change, read)
        if (broken !== null) return broken
      }
      return null
    },
    settle: settle
      ? (changes, io) =>
          settle(
            changes.map(({ before, after }) => ({ before: orNull(before), after: orNull(after) })),
            io,
          )
      : null,
  }
}

/** Looks up a table by its SQL name. Built at assembly from the platform and kind tables. */
export type TableResolver = (name: string) => AnyTable | null

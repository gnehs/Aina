/**
 * What a table is made of and how it behaves: the column types and their values, filters, sorting and
 * summaries. Pure, with no imports, because both sides run it: the server checks and queries with it,
 * and the web app bundles it so what a person sees while offline is what the server would answer.
 *
 * A cell with no value is absent from `Cells`; there is no null, empty string, false or empty list.
 */

export const columnTypes = ['text', 'number', 'date', 'bool', 'select', 'multi', 'url', 'file', 'relation'] as const
export type ColumnType = (typeof columnTypes)[number]
/** Those a file of rows can become: it has names in it, and no rows or files for them to stand for. */
export const plainTypes = ['text', 'number', 'date', 'bool', 'select', 'multi', 'url'] as const satisfies ColumnType[]
export type PlainType = (typeof plainTypes)[number]

export const optionColors = [
  'gray',
  'blue',
  'green',
  'orange',
  'purple',
  'pink',
  'yellow',
  'red',
  'teal',
  'brown',
] as const
export type OptionColor = (typeof optionColors)[number]
export type Option = { readonly id: string; readonly name: string; readonly color: OptionColor }

/** What one id in a relation or file column stands for: a row by its first column, or a file by its name. */
export type Ref = {
  readonly id: string
  readonly name: string
  /** A file as it is in the library. `gone`: it is in the trash, or not even there any more. */
  readonly file?: {
    readonly folder: string
    readonly version: number
    readonly mime: string
    readonly size: number
    readonly gone: boolean
  }
}

/** The table at the other end of a relation, as this reader knows it. */
export type Linked = {
  readonly node: string
  /** The database's title and the table's name. */
  readonly database: string
  readonly table: string
  /** What it is called from where the column is: one name where that is enough, otherwise both. */
  readonly label: string
}

/** `options` is empty for every type but select and multi. */
export type Column = {
  readonly id: string
  readonly name: string
  readonly type: ColumnType
  readonly options: readonly Option[]
  /** Has to be filled in where a person adds a row in the form. Nothing else that writes rows is held to it. */
  readonly required?: boolean
  /** Of a relation: the id of the table its ids are rows of. */
  readonly target?: string
  /**
   * That table. null: what the ids stand for is out of the reader's sight. The table or its database is
   * deleted, or they may not see it, which of these is not said.
   */
  readonly to?: Linked | null
  /** Of a relation seen from its other side: the column over there. It is worked out, and never stored or written here. */
  readonly inverseOf?: { readonly column: string; readonly name: string }
  /** What the ids stand for, looked up by whoever read the column and never stored. An id not in it has no row any more. */
  readonly refs?: readonly Ref[]
}

/** A box that is not ticked is an answer too, so there is no leaving one blank. */
export const canRequire = (type: ColumnType) => type !== 'bool'
export const isLink = (c: Pick<Column, 'type'>) => c.type === 'relation' || c.type === 'file'
/** Whether a value of one can go in the other as it is. */
export const sameKind = (a: Column, b: Column) => a.type === b.type && a.target === b.target

/**
 * text, url: string. number: number. bool: true. date: `2026-04-01` for a whole day or
 * `2026-04-01T09:30` with a time, both as written on the wall clock there: no zone, no conversion.
 * select: an option id. multi: option ids. relation: row ids of its target. file: file ids. A row or a
 * file may be deleted and come back, so an id that stands for nothing just now is kept.
 */
export type CellValue = string | number | true | readonly string[]
export type Cells = { readonly [columnId: string]: CellValue }
export type TableRow = { readonly id: string; readonly pos: string; readonly cells: Cells }

export const limits = {
  text: 20_000,
  url: 4000,
  options: 200,
  columns: 100,
  name: 100,
  /** Of one database. */
  tables: 50,
  /**
   * Of one table, since every query reads all of it: rows, cells with something in them, and characters
   * of what is in them and of the rows' places. The column ids stored with each cell are no text of
   * anyone's, so they do not count as characters: `cells` bounds what they cost.
   */
  rows: 50_000,
  cells: 1_200_000,
  size: 20_000_000,
  /** Rows times columns one request may retype, delete or take options out of. One column always may. */
  rewrites: 500_000,
  /** Characters of text in the rows one write changes, before and after: the search index goes over all of it. */
  write: 5_000_000,
  /** Of one query or view: conditions, columns to sort by, and characters one condition compares with. */
  filters: 20,
  sorts: 5,
  filterValue: 1000,
  /** Rows or files in one cell. */
  links: 200,
  /** Of a row's or a file's name with its folder: anything longer is not one. */
  linkName: 2000,
  views: 50,
  /** Characters of a view's stored settings. */
  view: 200_000,
} as const

/** A stored row's cells with something in them, and what it takes up of `limits.size`, give or take a comma. */
export function weightOf(row: { readonly cells: string; readonly pos: string }): { cells: number; size: number } {
  const { cells: json, pos } = row
  let cells = 0
  let size = json.length + pos.length
  // Inside a value every quote has a backslash before it, so one right after `{` or `,` starts a column id.
  for (let at = json.indexOf('{"col_'); at !== -1; at = json.indexOf(',"col_', at)) {
    const end = json.indexOf('":', at)
    if (end === -1) break
    cells++
    size -= end + 1 - at
    at = end
  }
  return { cells, size }
}

/** Option ids are recognisable on their own, so a row's search text can leave them out. */
export const isOptionId = (s: string) => /^opt_[0-9A-Za-z]{1,40}$/.test(s)

export const isRowId = (s: string) => /^row_[0-9A-Za-z]{1,40}$/.test(s)
export const isFileId = (s: string) => /^fl_[0-9A-Za-z]{1,40}$/.test(s)

/** `option`, `none`: nothing goes by that name. `many`: several do. `unseen`: the target is out of reach. */
export type Unread = 'format' | 'tooLong' | 'option' | 'none' | 'many' | 'unseen'
export type Read =
  | { readonly ok: true; readonly value: CellValue | null }
  | { readonly ok: false; readonly reason: Unread; readonly got: readonly string[] }

export const filterOps = [
  'eq',
  'neq',
  'contains',
  'not_contains',
  'gt',
  'gte',
  'lt',
  'lte',
  'empty',
  'not_empty',
] as const
export type FilterOp = (typeof filterOps)[number]
export const opNeedsValue = (op: FilterOp) => op !== 'empty' && op !== 'not_empty'

type TypeSpec = {
  /** Whether a stored value is one this column may hold. The table's rules ask this on every write. */
  valid(value: unknown, column: Column): boolean
  /** Reads what a person or an agent gave, forgivingly; null clears the cell. */
  read(raw: string | number | boolean | readonly string[], column: Column): Read
  text(value: CellValue, column: Column): string
  compare(a: CellValue, b: CellValue, column: Column): number
  /** What `test` compares instead of the value itself. Filtering makes it once per cell and once per filter. */
  comparable?(value: CellValue, column: Column): CellValue
  /** A stored value that shows as an empty cell. */
  blank?(value: CellValue, column: Column): boolean
  /** `wanted` has passed `valid`, or for `contains` on text is any string. Both are `comparable` already. */
  test(op: FilterOp, value: CellValue | undefined, wanted: CellValue): boolean
  readonly ops: readonly FilterOp[]
}

const ok = (value: CellValue | null): Read => ({ ok: true, value })
const bad = (raw: unknown, reason: Unread = 'format'): Read => ({
  ok: false,
  reason,
  got: (Array.isArray(raw) ? raw : [raw]).map(String),
})

const collators = new Map<string, Intl.Collator>()
let readerLanguage = () => 'zh-TW'
/** Text sorts in the order of its reader's language, and only the side that runs this knows whose that is. */
export function sortFor(language: () => string): void {
  readerLanguage = language
}
function inOrder(a: string, b: string): number {
  const language = readerLanguage()
  const collator = collators.get(language) ?? new Intl.Collator(language, { numeric: true, sensitivity: 'base' })
  collators.set(language, collator)
  return collator.compare(a, b)
}
/** Text as filters and option names compare it: ignoring case and width. */
export const fold = (s: string) => s.normalize('NFKC').toLowerCase()

/** A plain decimal, with thousands separators and a currency sign allowed. Anything it would round is refused. */
export function readNumber(raw: string): number | null {
  const s = raw
    .normalize('NFKC')
    .replace(/\s/g, '')
    .replace(/^([-+]?)(?:NT\$|US\$|HK\$|[$¥€£₩])/i, '$1')
    .replace(/[元円圓]$/, '')
  const plain = /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replaceAll(',', '') : s
  if (!/^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(plain)) return null
  // A leading zero means a phone number or a code, not a quantity.
  if (/^[-+]?0\d/.test(plain)) return null
  if (plain.replace(/^[-+]?0*\.?0*|\./g, '').length > 15) return null
  return Number(plain) || 0
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T([01]\d|2[0-3]):([0-5]\d))?$/

export function isDate(s: string): boolean {
  const m = DATE.exec(s)
  if (!m) return false
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const d = new Date(Date.UTC(2000, month - 1, day))
  d.setUTCFullYear(year, month - 1, day)
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day
}

export function readDate(raw: string): string | null {
  const m =
    /^(\d{4})(?:[-/.](\d{1,2})[-/.](\d{1,2})|年(\d{1,2})月(\d{1,2})日)(?:(?:T|\s*)(\d{1,2}):(\d{2})(?::00(?:\.0+)?)?)?$/i.exec(
      raw.normalize('NFKC').trim(),
    )
  if (!m) return null
  const two = (s: string | undefined) => (s ?? '').padStart(2, '0')
  const day = `${m[1]}-${two(m[2] ?? m[4])}-${two(m[3] ?? m[5])}`
  const date = m[6] === undefined ? day : `${day}T${two(m[6])}:${m[7]}`
  return isDate(date) ? date : null
}

export function readUrl(raw: string): string | null {
  const s = raw.trim()
  const full = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : /^[^\s/]+\.[^\s/]{2,}/.test(s) ? `https://${s}` : s
  return isUrl(full) ? full : null
}

/** Only web addresses, so a cell can be a link without becoming a way to run script. */
function isUrl(s: string): boolean {
  return /^https?:/i.test(s) && !/\s/.test(s) && URL.canParse(s)
}

type OptionIndex = {
  readonly byId: ReadonlyMap<string, { readonly option: Option; readonly rank: number }>
  readonly byName: ReadonlyMap<string, Option>
  readonly byFolded: ReadonlyMap<string, Option>
}
const optionIndexes = new WeakMap<readonly Option[], OptionIndex>()

/** Every cell of a column looks its options up. A list is never changed in place, so it is indexed once. */
function indexed(options: readonly Option[]): OptionIndex {
  const known = optionIndexes.get(options)
  if (known) return known
  const firstBy = (key: (o: Option) => string) => new Map(options.toReversed().map((o) => [key(o), o]))
  const index = {
    byId: new Map(options.map((option, rank) => [option.id, { option, rank }])),
    byName: firstBy((o) => o.name),
    byFolded: firstBy((o) => fold(o.name)),
  }
  optionIndexes.set(options, index)
  return index
}

export function optionNamed(options: readonly Option[], name: string): Option | undefined {
  const { byId, byName, byFolded } = indexed(options)
  const wanted = name.trim()
  return byId.get(wanted)?.option ?? byName.get(wanted) ?? byFolded.get(fold(wanted))
}

export const splitNames = (s: string) => [
  ...new Set(
    s
      .split(/[,，、;；\n]/)
      .map((x) => x.trim())
      .filter(Boolean),
  ),
]

const order = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0)
const rankOf = (column: Column, id: string) => indexed(column.options).byId.get(id)?.rank ?? -1
const nameOf = (column: Column, id: string) => indexed(column.options).byId.get(id)?.option.name ?? ''

const equalOps = ['eq', 'neq'] as const
const emptyOps = ['empty', 'not_empty'] as const
const orderOps = ['gt', 'gte', 'lt', 'lte'] as const
const containOps = ['contains', 'not_contains'] as const

/** eq/neq and the four comparisons, given how the value compares with what is wanted. */
function ordered(op: FilterOp, sign: number | null): boolean {
  if (sign === null) return op === 'neq'
  switch (op) {
    case 'eq':
      return sign === 0
    case 'neq':
      return sign !== 0
    case 'gt':
      return sign > 0
    case 'gte':
      return sign >= 0
    case 'lt':
      return sign < 0
    case 'lte':
      return sign <= 0
    default:
      return false
  }
}

const textual: Pick<TypeSpec, 'text' | 'compare' | 'comparable' | 'test' | 'ops'> = {
  text: (v) => String(v),
  compare: (a, b) => inOrder(String(a), String(b)),
  ops: [...containOps, ...equalOps, ...emptyOps],
  comparable: (v) => fold(String(v)),
  test(op, value, wanted) {
    const [have, want] = [value === undefined ? '' : String(value), String(wanted)]
    if (op === 'contains') return have.includes(want)
    if (op === 'not_contains') return !have.includes(want)
    return ordered(op, have === want ? 0 : 1)
  },
}

type RefIndex = { readonly byId: ReadonlyMap<string, Ref>; readonly named: ReadonlyMap<string, readonly Ref[]> }
const refIndexes = new WeakMap<readonly Ref[], RefIndex>()
const noRefs: readonly Ref[] = []
function refsOf({ refs = noRefs }: Column): RefIndex {
  const known = refIndexes.get(refs)
  if (known) return known
  const byId = new Map(refs.map((r) => [r.id, r]))
  let named: Map<string, Ref[]> | null = null
  const index = {
    byId,
    // Only reading what someone wrote looks up by name.
    get named() {
      if (named) return named
      named = new Map()
      for (const r of refs) {
        if (r.file?.gone) continue
        for (const name of new Set([
          fold(r.name.trim()),
          ...(r.file?.folder ? [fold(`${r.file.folder}/${r.name}`)] : []),
        ])) {
          const same = named.get(name)
          if (same) same.push(r)
          else if (name) named.set(name, [r])
        }
      }
      return named
    },
  }
  refIndexes.set(refs, index)
  return index
}
export const isLinkValue = (v: unknown, column: Column): v is readonly string[] =>
  isLink(column) && typeSpecs[column.type].valid(v, column)
export const refOf = (column: Column, id: string): Ref | undefined => refsOf(column).byId.get(id)

/** Those that go by this name now. */
export const refsNamed = (column: Column, name: string): readonly Ref[] =>
  (name.length <= limits.linkName && refsOf(column).named.get(fold(name.trim()))) || noRefs

/** Written after a name to say which one is meant: 「小王 (row_…)」. Read from the end, so its length does not matter. */
const idAtEnd = /\(((?:row|fl)_[0-9A-Za-z]{1,40})\)$/
/** The ids named in what someone wrote, for looking them up before it is read. null: it goes by names. */
export function idIn(name: string): string | null {
  const id = idAtEnd.exec(name.slice(-50))?.[1] ?? name.trim()
  return isRowId(id) || isFileId(id) ? id : null
}

/** Relations and files: lists of ids that mean something only together with the column's `refs`. */
const linking = (isId: (s: string) => boolean): TypeSpec => ({
  /** Nothing is said of what the reader may not see, not even that there is something. */
  blank: (_, c) => c.to === null,
  valid: (v) =>
    Array.isArray(v) &&
    v.length > 0 &&
    v.length <= limits.links &&
    new Set(v).size === v.length &&
    v.every((id) => typeof id === 'string' && isId(id)),
  read(raw, c) {
    if (c.to === null) return bad(raw, 'unseen')
    if (typeof raw !== 'string' && typeof raw !== 'object') return bad(raw)
    const find = (name: string) => {
      const id = idIn(name)
      const ref = id === null ? undefined : refOf(c, id)
      return ref ? [ref] : refsNamed(c, name)
    }
    const names = typeof raw === 'object' ? raw : find(raw).length ? [raw] : splitNames(raw)
    const ids = new Set<string>()
    for (const name of names) {
      const [ref, ...others] = find(name)
      if (!ref) return bad(name.length > limits.linkName ? `${name.slice(0, 40)}…` : name, 'none')
      if (others.length) return bad(name, 'many')
      ids.add(ref.id)
    }
    return ids.size > limits.links ? bad(names.slice(0, 3), 'tooLong') : ok(ids.size ? [...ids] : null)
  },
  text: (v, c) =>
    idsOf(v)
      .flatMap((id) => refOf(c, id)?.name || [])
      .join('、'),
  compare: (a, b, c) => inOrder(cellText(a, c), cellText(b, c)),
  ops: [...containOps, ...emptyOps],
  comparable: (v, c) => fold(typeof v === 'string' ? v : cellText(v, c)),
  test: textual.test,
})

/** One entry per column type. A new type is a new entry here (and its editor on the web). */
export const typeSpecs: { readonly [T in ColumnType]: TypeSpec } = {
  text: {
    ...textual,
    valid: (v) => typeof v === 'string' && v !== '' && v.length <= limits.text,
    read(raw) {
      const s = Array.isArray(raw) ? raw.join('、') : String(raw)
      if (s.length > limits.text) return bad(`${s.slice(0, 40)}…`, 'tooLong')
      return ok(s.trim() === '' ? null : s)
    },
  },
  number: {
    valid: (v) => typeof v === 'number' && Number.isFinite(v),
    read(raw) {
      // From 2^53 on, reading the JSON may already have changed the number: 12345678901234567890 arrives as 12345678901234567000.
      if (typeof raw === 'number') {
        return Number.isFinite(raw) && (!Number.isInteger(raw) || Number.isSafeInteger(raw)) ? ok(raw) : bad(raw)
      }
      const n = typeof raw === 'string' ? readNumber(raw) : null
      return n === null ? bad(raw) : ok(n)
    },
    text: (v) => String(v),
    compare: (a, b) => order(Number(a), Number(b)),
    ops: [...equalOps, ...orderOps, ...emptyOps],
    test: (op, value, wanted) => ordered(op, value === undefined ? null : order(Number(value), Number(wanted))),
  },
  date: {
    valid: (v) => typeof v === 'string' && isDate(v),
    read(raw) {
      const d = typeof raw === 'string' ? readDate(raw) : null
      return d === null ? bad(raw) : ok(d)
    },
    text: (v) => String(v).replace('T', ' '),
    compare: (a, b) => (a < b ? -1 : a > b ? 1 : 0),
    ops: [...equalOps, ...orderOps, ...emptyOps],
    /** Against a whole day, a time counts as that day: 09:30 on the 1st equals the 1st and is not after it. */
    test(op, value, wanted) {
      if (value === undefined) return ordered(op, null)
      const [have, want] = [String(value).slice(0, String(wanted).length), String(wanted)]
      return ordered(op, have < want ? -1 : have > want ? 1 : 0)
    },
  },
  bool: {
    valid: (v) => v === true,
    read(raw) {
      if (typeof raw === 'boolean') return ok(raw || null)
      const s = fold(String(raw)).trim()
      if (['true', 'yes', 'y', '1', '✓', '✔', 'v', '是', '有'].includes(s)) return ok(true)
      return ['false', 'no', 'n', '0', '否', '沒有'].includes(s) ? ok(null) : bad(raw)
    },
    text: () => '✓',
    compare: () => 0,
    ops: [...emptyOps],
    test: () => false,
  },
  select: {
    valid: (v, c) => typeof v === 'string' && indexed(c.options).byId.has(v),
    read(raw, c) {
      const names = Array.isArray(raw) ? raw : [String(raw)]
      const found = names.length === 1 ? optionNamed(c.options, String(names[0])) : undefined
      return found ? ok(found.id) : bad(raw, 'option')
    },
    text: (v, c) => nameOf(c, String(v)),
    compare: (a, b, c) => order(rankOf(c, String(a)), rankOf(c, String(b))),
    ops: [...equalOps, ...emptyOps],
    test: (op, value, wanted) => ordered(op, value === wanted ? 0 : 1),
  },
  multi: {
    valid: (v, c) =>
      Array.isArray(v) &&
      v.length > 0 &&
      new Set(v).size === v.length &&
      v.every((id) => indexed(c.options).byId.has(id)),
    read(raw, c) {
      const whole = typeof raw === 'string' ? optionNamed(c.options, raw) : undefined
      if (whole) return ok([whole.id])
      const names = Array.isArray(raw) ? raw : splitNames(String(raw))
      const ids = new Set<string>()
      const missing: string[] = []
      for (const n of names) {
        const option = optionNamed(c.options, n)
        if (option) ids.add(option.id)
        // A few are enough to say what is wrong, and a long text may hold thousands.
        else if (missing.push(n) >= 20) break
      }
      if (missing.length) return bad(missing, 'option')
      return ok(ids.size ? [...ids] : null)
    },
    text: (v, c) =>
      idsOf(v)
        .map((id) => nameOf(c, id))
        .join('、'),
    compare(a, b, c) {
      const [x, y] = [idsOf(a), idsOf(b)]
      for (let i = 0; i < Math.min(x.length, y.length); i++) {
        const d = order(rankOf(c, x[i] ?? ''), rankOf(c, y[i] ?? ''))
        if (d) return d
      }
      return order(x.length, y.length)
    },
    ops: [...containOps, ...emptyOps],
    test(op, value, wanted) {
      const [want] = idsOf(wanted)
      const has = value !== undefined && want !== undefined && idsOf(value).includes(want)
      return op === 'contains' ? has : !has
    },
  },
  url: {
    ...textual,
    valid: (v) => typeof v === 'string' && v.length <= limits.url && isUrl(v),
    read(raw) {
      const u = typeof raw === 'string' ? readUrl(raw) : null
      if (u === null) return bad(raw)
      return u.length > limits.url ? bad(`${u.slice(0, 40)}…`, 'tooLong') : ok(u)
    },
  },
  file: linking(isFileId),
  /** A deleted file is still shown, as deleted. A deleted row is not. */
  relation: { ...linking(isRowId), blank: (v, c) => c.to === null || !idsOf(v).some((id) => refOf(c, id)) },
}

/** Whether a cell shows nothing: it has no value, or only links to what is not there any more. */
export const isBlank = (value: CellValue | undefined, column: Column): boolean =>
  value === undefined || (typeSpecs[column.type].blank?.(value, column) ?? false)

/** A multi value's ids; a single id reads as a list of one, which filters rely on. */
export const idsOf = (v: CellValue): readonly string[] => (typeof v === 'object' ? v : typeof v === 'string' ? [v] : [])

/** The names in a text one by one: which stand for something here, and which for nothing or for several. */
export function matchNames(words: string, column: Column) {
  const whole = readCell(words, column)
  const names = whole.ok ? [words] : splitNames(words)
  const ids = new Set<string>()
  const missed: { readonly name: string; readonly reason: Unread }[] = []
  for (const name of names) {
    const r = readCell(name, column)
    if (!r.ok) missed.push({ name, reason: r.reason })
    else for (const id of idsOf(r.value ?? [])) ids.add(id)
  }
  return { ids: [...ids].slice(0, limits.links), missed }
}

/** What the ids in a table's cells stand for, and what other tables say about its rows. Worked out for one reader. */
export type Links = {
  /** By relation column: `Column.to`. */
  readonly to: { readonly [columnId: string]: Linked | null }
  /** By relation or file column, those a cell names and that are there. */
  readonly refs: { readonly [columnId: string]: readonly Ref[] }
  /** The relations of other tables that point here, seen from this side. */
  readonly inverse: readonly Column[]
  readonly inverseCells: { readonly [rowId: string]: Cells }
}

/** The stored columns with what their links stand for, then the ones only other tables fill in. */
export function linkColumns<C extends Column>(columns: readonly C[], links: Links): (C | Column)[] {
  return [
    ...columns.map((c) => {
      if (!isLink(c)) return c
      const linked = { ...c, refs: links.refs[c.id] ?? noRefs }
      const to = links.to[c.id]
      return c.type === 'relation' || to === null ? { ...linked, to: to ?? null } : linked
    }),
    ...links.inverse,
  ]
}

/** Option names instead of ids, rows and files as 「name (id)」 so that writing them back means the same ones; everything else as stored. */
export function namedValue(value: CellValue, column: Column): string | number | boolean | string[] {
  if (isLink(column)) {
    return idsOf(value).flatMap((id) => {
      const ref = refOf(column, id)
      return ref ? [ref.name.trim() ? `${ref.name} (${id})` : id] : []
    })
  }
  const nameOf = (id: string) => optionNamed(column.options, id)?.name ?? id
  if (column.type === 'select') return nameOf(String(value))
  if (column.type === 'multi') return idsOf(value).map(nameOf)
  return typeof value === 'object' ? [...value] : value
}

/** What someone gave for a cell. null, an empty string and an empty list clear it, in every type. */
export function readCell(raw: unknown, column: Column): Read {
  if (raw === null || raw === undefined) return ok(null)
  if (typeof raw === 'string' && raw.trim() === '') return ok(null)
  if (Array.isArray(raw)) {
    if (raw.length === 0) return ok(null)
    if (!raw.every((x): x is string => typeof x === 'string')) return bad(raw)
    return typeSpecs[column.type].read(raw, column)
  }
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') return bad(raw)
  return typeSpecs[column.type].read(raw, column)
}

export const cellText = (value: CellValue | undefined, column: Column): string =>
  value === undefined ? '' : typeSpecs[column.type].text(value, column)

/** A cell's words as the title of the row's document: on one line, and no longer than 200. */
export function titleLine(said: string): string {
  const line = said.replace(/[\s\p{Cc}]+/gu, ' ').trim()
  return line.length > 200 ? `${line.slice(0, 199).replace(/[\uD800-\uDBFF]$/, '')}…` : line
}

/** Whether the title says all the cell does, so that naming the document loses nothing of it. */
export const titleHolds = (said: string): boolean => said.trim() === '' || titleLine(said) === said.trim()

/** What a search finds a row by. Option ids are left out: what an option says is searched on its column. */
export const searchText = (cells: Cells): string =>
  Object.values(cells)
    .flatMap((v) => (typeof v === 'number' || (typeof v === 'string' && !isOptionId(v)) ? [String(v)] : []))
    .join(' ')

export function sameValue(a: CellValue | null | undefined, b: CellValue | null | undefined): boolean {
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    return a.length === b.length && a.every((x, i) => x === b[i])
  }
  return (a ?? null) === (b ?? null)
}

/** `cells` with some values replaced; null removes one. */
export function withCells(cells: Cells, patch: { readonly [columnId: string]: CellValue | null }): Cells {
  const next: Record<string, CellValue> = { ...cells }
  for (const [id, value] of Object.entries(patch)) {
    if (value === null) delete next[id]
    else next[id] = value
  }
  return next
}

/**
 * A value as another type would hold it, by way of its text. `lost`: something in it cannot be kept,
 * so whoever asked for the change has to agree to that first.
 */
export function convertCell(value: CellValue, from: Column, to: Column): { value: CellValue | null; lost: boolean } {
  if (sameKind(from, to) && isLink(to)) return { value, lost: false }
  const choices = (t: ColumnType) => t === 'select' || t === 'multi'
  if (choices(from.type) && choices(to.type)) {
    const ids = idsOf(value)
    if (to.type === 'multi') return { value: ids, lost: false }
    return { value: ids[0] ?? null, lost: ids.length > 1 }
  }
  const r = readCell(cellText(value, from), to)
  // A row or a file that is not there any more has no name to carry over.
  const unnamed = isLink(from) && idsOf(value).some((id) => !refOf(from, id)?.name)
  return r.ok ? { value: r.value, lost: unnamed } : { value: null, lost: true }
}

export type Filter = { readonly column: string; readonly op: FilterOp; readonly value?: CellValue }
export type Sort = { readonly column: string; readonly desc: boolean }
export const summaryKinds = ['count', 'sum', 'avg'] as const
export type SummaryKind = (typeof summaryKinds)[number]
export const summariesOf = (type: ColumnType): readonly SummaryKind[] => (type === 'number' ? summaryKinds : ['count'])

export const viewTypes = ['table', 'calendar', 'timeline', 'gallery'] as const
export type ViewType = (typeof viewTypes)[number]

/** The columns some views are laid out by, and the type each has to have. */
const slotTypes = { date: 'date', end: 'date', cover: 'file' } as const satisfies Record<string, ColumnType>
export type Slot = keyof typeof slotTypes
export const slots = Object.keys(slotTypes) as readonly Slot[]
export const slotsOf: Record<ViewType, readonly Slot[]> = {
  table: [],
  calendar: ['date'],
  timeline: ['date', 'end'],
  gallery: ['cover'],
}
export const fitsSlot = (slot: Slot, c: Column) => c.type === slotTypes[slot]

/** Everything about how a table is shown. Shared by everyone who opens it; the columns' order is on the columns. */
export type ViewConfig = {
  readonly filters: readonly Filter[]
  readonly match: 'all' | 'any'
  readonly sorts: readonly Sort[]
  /** Pixels, by column id. A column without one gets its type's default. */
  readonly widths: { readonly [columnId: string]: number }
  readonly hidden: readonly string[]
  readonly summaries: { readonly [columnId: string]: SummaryKind }
} & { readonly [K in Slot]?: string }

export type View = { readonly id: string; readonly name: string; readonly type: ViewType; readonly config: ViewConfig }

/** What a view starts with: laid out by the first columns that can carry it. */
export function newConfig(type: ViewType, columns: readonly Column[]): ViewConfig {
  const taken = new Set<string>()
  const chosen = slotsOf[type].flatMap((slot) => {
    const c = columns.find((x) => fitsSlot(slot, x) && !taken.has(x.id))
    if (c) taken.add(c.id)
    return c ? [[slot, c.id]] : []
  })
  return { ...emptyConfig, ...Object.fromEntries(chosen) }
}

/** The column a view is laid out by: the chosen one, or, where the view cannot do without, the first that fits. */
export function slotColumn(slot: Slot, config: ViewConfig, columns: readonly Column[]): Column | undefined {
  const chosen = columns.find((c) => c.id === config[slot] && fitsSlot(slot, c))
  return chosen ?? (slot === 'end' ? undefined : columns.find((c) => fitsSlot(slot, c)))
}

export const emptyConfig: ViewConfig = { filters: [], match: 'all', sorts: [], widths: {}, hidden: [], summaries: {} }

export function filterFits(f: Filter, column: Column | undefined): boolean {
  if (!column || !typeSpecs[column.type].ops.includes(f.op)) return false
  if (!opNeedsValue(f.op)) return true
  if (f.value === undefined) return false
  if (f.op === 'contains' || f.op === 'not_contains') {
    return column.type === 'multi' ? typeSpecs.multi.valid(idsOf(f.value), column) : typeof f.value === 'string'
  }
  if (column.type === 'url') return typeof f.value === 'string'
  return typeSpecs[column.type].valid(f.value, column)
}

/** The parts of a view that still apply to these columns: a deleted or retyped column leaves none behind. */
export function fitConfig(config: ViewConfig, columns: readonly Column[]): ViewConfig {
  const byId = new Map(columns.map((c) => [c.id, c]))
  const known = <V>(record: { readonly [id: string]: V }, keep: (c: Column, v: V) => boolean = () => true) =>
    Object.fromEntries(
      Object.entries(record).filter(([id, v]) => {
        const c = byId.get(id)
        return c !== undefined && keep(c, v)
      }),
    )
  return {
    filters: config.filters.filter((f) => filterFits(f, byId.get(f.column))),
    match: config.match,
    sorts: config.sorts.filter((s) => byId.has(s.column)),
    widths: known(config.widths),
    hidden: config.hidden.filter((id) => byId.has(id)),
    summaries: known(config.summaries, (c, v) => summariesOf(c.type).includes(v)),
    ...Object.fromEntries(
      slots.flatMap((slot) => {
        const c = byId.get(config[slot] ?? '')
        return c && fitsSlot(slot, c) ? [[slot, c.id]] : []
      }),
    ),
  }
}

export function filterRows<R extends { readonly cells: Cells }>(
  rows: readonly R[],
  columns: readonly Column[],
  filters: readonly Filter[],
  match: 'all' | 'any',
): readonly R[] {
  const byId = new Map(columns.map((c) => [c.id, c]))
  type Test = (value: CellValue | undefined) => boolean
  const byColumn = new Map<string, { column: Column; comparable: NonNullable<TypeSpec['comparable']>; tests: Test[] }>()
  for (const f of filters) {
    const column = byId.get(f.column)
    if (!column || !filterFits(f, column)) continue
    const { comparable = (v: CellValue) => v, test } = typeSpecs[column.type]
    const group = byColumn.get(f.column) ?? { column, comparable, tests: [] }
    byColumn.set(f.column, group)
    const wanted = f.value === undefined ? undefined : comparable(f.value, column)
    group.tests.push((value) => {
      if (f.op === 'empty') return value === undefined
      if (f.op === 'not_empty') return value !== undefined
      return wanted !== undefined && test(f.op, value, wanted)
    })
  }
  if (byColumn.size === 0) return rows
  const groups = [...byColumn]
  return rows.filter(({ cells }) => {
    const passes = ([id, { column, comparable, tests }]: (typeof groups)[number]) => {
      const stored = cells[id]
      const value = stored === undefined || isBlank(stored, column) ? undefined : comparable(stored, column)
      return match === 'all' ? tests.every((t) => t(value)) : tests.some((t) => t(value))
    }
    return match === 'all' ? groups.every(passes) : groups.some(passes)
  })
}

/** Sorted copies keep the given order between equal rows, and rows without a value come last either way. */
export function sortRows<R extends { readonly cells: Cells }>(
  rows: readonly R[],
  columns: readonly Column[],
  sorts: readonly Sort[],
): readonly R[] {
  const byId = new Map(columns.map((c) => [c.id, c]))
  const keys = sorts.flatMap((s) => {
    const column = byId.get(s.column)
    return column ? [{ id: s.column, column, spec: typeSpecs[column.type], sign: s.desc ? -1 : 1 }] : []
  })
  if (keys.length === 0) return rows
  return [...rows].sort((x, y) => {
    for (const k of keys) {
      const shown = (v: CellValue | undefined) => (v !== undefined && isBlank(v, k.column) ? undefined : v)
      const [a, b] = [shown(x.cells[k.id]), shown(y.cells[k.id])]
      if (a === undefined && b === undefined) continue
      if (a === undefined) return 1
      if (b === undefined) return -1
      const d = k.spec.compare(a, b, k.column) * k.sign
      if (d !== 0) return d
    }
    return 0
  })
}

/**
 * Adds numbers as they are written rather than as binary holds them: 0.1 and 0.2 make 0.3, and a long
 * number keeps its last digit. The total is `units` times 10 to the power of `-places`.
 */
function addUp(numbers: readonly number[]): { units: bigint; places: number } {
  /** Sums by the power of ten they count in, so most additions are small. */
  const byPower = new Map<number, bigint>()
  for (const n of numbers) {
    const [digits = '', exponent = '0'] = String(n).split('e')
    const point = digits.indexOf('.')
    const power = Number(exponent) - (point === -1 ? 0 : digits.length - point - 1)
    byPower.set(power, (byPower.get(power) ?? 0n) + BigInt(point === -1 ? digits : digits.replace('.', '')))
  }
  const places = -Math.min(0, ...byPower.keys())
  let units = 0n
  for (const [power, sum] of byPower) units += sum * 10n ** BigInt(power + places)
  return { units, places }
}

/** count: cells with a value. sum and avg skip empty cells; avg of nothing is null. */
export function summarize(
  rows: readonly { readonly cells: Cells }[],
  column: Column,
  kind: SummaryKind,
): number | null {
  const values = rows.map(({ cells }) => cells[column.id]).filter((v) => v !== undefined && !isBlank(v, column))
  if (kind === 'count') return values.length
  const numbers = values.filter((v) => typeof v === 'number')
  if (kind === 'avg' && numbers.length === 0) return null
  const { units, places } = addUp(numbers)
  if (kind === 'sum') return Number(`${units}e-${places}`)
  // Far more digits than a number holds, so rounding the division never shows.
  const extra = 30
  return Number(`${(units * 10n ** BigInt(extra)) / BigInt(numbers.length)}e-${places + extra}`)
}

/** The option colour to give next, so neighbours differ. */
export const nextColor = (options: readonly Option[]): OptionColor =>
  optionColors[options.length % optionColors.length] ?? 'gray'

/**
 * A fingerprint of which version of which rows someone holds. A reader that applied the changes since
 * its last read and gets another number than the server missed something (a deletion, a rewind) and
 * reads everything again.
 */
export function digestOf(rows: Iterable<readonly [id: string, rev: number]>): number {
  let sum = 0
  for (const [id, rev] of rows) {
    let h = 2166136261 ^ rev
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
    sum = (sum + (h >>> 0)) % 2 ** 52
  }
  return sum
}

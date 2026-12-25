/** What becomes of the person's changes once the table is read again. Pure: session.ts decides when. */
import {
  type Cells,
  type CellValue,
  type Column,
  convertCell,
  idsOf,
  sameKind,
  sameValue,
  typeSpecs,
} from '../../../../../server/src/kinds/database/model'

/** Whether what is in the column can be changed here: not when another table fills it, or what it points at is out of reach. */
export const writable = (c: Column) => !c.inverseOf && c.to !== null

export type CellEdit = {
  /** The column as it was when the value was given; the other values here are written for it too. */
  readonly column: Column
  readonly value: CellValue | null
  /** What the cell held when the person changed it. */
  base: CellValue | null
  /**
   * Values for this cell that went out and may be on the server: the write is under way, or its
   * answer never came. Finding one of these there later is the person's own work, not someone else's.
   */
  sent: readonly (CellValue | null)[]
}

/** What is in the cell now, in the column as it is now; `gone` when the row or the column no longer is. */
export type Theirs = { readonly gone: 'row' | 'column' } | { readonly value: CellValue | null; readonly column: Column }

/** A value as the server has it once its column has become `to`. `lost`: not all of it fits there. */
export function carry(value: CellValue | null, from: Column, to: Column): { value: CellValue | null; lost: boolean } {
  if (value === null || (sameKind(from, to) && typeSpecs[to.type].valid(value, to))) return { value, lost: false }
  const r = sameKind(from, to) ? { value, lost: true } : convertCell(value, from, to)
  if (r.value === null || typeSpecs[to.type].valid(r.value, to)) return { value: r.value, lost: r.lost }
  // An option that was taken away leaves the cells that had it with their others.
  const left = to.type === 'multi' ? idsOf(r.value).filter((id) => typeSpecs.multi.valid([id], to)) : []
  return { value: left.length ? left : null, lost: true }
}

export type Verdict = { readonly keep: CellEdit } | { readonly clash: Theirs } | 'done'

/**
 * One waiting change against what was just read. Most still stand on what the person saw and go out
 * again; one on a cell that now holds something else, or nothing it fits in, is put to the person.
 */
export function judge(
  edit: CellEdit,
  to: Column | undefined,
  row: { readonly cells: Cells } | 'new' | 'gone',
): Verdict {
  // Already saved, or put back to what it was: whoever changed the cell after that had seen it.
  const untouched = sameValue(edit.value, edit.base)
  if (row === 'gone' || !to) {
    return untouched || edit.value === null ? 'done' : { clash: { gone: row === 'gone' ? 'row' : 'column' } }
  }
  const now = row === 'new' ? null : (row.cells[to.id] ?? null)
  const mine = carry(edit.value, edit.column, to)
  const carried = (v: CellValue | null) => carry(v, edit.column, to).value
  if (!mine.lost && sameValue(now, mine.value)) return 'done'
  if (row === 'new') {
    if (mine.lost) return untouched ? 'done' : { clash: { value: null, column: to } }
    return { keep: { column: to, value: mine.value, base: carried(edit.base), sent: edit.sent.map(carried) } }
  }
  const own = edit.sent.some((v) => sameValue(now, carried(v)))
  if (untouched && !own) return 'done'
  if (mine.lost || (!own && !sameValue(now, carried(edit.base)))) return { clash: { value: now, column: to } }
  return { keep: { column: to, value: mine.value, base: now, sent: [] } }
}

/** What the person is asked about a change that is not to be made by itself, even where nothing stands in its way. */
export const askedOf = (v: Exclude<Verdict, 'done'>): Theirs =>
  'clash' in v ? v.clash : { value: v.keep.base, column: v.keep.column }

/** Whether what the person typed can go in the cell as it is now. */
export const fits = (mine: CellValue | null, column: Column, theirs: Theirs): boolean =>
  'column' in theirs && !carry(mine, column, theirs.column).lost

/**
 * What someone else did to a row since a person deleted it: the cells that hold neither what was on that
 * person's screen nor what they had sent. Deleting it anyway would throw that away unseen.
 */
export function changedSince(
  seen: { readonly cells: Cells; readonly own: ReadonlyMap<string, CellEdit>; readonly columns: readonly Column[] },
  now: Cells,
  columns: readonly Column[],
): readonly CellNow[] {
  return columns.flatMap((column) => {
    const from = seen.columns.find((c) => c.id === column.id)
    const value = now[column.id] ?? null
    const own = seen.own.get(column.id)
    const known = [seen.cells[column.id] ?? null, ...(own ? [own.value, own.base, ...own.sent] : [])]
    const same = from ? known.some((v) => sameValue(value, carry(v, from, column).value)) : value === null
    return same ? [] : [{ column, value }]
  })
}
export type CellNow = { readonly column: Column; readonly value: CellValue | null }

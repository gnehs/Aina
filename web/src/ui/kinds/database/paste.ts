/** Which cell each pasted value goes in, and what it becomes there. What fits nowhere is told, never dropped. */
import {
  type CellValue,
  type Column,
  idsOf,
  isLink,
  limits,
  matchNames,
  namedValue,
  type Read,
  type Ref,
  readCell,
  refOf,
  sameKind,
  typeSpecs,
  type Unread,
} from '../../../../../server/src/kinds/database/model'
import type { Clip } from './clipboard'
import { inYear } from './dates'
import { writable } from './rules'

/** More than this is a file to import, not something to paste. */
export const most = { rows: 5000, chars: 2_000_000 }

/** Where to: lines of the table counted from 0, going on past its end, and columns from the first selected one. */
export type Target = {
  readonly projectId: string
  readonly nodeId: string
  readonly line: number
  readonly columns: readonly Column[]
  /** What is selected. A single copied cell fills it, and so does a block that fits in it several times. */
  readonly height: number
  readonly width: number
}

export type Spot = {
  readonly line: number
  readonly column: Column
  readonly words: string
  readonly from: From | null
}
/** The cell it was copied from. `here`: the ids in it mean the same in the column it goes to. */
type From = { readonly column: Column; readonly value: CellValue; readonly here: boolean }

export type Placed = { readonly line: number; readonly column: Column; readonly value: CellValue | null }
export type Miss = Spot & {
  readonly why: Unread | 'readOnly'
  /** For options: those there are none of. */
  readonly names: readonly string[]
}
/** Columns past the last one, with the first words in them. */
export type Cut = { readonly columns: number; readonly words: readonly string[] }

/** The clip laid over the table. */
export function layOut({ words, cells }: Clip, { projectId, nodeId, line, columns, height, width }: Target) {
  const [h, w] = [words.length, Math.max(...words.map((r) => r.length))]
  const down = height % h === 0 ? height : h
  const across = width % w === 0 ? width : w
  const spots: Spot[] = []
  const cut: string[] = []
  for (let i = 0; i < down; i++) {
    const row = words[i % h] ?? []
    for (let j = 0; j < across; j++) {
      const said = row[j % w] ?? ''
      const column = columns[j]
      if (!column) {
        if (said.trim()) cut.push(said)
        continue
      }
      const value = cells?.rows[i % h]?.[j % w] ?? null
      const source = cells?.columns[j % w]
      const here =
        source !== undefined &&
        cells?.projectId === projectId &&
        sameKind(source, column) &&
        (!isChoice(column) || (cells.nodeId === nodeId && source.id === column.id))
      const from = source && value !== null ? { column: source, value, here } : null
      spots.push({ line: line + i, column, words: said, from })
    }
  }
  return {
    spots,
    down,
    across: Math.min(across, columns.length),
    cut: { columns: Math.max(0, across - columns.length), words: cut },
  }
}

const isChoice = (c: Column) => c.type === 'select' || c.type === 'multi'
/** The names to look up, by column: what a relation or a file column has on screen is only what its cells hold. */
export function namesIn(spots: readonly Spot[]): ReadonlyMap<string, ReadonlySet<string>> {
  const wanted = new Map<string, Set<string>>()
  for (const { column, words, from } of spots) {
    if (!isLink(column) || !writable(column) || !words.trim() || from?.here) continue
    const names = wanted.get(column.id) ?? new Set<string>()
    wanted.set(column.id, names)
    for (const name of [words, ...matchNames(words, column).missed.map((m) => m.name)]) {
      if (name.length <= limits.linkName) names.add(name.trim())
    }
  }
  return wanted
}

/** Rows and files that come along with cells of another database. */
export function carried(spots: readonly Spot[]): ReadonlyMap<string, readonly Ref[]> {
  const refs = new Map<string, Map<string, Ref>>()
  for (const { column, from } of spots) {
    if (!from?.here || !isLink(column)) continue
    const known = refs.get(column.id) ?? new Map<string, Ref>()
    refs.set(column.id, known)
    for (const id of idsOf(from.value)) {
      const ref = refOf(from.column, id)
      if (ref) known.set(id, ref)
    }
  }
  return new Map([...refs].map(([id, known]) => [id, [...known.values()]]))
}

/** `columns`: the target's columns as they are now, able to name what was looked up. */
export function readSpots(
  spots: readonly Spot[],
  columns: ReadonlyMap<string, Column>,
  year = new Date().getFullYear(),
) {
  const placed: Placed[] = []
  const missed: Miss[] = []
  for (const spot of spots) {
    const { line, column: at, words, from } = spot
    const column = columns.get(at.id) ?? at
    const miss = (why: Miss['why'], names: readonly string[] = []) => missed.push({ ...spot, column, why, names })
    if (!writable(column)) {
      if (words.trim()) miss('readOnly')
      continue
    }
    const r = readSpot(words, from, column, year)
    if (r.ok) placed.push({ line, column, value: r.value })
    else miss(r.reason, r.reason === 'option' ? matchNames(words, column).missed.map((m) => m.name) : [])
  }
  return { placed, missed }
}

function readSpot(words: string, from: From | null, column: Column, year: number): Read {
  if (from?.here && typeSpecs[column.type].valid(from.value, column)) return { ok: true, value: from.value }
  // Names one by one: one with a comma in it is not two.
  if (from && isChoice(from.column) && isChoice(column)) {
    const names = namedValue(from.value, from.column)
    return readCell(typeof names === 'object' ? names : String(names), column)
  }
  return readCell(column.type === 'date' ? inYear(words, year) : words, column)
}

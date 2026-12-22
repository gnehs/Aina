/** Rows of a file against the rows a database has: which are new, which change, and which already say the same. */
import type { ReadView } from '../actions/define'
import type { NodeId } from '../core/ids'
import { text } from '../core/text'
import { loadColumns, loadRows } from '../kinds/database/load'
import { type Column, cellText, fold, readCell, sameValue, splitNames } from '../kinds/database/model'
import type { writeRows } from '../kinds/database/rows'
import type { MappedRow } from './mapping'
import { losses } from './shape'

type Writes = Parameters<typeof writeRows>[2]['rows']
type Plan = {
  readonly writes: Writes
  readonly added: number
  readonly updated: number
  readonly unchanged: number
  readonly lost: ReturnType<ReturnType<typeof losses>['list']>
}

/** Two values are the same key when they read the same, however wide or large the letters are. */
const keyText = (s: string) => fold(s).replace(/\s+/g, ' ').trim()

function incomingKey(raw: string | number | boolean | undefined, column: Column): string {
  if (raw === undefined) return ''
  if (column.type === 'multi') return keyText(splitNames(String(raw)).join('、'))
  if (column.type === 'select') return keyText(String(raw))
  const r = readCell(raw, column)
  return r.ok && r.value !== null ? keyText(cellText(r.value, column)) : ''
}

export function mergePlan(view: ReadView, nodeId: NodeId, rows: readonly MappedRow[], match: string | null): Plan {
  const lost = losses()
  const columns = new Map(loadColumns(view, nodeId).map((c) => [c.id, c]))
  const by = match === null ? undefined : columns.get(match)
  if (!by)
    return { writes: rows.map((r) => ({ cells: r.cells })), added: rows.length, updated: 0, unchanged: 0, lost: [] }

  const existing = new Map<string, ReturnType<typeof loadRows>[number]>()
  for (const row of loadRows(view, nodeId)) {
    const key = keyText(cellText(row.cells[by.id], by))
    if (key === '') continue
    if (existing.has(key)) lost.add(text.imports.lost.twins, cellText(row.cells[by.id], by))
    else existing.set(key, row)
  }
  const last = new Map<string, MappedRow>()
  for (const [i, r] of rows.entries()) {
    const key = incomingKey(r.cells[by.id], by)
    const id = key === '' ? `\u0000${i}` : key
    const old = last.get(id)
    if (old) lost.add(text.imports.lost.duplicateKeys, String(r.cells[by.id]))
    // Each says what it knows, the later one last.
    last.set(id, old ? { number: r.number, cells: { ...old.cells, ...r.cells } } : r)
  }

  const writes: Writes[number][] = []
  let [added, updated, unchanged] = [0, 0, 0]
  for (const [key, r] of last) {
    const row = existing.get(key)
    if (!row) {
      writes.push({ cells: r.cells })
      added++
      continue
    }
    const cells = Object.fromEntries(
      Object.entries(r.cells).filter(([id, raw]) => {
        const column = columns.get(id)
        const read = column && readCell(raw, column)
        return !read?.ok || !sameValue(read.value, row.cells[id])
      }),
    )
    if (Object.keys(cells).length === 0) unchanged++
    else {
      writes.push({ rowId: row.id, cells })
      updated++
    }
  }
  return { writes, added, updated, unchanged, lost: lost.list() }
}

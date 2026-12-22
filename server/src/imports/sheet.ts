/** A read workbook as a sheet: its formulas computed once here and compared with what the file showed. */
import type { NodeId, UserId } from '../core/ids'
import { text } from '../core/text'
import { computeOnce } from '../kinds/sheet/calc'
import type { Computed } from '../kinds/sheet/engine-child'
import { freshIds } from '../kinds/sheet/layout'
import { type Ref, refsOf } from '../kinds/sheet/refs'
import type { TabModel } from '../kinds/sheet/snapshot'
import { a1, type CellJson, limits } from '../kinds/sheet/wire'
import { type BookTab, type Losses, type Lost, losses } from './shape'

const t = text.imports.lost

const note = (tab: string, row: number, col: number, words: string) => ({
  row,
  col,
  note: { id: `import-${tab}-${a1(row, col)}`, note: words, width: 220, height: 100 },
})

export const modelsOf = (tabs: readonly BookTab[]): TabModel[] =>
  tabs.map((tab, i) => {
    const id = `sheet${i + 1}`
    return {
      id,
      name: tab.name,
      settings: tab.settings,
      rows: freshIds(1, tab.rowCount),
      cols: freshIds(1, tab.columnCount),
      cells: new Map(tab.cells.map(([r, c, cell]) => [`${r},${c}`, cell])),
      merges: [...tab.merges],
      rowData: Object.fromEntries(tab.rowData),
      colData: Object.fromEntries(tab.colData),
      notes: tab.notes.map((n) => note(id, n.row, n.col, n.note)),
      rules: [...tab.rules],
    }
  })

const errorValue = /^#(?:NAME\?|VALUE!|REF!|DIV\/0!|N\/A|NUM!|NULL!|SPILL!|CALC!|GETTING_DATA|ERROR!)/
/** Another answer each time it is asked. */
const volatile = /\b(?:NOW|TODAY|RAND|RANDBETWEEN|RANDARRAY)\s*\(/i

function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
  }
  return String(a ?? '') === String(b ?? '')
}

/** How many times formulas are taken out and the rest computed again: each time may bring others to light. */
const rounds = 4

/**
 * Puts the computed values in the models. A formula Aina cannot do, though the file knew its answer,
 * becomes that answer with the formula in a note; what builds on it is then computed from the answer.
 * Every other difference is listed.
 */
export async function calculated(
  tabs: readonly TabModel[],
  owner: UserId,
): Promise<{ readonly fresh: boolean; readonly lost: readonly Lost[] }> {
  const formulas = () => tabs.some((tab) => [...tab.cells.values()].some((c) => typeof c.f === 'string'))
  const lost = losses()
  for (let round = 1; formulas(); round++) {
    const computed = await computeOnce({ nodeId: 'import' as NodeId, tabs: [...tabs] }, owner)
    if (typeof computed === 'string') {
      lost.add(t.notCalculated)
      return { fresh: false, lost: lost.list() }
    }
    const failing = failuresIn(tabs, computed)
    const causes =
      round < rounds ? failing.filter((f) => !failing.some((other) => other !== f && uses(f, other))) : failing
    // Formulas that fail in a circle have no first one among them.
    for (const { tab, row, col, cell } of causes.length ? causes : failing) {
      const { f, ...value } = cell
      tab.cells.set(`${row},${col}`, value)
      const noted = tab.notes.length >= limits.notesPerTab || tab.notes.some((n) => n.row === row && n.col === col)
      if (!noted) tab.notes.push(note(tab.id, row, col, text.imports.originalFormula(String(f))))
      lost.add(t.formulaUnknown, `${tab.name}!${a1(row, col)}`)
    }
    if (failing.length === 0 || round === rounds) {
      const kept = failing.length === 0
      if (kept) settle(tabs, computed, lost)
      else lost.add(t.notCalculated)
      return { fresh: kept, lost: lost.list() }
    }
  }
  return { fresh: true, lost: lost.list() }
}

type Failing = {
  readonly tab: TabModel
  readonly row: number
  readonly col: number
  readonly cell: CellJson
  readonly refs: readonly Ref[]
}

/** The formulas that end in an error here and had an answer in the file. */
function failuresIn(tabs: readonly TabModel[], computed: Computed): Failing[] {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]))
  return computed.flatMap(([id, cells]) =>
    cells.flatMap(([row, col, value]): Failing[] => {
      const tab = byId.get(id)
      const cell = tab?.cells.get(`${row},${col}`)
      if (!tab || !cell || typeof cell.f !== 'string' || cell.v === undefined) return []
      if (!errorValue.test(String(value?.v ?? '')) || errorValue.test(String(cell.v))) return []
      return [{ tab, row, col, cell, refs: refsOf(cell.f) }]
    }),
  )
}

const uses = (f: Failing, other: Failing) =>
  f.refs.some(
    (r) =>
      (r.tab ?? f.tab.name) === other.tab.name &&
      (r.rows === null || (other.row >= r.rows[0] && other.row <= r.rows[1])) &&
      (r.cols === null || (other.col >= r.cols[0] && other.col <= r.cols[1])),
  )

function settle(tabs: readonly TabModel[], computed: Computed, lost: Losses) {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]))
  for (const [id, cells] of computed) {
    const tab = byId.get(id)
    for (const [row, col, value] of cells) {
      const key = `${row},${col}`
      const cell = tab?.cells.get(key)
      if (!tab || !cell || typeof cell.f !== 'string') continue
      const { v, t: _, ...rest } = cell
      if (v !== undefined && !same(v, value?.v) && !volatile.test(cell.f)) {
        lost.add(t.formulaDiffers, `${tab.name}!${a1(row, col)}`)
      }
      tab.cells.set(key, { ...rest, ...value })
    }
  }
}

/** Dates are numbers with a pattern; without it a preview would show 46113 for the first of April. */
const datePattern = (pattern: string) => /[yd]/i.test(pattern.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ''))
const timePattern = (pattern: string) => /h/i.test(pattern.replace(/"[^"]*"|\\.|\[\$[^\]]*\]/g, ''))

/** A cell in a preview: near enough to what the sheet will show. */
export function shownText(cell: CellJson | undefined): string {
  if (cell?.v === undefined || cell.v === null) return ''
  if (cell.t === 3) return cell.v ? 'TRUE' : 'FALSE'
  const pattern = patternOf(cell)
  const [date, time] = [datePattern(pattern), timePattern(pattern)]
  if (typeof cell.v === 'number' && cell.v >= 0 && cell.v < 2_958_466 && (date || time)) {
    const iso = new Date(Math.round((cell.v - 25569) * 86_400) * 1000).toISOString()
    return [date ? iso.slice(0, 10) : '', time ? iso.slice(11, 16) : ''].filter(Boolean).join(' ')
  }
  return String(cell.v).slice(0, 200)
}

function patternOf({ s }: CellJson): string {
  const n = typeof s === 'object' && s !== null && 'n' in s ? s.n : null
  return typeof n === 'object' && n !== null && 'pattern' in n ? String(n.pattern) : ''
}

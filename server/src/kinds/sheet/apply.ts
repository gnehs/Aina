import { z } from 'zod'
import type { WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId, Rev } from '../../core/ids'
import { between } from '../../core/positions'
import { type Saying, say } from '../../core/saying'
import { text } from '../../core/text'
import { splitCell, stableJson } from './cell'
import { type Axis, freshIds, moveBlock } from './layout'
import { formulaOf, moves, type Ref, refsOf, sharedOf } from './refs'
import { putLayout } from './snapshot'
import {
  calcTable,
  cellsTable,
  dimsTable,
  formulasNaming,
  idsOf,
  layoutTable,
  mergesTable,
  nextId,
  notesTable,
  rangesOf,
  tabsTable,
  validationsTable,
} from './tables'
import {
  a1,
  type CellJson,
  columnName,
  type Json,
  type JsonObject,
  kindOf,
  limits,
  type MutationKind,
  type Range,
  type Scope,
  scopeOf,
  type WireMutation,
} from './wire'

/** The most rows or columns one mutation may insert or delete. */
const maxStructure = 1000

const pos = z.number().int().min(0)
const RangeSchema = z
  .object({ startRow: pos, endRow: pos, startColumn: pos, endColumn: pos })
  .refine((r) => r.endRow >= r.startRow && r.endColumn >= r.startColumn)
/** Tab and rule ids become object keys in Univer's own state, so a name every object already has is refused. */
const safeKey = (id: string) => !(id in Object.prototype)
const TabIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, { message: text.sheet.badTabId })
  .refine(safeKey, { message: text.sheet.badTabId })
const RuleIdSchema = z.string().min(1).max(100).refine(safeKey)
/** A validation rule as Univer writes it; its formulas may be references, lists or numbers. */
const RuleSchema = z.looseObject({
  type: z.string().max(40).optional(),
  operator: z.string().max(40).optional(),
  formula1: z.string().max(limits.formulaLength).optional(),
  formula2: z.string().max(limits.formulaLength).optional(),
})
const NoteSchema = z.looseObject({
  id: z.string().max(100).optional(),
  note: z.string().max(20_000),
  width: z.number().optional(),
  height: z.number().optional(),
})
const params = {
  range: z.object({ range: RangeSchema }),
  ranges: z.object({ ranges: z.array(RangeSchema).max(limits.mergesPerTab) }),
  move: z.object({ sourceRange: RangeSchema, targetRange: RangeSchema }),
  rowCount: z.object({ rowCount: z.number().int().min(1).max(limits.rows) }),
  colCount: z.object({ columnCount: z.number().int().min(1).max(limits.columns) }),
  insertSheet: z.object({
    sheet: z.object({
      id: TabIdSchema,
      name: z.string().min(1).max(100),
      rowCount: pos.max(limits.rows),
      columnCount: pos.max(limits.columns),
    }),
  }),
  note: z.object({
    row: pos.optional(),
    col: pos.optional(),
    noteId: z.string().max(100).optional(),
    note: NoteSchema.optional(),
  }),
  notePosition: z.object({
    noteId: z.string().max(100),
    newPosition: z.object({ row: pos, col: pos }),
    note: NoteSchema.optional(),
  }),
  addRule: z.object({ rule: z.union([z.record(z.string(), z.unknown()), z.array(z.record(z.string(), z.unknown()))]) }),
  removeRule: z.object({ ruleId: z.union([RuleIdSchema, z.array(RuleIdSchema)]) }),
  updateRule: z.object({
    ruleId: RuleIdSchema,
    payload: z.object({ type: z.number().int().min(0).max(3), payload: z.unknown() }),
  }),
}

const withoutPosition = ({ row: _r, col: _c, ...rest }: Record<string, unknown>) => rest

const parse = <T>(schema: z.ZodType<T>, value: unknown, id: string): T => {
  const r = schema.safeParse(value)
  return r.success ? r.data : fail.invalid([{ path: 'mutations', message: text.sheet.badReadback(id) }])
}

type IdRange = [startRow: number, endRow: number, startCol: number, endCol: number]
type AxisState = { ids: number[]; index: Map<number, number> | null; readonly was: readonly number[] }
const indexOf = (s: AxisState): ReadonlyMap<number, number> => {
  s.index ??= new Map(s.ids.map((v, i) => [v, i]))
  return s.index
}
const overlap = (a: Range, b: Range) =>
  a.startRow <= b.endRow && b.startRow <= a.endRow && a.startColumn <= b.endColumn && b.startColumn <= a.endColumn

/**
 * Turns captured Univer mutations into puts and dels on the sheet tables, inside the write's
 * transaction. Positions are resolved through the layout rows, which are depended on, so a batch
 * built on an older row order conflicts instead of landing on the wrong cells. Each mutation sees the
 * layout the previous one left (15-9 轉換層 1).
 */
export function sheetWriter(tx: WriteTx, nodeId: NodeId, basis: Rev) {
  const axes = new Map<string, AxisState>()
  /** Axes whose order changed; written once, in `finish`. */
  const moved = new Set<string>()
  const next = new Map<string, number>()
  /** Tabs renamed or deleted, with the name they had before this batch. */
  const renamed = new Map<string, string>()
  let cellsAdded = 0
  const changed: string[] = []
  let changedCount = 0
  const structure: Saying[] = []
  const refuse = (message: string): never => fail.invalid([{ path: 'mutations', message }])
  const where = (tab: string) => ({ node_id: nodeId, tab_id: tab })

  const tabRow = (tab: string) => tx.get(tabsTable, where(tab))
  const requireTab = (tab: string) => tabRow(tab) ?? fail.invalid([{ path: 'mutations', message: text.sheet.badTabId }])

  function axis(tab: string, ax: Axis): AxisState {
    const key = `${tab}\u0000${ax}`
    let s = axes.get(key)
    if (!s) {
      const row = tx.get(layoutTable, { ...where(tab), axis: ax })
      if (!row) return fail.invalid([{ path: 'mutations', message: text.sheet.badTabId }])
      tx.depend(layoutTable, { ...where(tab), axis: ax })
      const ids = idsOf(row)
      s = { ids, index: null, was: ids }
      axes.set(key, s)
    }
    return s
  }

  function setAxis(tab: string, ax: Axis, ids: number[]) {
    const s = axis(tab, ax)
    if (ids.length > (ax === 'row' ? limits.rows : limits.columns)) refuse(text.sheet.tooLarge)
    s.ids = ids
    s.index = null
    moved.add(`${tab}\u0000${ax}`)
  }

  /** Ids never used on this axis, handed out once even within this batch. */
  function fresh(tab: string, ax: Axis, n: number): number[] {
    const key = `${tab}\u0000${ax}`
    const from = next.get(key) ?? nextId(tx, { ...where(tab), axis: ax })
    next.set(key, from + n)
    return freshIds(from, n)
  }

  function idAt(tab: string, ax: Axis, p: number): number {
    const id = axis(tab, ax).ids[p]
    return id ?? fail.invalid([{ path: 'mutations', message: text.sheet.badPosition(ax, p) }])
  }

  function posOf(tab: string, ax: Axis, id: number): number | null {
    const s = axis(tab, ax)
    return indexOf(s).get(id) ?? null
  }

  const tabName = (tab: string) => tabRow(tab)?.name ?? tab

  function writeCell(tab: string, row: number, col: number, cell: CellJson | null) {
    const key = { ...where(tab), row_id: idAt(tab, 'row', row), col_id: idAt(tab, 'col', col) }
    const { tracked } = splitCell(cell)
    const existing = tx.get(cellsTable, key)
    if (tracked === null) {
      if (!existing) return
      tx.del(cellsTable, key)
      cellsAdded -= 1
    } else {
      const json = stableJson(tracked)
      if (existing?.cell === json) return
      if (!existing) cellsAdded += 1
      dependOnNamed(tab, tracked)
      tx.put(cellsTable, { ...key, cell: json })
    }
    changedCount += 1
    if (changed.length < 50) changed.push(`${tabName(tab)}!${a1(row, col)}`)
  }

  let ids: ReadonlyMap<string, string> | null = null
  const idsByName = () => {
    ids ??= new Map(tx.list(tabsTable, { node_id: nodeId }).map((t) => [t.name, t.tab_id]))
    return ids
  }
  const sharedFormulas = new Map<string, string>()

  /** The formula a filled cell shares: usually written just before it, otherwise already stored. */
  function shared(tab: string, si: string): string {
    const key = `${tab}\u0000${si}`
    if (!sharedFormulas.has(key)) {
      for (const row of tx.list(cellsTable, where(tab))) {
        const cell = JSON.parse(row.cell) as CellJson
        const f = formulaOf(cell)
        if (f !== null && typeof cell.si === 'string') sharedFormulas.set(`${tab}\u0000${cell.si}`, f)
      }
    }
    const found = sharedFormulas.get(key) ?? ''
    sharedFormulas.set(key, found)
    return found
  }

  /**
   * A formula names cells by position, in the order its author saw. It depends on the order of every
   * other tab it names; its own tab's is depended on by writing the cell. A name no tab has now may be
   * one that was renamed since, so then it depends on all the names.
   */
  function dependOnNamed(tab: string, cell: CellJson) {
    const own = formulaOf(cell)
    if (own !== null && typeof cell.si === 'string') sharedFormulas.set(`${tab}\u0000${cell.si}`, own)
    const si = sharedOf(cell)
    const formula = own ?? (si === null ? null : shared(tab, si))
    if (formula === null || !formula.includes('!')) return
    dependOnTabs(formula)
  }

  function dependOnTabs(formula: string) {
    for (const name of new Set(refsOf(formula).flatMap((r) => (r.tab === null ? [] : [r.tab])))) {
      const id = idsByName().get(name)
      if (id === undefined) for (const t of idsByName().values()) tx.depend(tabsTable, where(t))
      else for (const ax of ['row', 'col'] as const) axis(id, ax)
    }
  }

  /**
   * Refuses a change of order or name when someone wrote a formula about it that the sender has not
   * seen: Univer rewrote only the formulas on the sender's screen, so that one would silently point at
   * other cells. Depending on it makes it a conflict exactly when it is newer than the sender's basis.
   */
  function dependOnUnseen() {
    const tabs = new Set([...moved].map((k) => k.split('\u0000')[0] ?? ''))
    // The usual case, and the scan below reads every cell of the sheet: nobody wrote since.
    if ((tabs.size === 0 && renamed.size === 0) || tx.changedAt(nodeId) <= basis) return
    const cells = tx.listSince(cellsTable, nodeId, basis).filter((c) => c._rev < tx.rev)
    const rules = tx.listSince(validationsTable, nodeId, basis).filter((v) => v._rev < tx.rev)
    if (cells.length === 0 && rules.length === 0) return
    const check = (tab: { tab_id: string; name: string }, test: (ref: Ref) => boolean) => {
      for (const c of formulasNaming(cells, tab, test)) tx.depend(cellsTable, c)
      for (const v of rules) {
        const rule = JSON.parse(v.rule) as { formula1?: unknown; formula2?: unknown }
        const refs = [rule.formula1, rule.formula2].flatMap((f) =>
          typeof f === 'string' && f.startsWith('=') ? refsOf(f) : [],
        )
        const named = refs.filter((r) => (r.tab === null ? v.tab_id === tab.tab_id : r.tab === tab.name))
        if (named.some(test)) tx.depend(validationsTable, v)
      }
    }
    for (const tab of tabs) {
      const [rows, cols] = [axis(tab, 'row'), axis(tab, 'col')]
      const [was, now] = [
        { rows: rows.was, cols: cols.was },
        { rows: rows.ids, cols: cols.ids },
      ]
      check({ tab_id: tab, name: renamed.get(tab) ?? tabName(tab) }, (r) => moves(r, was, now))
    }
    for (const [tab_id, name] of renamed) check({ tab_id, name }, (r) => r.tab !== null)
  }

  function writeDim(tab: string, ax: Axis, p: number, data: JsonObject | null) {
    const key = { ...where(tab), axis: ax, id: idAt(tab, ax, p) }
    const json = data === null ? null : stableJson(data)
    const existing = tx.get(dimsTable, key)
    if (json === null || json === '{}') {
      if (existing) tx.del(dimsTable, key)
    } else if (existing?.data !== json) tx.put(dimsTable, { ...key, data: json })
  }

  type StoredMerge = { row_id: number; col_id: number; end_row_id: number; end_col_id: number }
  const mergeKey = (m: StoredMerge) => `${m.row_id}:${m.col_id}`
  const storedMerges = (tab: string) =>
    tx.list(mergesTable, where(tab)).flatMap((m) => {
      const [startRow, endRow] = [posOf(tab, 'row', m.row_id), posOf(tab, 'row', m.end_row_id)]
      const [startColumn, endColumn] = [posOf(tab, 'col', m.col_id), posOf(tab, 'col', m.end_col_id)]
      return startRow === null || endRow === null || startColumn === null || endColumn === null
        ? []
        : [{ row: m, at: { startRow, endRow, startColumn, endColumn } }]
    })
  const mergeAt = (tab: string, r: Range): StoredMerge => ({
    row_id: idAt(tab, 'row', r.startRow),
    col_id: idAt(tab, 'col', r.startColumn),
    end_row_id: idAt(tab, 'row', r.endRow),
    end_col_id: idAt(tab, 'col', r.endColumn),
  })

  /**
   * Makes the stored merges in `have` equal to `want`. The readback always lists the whole tab, but only
   * the merges a mutation is about are compared: the rest of the list is what the sender last saw, and
   * taking it over would undo, and so conflict with, merges other people made elsewhere (decision 03).
   */
  function putMerges(tab: string, have: readonly StoredMerge[], want: readonly StoredMerge[]) {
    const wanted = new Map(want.map((m) => [mergeKey(m), m]))
    for (const h of have) {
      const w = wanted.get(mergeKey(h))
      if (!w) tx.del(mergesTable, { ...where(tab), row_id: h.row_id, col_id: h.col_id })
    }
    for (const w of wanted.values()) tx.put(mergesTable, { ...where(tab), ...w })
  }

  function mergesIn(m: WireMutation, tab: string) {
    const { ranges } = parse(params.ranges, m.params, m.id)
    const near = (r: Range) => ranges.some((g) => overlap(g, r))
    putMerges(
      tab,
      storedMerges(tab).flatMap((s) => (near(s.at) ? [s.row] : [])),
      (m.merges ?? []).filter(near).map((r) => mergeAt(tab, r)),
    )
  }

  /**
   * Runs a change of row or column order that Univer may answer by reshaping merges, and takes over the
   * new shape of the merges the change ran through. The others keep their ids and need no write.
   */
  function reshaping(m: WireMutation, tab: string, touches: (at: Range) => boolean, change: () => void) {
    const hit = storedMerges(tab).filter((s) => touches(s.at))
    const before = { row: indexOf(axis(tab, 'row')), col: indexOf(axis(tab, 'col')) }
    change()
    if (hit.length === 0) return
    const was = (s: StoredMerge): Range | null => {
      const [a, b] = [before.row.get(s.row_id), before.row.get(s.end_row_id)]
      const [c, d] = [before.col.get(s.col_id), before.col.get(s.end_col_id)]
      if (a === undefined || b === undefined || c === undefined || d === undefined) return null
      return {
        startRow: Math.min(a, b),
        endRow: Math.max(a, b),
        startColumn: Math.min(c, d),
        endColumn: Math.max(c, d),
      }
    }
    putMerges(
      tab,
      hit.map((h) => h.row),
      (m.merges ?? [])
        .map((r) => mergeAt(tab, r))
        .filter((r) => {
          const old = was(r)
          return old !== null && hit.some((h) => overlap(h.at, old))
        }),
    )
  }

  function rename(tab: string, before: string) {
    if (!renamed.has(tab)) renamed.set(tab, before)
    ids = null
  }

  /** Puts one tab where the readback has it. Tabs the sender has not seen keep their place next to it. */
  function placeTab(tab: string, order: readonly string[]) {
    const others = tx
      .list(tabsTable, { node_id: nodeId })
      .filter((t) => t.tab_id !== tab)
      .sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : 0))
    const row = tabRow(tab)
    const at = order.indexOf(tab)
    if (!row || at === -1) return
    const before = order.slice(0, at)
    const left = others.findLastIndex((t) => before.includes(t.tab_id))
    const [lo, hi] = [others[left]?.pos ?? null, others[left + 1]?.pos ?? null]
    if ((lo === null || row.pos > lo) && (hi === null || row.pos < hi)) return
    tx.put(tabsTable, { ...row, pos: between(lo, hi) })
  }

  /** Deletes everything stored on ids that left the layout: Univer does not send these (15-9 轉換層 2). */
  function dropIds(tab: string, ax: Axis, gone: readonly number[]) {
    const col = ax === 'row' ? 'row_id' : 'col_id'
    // Univer moves the ends of the rules it knows; one that is new to the sender makes this a conflict.
    const lost = new Set(gone)
    for (const v of tx.list(validationsTable, where(tab))) {
      const ends = rangesOf(v).flatMap(([r0, r1, c0, c1]) => (ax === 'row' ? [r0, r1] : [c0, c1]))
      if (ends.some((id) => lost.has(id))) tx.depend(validationsTable, v)
    }
    for (const id of gone) {
      for (const c of tx.list(cellsTable, { ...where(tab), [col]: id })) tx.del(cellsTable, c)
      for (const c of tx.list(calcTable, { ...where(tab), [col]: id })) tx.del(calcTable, c)
      for (const n of tx.list(notesTable, { ...where(tab), [col]: id })) tx.del(notesTable, n)
      if (tx.get(dimsTable, { ...where(tab), axis: ax, id })) tx.del(dimsTable, { ...where(tab), axis: ax, id })
    }
  }

  function insertAt(tab: string, ax: Axis, at: number, n: number) {
    const s = axis(tab, ax)
    if (n < 1 || n > maxStructure || at > s.ids.length)
      fail.invalid([{ path: 'mutations', message: text.sheet.structureCount }])
    setAxis(tab, ax, [...s.ids.slice(0, at), ...fresh(tab, ax, n), ...s.ids.slice(at)])
  }

  function removeAt(tab: string, ax: Axis, from: number, n: number) {
    const s = axis(tab, ax)
    if (n < 1 || n > maxStructure || from + n > s.ids.length || s.ids.length - n < 1) {
      fail.invalid([{ path: 'mutations', message: text.sheet.structureCount }])
    }
    const gone = s.ids.slice(from, from + n)
    setAxis(tab, ax, [...s.ids.slice(0, from), ...s.ids.slice(from + n)])
    dropIds(tab, ax, gone)
  }

  function resize(tab: string, ax: Axis, count: number) {
    const s = axis(tab, ax)
    if (count > s.ids.length) setAxis(tab, ax, [...s.ids, ...fresh(tab, ax, count - s.ids.length)])
    else if (count < s.ids.length) removeAt(tab, ax, count, s.ids.length - count)
  }

  function idRanges(tab: string, ranges: unknown): IdRange[] {
    return parse(z.array(RangeSchema), ranges, 'ranges').map((r) => [
      idAt(tab, 'row', r.startRow),
      idAt(tab, 'row', r.endRow),
      idAt(tab, 'col', r.startColumn),
      idAt(tab, 'col', r.endColumn),
    ])
  }

  function putRule(tab: string, rule: Record<string, unknown>) {
    const { ranges, ...rest } = parse(RuleSchema, rule, 'rule')
    const key = { ...where(tab), rule_id: parse(RuleIdSchema, rule.uid, 'rule') }
    const at = idRanges(tab, ranges)
    // A rule on no cells is what is left when all its cells were deleted.
    for (const f of [rest.formula1, rest.formula2]) if (f?.startsWith('=')) dependOnTabs(f)
    if (at.length) tx.put(validationsTable, { ...key, rule: stableJson({ ...rest, ranges: at }) })
    else if (tx.get(validationsTable, key)) tx.del(validationsTable, key)
    if (tx.list(validationsTable, where(tab)).length > limits.rulesPerTab) refuse(text.sheet.tooLarge)
  }

  function validation(m: WireMutation, tab: string) {
    switch (m.id) {
      case 'data-validation.mutation.addRule': {
        const { rule } = parse(params.addRule, m.params, m.id)
        for (const r of [rule].flat()) putRule(tab, r)
        return
      }
      case 'data-validation.mutation.removeRule': {
        const { ruleId } = parse(params.removeRule, m.params, m.id)
        for (const id of [ruleId].flat()) {
          if (tx.get(validationsTable, { ...where(tab), rule_id: id }))
            tx.del(validationsTable, { ...where(tab), rule_id: id })
        }
        return
      }
      default: {
        const { ruleId, payload } = parse(params.updateRule, m.params, m.id)
        const row = tx.get(validationsTable, { ...where(tab), rule_id: ruleId })
        if (!row) return fail.invalid([{ path: 'mutations', message: text.sheet.badReadback(m.id) }])
        const current = { ...(JSON.parse(row.rule) as Record<string, unknown>), uid: ruleId }
        // Univer's UpdateRuleType: 0 setting, 1 ranges, 2 options, 3 all.
        if (payload.type === 1) return putRule(tab, { ...current, ranges: payload.payload })
        const { ranges, ...rest } = parse(z.record(z.string(), z.unknown()), payload.payload, m.id)
        if (payload.type === 3) return putRule(tab, { ...current, ...rest, uid: ruleId, ranges })
        const next = parse(RuleSchema, { ...current, ...rest, uid: ruleId }, m.id)
        tx.put(validationsTable, { ...row, rule: stableJson(next) })
      }
    }
  }

  function findNote(tab: string, noteId: string) {
    return tx.list(notesTable, where(tab)).find((n) => (JSON.parse(n.note) as { id?: unknown }).id === noteId) ?? null
  }

  /**
   * Notes are keyed by the cell's ids, so they already follow inserted, deleted and moved rows. Univer
   * still sends a position update for each, which is then a no-op; it moves the note only when the
   * cell itself moved without its ids (cut and paste).
   */
  function note(m: WireMutation, tab: string) {
    if (m.id === 'sheet.mutation.update-note-position') {
      const p = parse(params.notePosition, m.params, m.id)
      const to = {
        ...where(tab),
        row_id: idAt(tab, 'row', p.newPosition.row),
        col_id: idAt(tab, 'col', p.newPosition.col),
      }
      const row = findNote(tab, p.noteId)
      const content = row?.note ?? (p.note ? stableJson(withoutPosition(p.note)) : null)
      if (content === null || (row && row.row_id === to.row_id && row.col_id === to.col_id)) return
      if (row) tx.del(notesTable, row)
      tx.put(notesTable, { ...to, note: content })
      return
    }
    const p = parse(params.note, m.params, m.id)
    if (m.id === 'sheet.mutation.remove-note') {
      const row =
        p.noteId !== undefined
          ? findNote(tab, p.noteId)
          : p.row !== undefined && p.col !== undefined
            ? tx.get(notesTable, { ...where(tab), row_id: idAt(tab, 'row', p.row), col_id: idAt(tab, 'col', p.col) })
            : null
      if (row) tx.del(notesTable, row)
      return
    }
    if (p.row === undefined || p.col === undefined || !p.note) return refuse(text.sheet.badReadback(m.id))
    if (tx.list(notesTable, where(tab)).length >= limits.notesPerTab) refuse(text.sheet.tooLarge)
    tx.put(notesTable, {
      ...where(tab),
      row_id: idAt(tab, 'row', p.row),
      col_id: idAt(tab, 'col', p.col),
      note: stableJson(withoutPosition(p.note)),
    })
  }

  function structural(m: WireMutation, tab: string) {
    switch (m.id) {
      case 'sheet.mutation.insert-row': {
        const { range } = parse(params.range, m.params, m.id)
        insertAt(tab, 'row', range.startRow, range.endRow - range.startRow + 1)
        structure.push(say('sheet', 'insertRows', tabName(tab), range.startRow, range.endRow - range.startRow + 1))
        return
      }
      case 'sheet.mutation.insert-col': {
        const { range } = parse(params.range, m.params, m.id)
        insertAt(tab, 'col', range.startColumn, range.endColumn - range.startColumn + 1)
        structure.push(
          say(
            'sheet',
            'insertCols',
            tabName(tab),
            columnName(range.startColumn),
            range.endColumn - range.startColumn + 1,
          ),
        )
        return
      }
      case 'sheet.mutation.remove-rows': {
        const { range } = parse(params.range, m.params, m.id)
        reshaping(
          m,
          tab,
          (g) => g.startRow <= range.endRow && range.startRow <= g.endRow,
          () => removeAt(tab, 'row', range.startRow, range.endRow - range.startRow + 1),
        )
        structure.push(say('sheet', 'removeRows', tabName(tab), range.startRow, range.endRow - range.startRow + 1))
        return
      }
      case 'sheet.mutation.remove-col': {
        const { range } = parse(params.range, m.params, m.id)
        reshaping(
          m,
          tab,
          (g) => g.startColumn <= range.endColumn && range.startColumn <= g.endColumn,
          () => removeAt(tab, 'col', range.startColumn, range.endColumn - range.startColumn + 1),
        )
        structure.push(
          say(
            'sheet',
            'removeCols',
            tabName(tab),
            columnName(range.startColumn),
            range.endColumn - range.startColumn + 1,
          ),
        )
        return
      }
      case 'sheet.mutation.move-rows':
      case 'sheet.mutation.move-columns': {
        const { sourceRange: s, targetRange: t } = parse(params.move, m.params, m.id)
        const ax: Axis = m.id === 'sheet.mutation.move-rows' ? 'row' : 'col'
        const [from, to, count] =
          ax === 'row'
            ? [s.startRow, t.startRow, s.endRow - s.startRow + 1]
            : [s.startColumn, t.startColumn, s.endColumn - s.startColumn + 1]
        const st = axis(tab, ax)
        if (from + count > st.ids.length || to > st.ids.length) refuse(text.sheet.structureCount)
        const end = from + count - 1
        reshaping(
          m,
          tab,
          (g) => {
            const [a, b] = ax === 'row' ? [g.startRow, g.endRow] : [g.startColumn, g.endColumn]
            return (a <= end && from <= b) || (a < to && to <= b)
          },
          () => setAxis(tab, ax, moveBlock(st.ids, from, count, to)),
        )
        structure.push(say('sheet', 'move', tabName(tab)))
        return
      }
      case 'sheet.mutation.set-worksheet-row-count': {
        const { rowCount } = parse(params.rowCount, m.params, m.id)
        reshaping(
          m,
          tab,
          (g) => g.endRow >= rowCount,
          () => resize(tab, 'row', rowCount),
        )
        return
      }
      default: {
        const { columnCount } = parse(params.colCount, m.params, m.id)
        reshaping(
          m,
          tab,
          (g) => g.endColumn >= columnCount,
          () => resize(tab, 'col', columnCount),
        )
      }
    }
  }

  function tabs(m: WireMutation, tab: string) {
    if (m.id === 'sheet.mutation.insert-sheet') {
      const { sheet } = parse(params.insertSheet, m.params, m.id)
      if (tabRow(sheet.id)) refuse(text.sheet.tabExists)
      if (tx.list(tabsTable, { node_id: nodeId }).length >= limits.tabs) refuse(text.sheet.tooLarge)
      const rows = Math.max(1, sheet.rowCount)
      const cols = Math.max(1, sheet.columnCount)
      const last = tx
        .list(tabsTable, { node_id: nodeId })
        .reduce<string | null>((a, t) => (a === null || t.pos > a ? t.pos : a), null)
      tx.put(tabsTable, {
        ...where(sheet.id),
        name: sheet.name,
        pos: between(last, null),
        settings: '{}',
      })
      ids = null
      for (const [ax, n] of [
        ['row', rows],
        ['col', cols],
      ] as const) {
        axes.set(`${sheet.id}\u0000${ax}`, { ids: [], index: null, was: [] })
        setAxis(sheet.id, ax, fresh(sheet.id, ax, n))
      }
      structure.push(say('sheet', 'addTab', sheet.name))
      return
    }
    if (m.id === 'sheet.mutation.remove-sheet') {
      const row = requireTab(tab)
      if (tx.list(tabsTable, { node_id: nodeId }).length <= 1)
        fail.invalid([{ path: 'mutations', message: text.sheet.lastTab }])
      for (const r of tx.list(cellsTable, where(tab))) tx.del(cellsTable, r)
      for (const r of tx.list(calcTable, where(tab))) tx.del(calcTable, r)
      for (const r of tx.list(mergesTable, where(tab))) tx.del(mergesTable, r)
      for (const r of tx.list(dimsTable, where(tab))) tx.del(dimsTable, r)
      for (const r of tx.list(notesTable, where(tab))) tx.del(notesTable, r)
      for (const r of tx.list(validationsTable, where(tab))) tx.del(validationsTable, r)
      for (const ax of ['row', 'col'] as const) {
        axis(tab, ax)
        axes.delete(`${tab}\u0000${ax}`)
        moved.delete(`${tab}\u0000${ax}`)
        tx.del(layoutTable, { ...where(tab), axis: ax })
      }
      tx.del(tabsTable, row)
      rename(tab, row.name)
      structure.push(say('sheet', 'removeTab', row.name))
    }
  }

  /** The readback a mutation brings must cover exactly the scope its params name: all of it, nothing else. */
  function checkReadback(m: WireMutation, scope: Scope) {
    const sameCells = () => {
      const want = scope.cells ?? []
      const got = m.cells ?? []
      return got.length === want.length && want.every(([t, r, c], i) => same(got[i], [t, r, c]))
    }
    const same = (a: readonly unknown[] | undefined, b: readonly unknown[]) => b.every((v, i) => a?.[i] === v)
    const lines = (got: readonly (readonly [number, unknown])[] | undefined, want: readonly number[] | undefined) =>
      (got?.length ?? 0) === (want?.length ?? 0) && (want ?? []).every((p, i) => got?.[i]?.[0] === p)
    const wholeTab = () => {
      const names = [
        ...(m.cells ?? []).map(([t, r, c]) => (t === scope.tab ? `${r},${c}` : '')),
        ...(m.rows ?? []).map(([r]) => `r${r}`),
        ...(m.cols ?? []).map(([c]) => `c${c}`),
      ]
      return !names.includes('') && new Set(names).size === names.length
    }
    const complete =
      (scope.whole ? wholeTab() : sameCells() && lines(m.rows, scope.rows) && lines(m.cols, scope.cols)) &&
      (m.merges !== undefined) === (scope.merges === true) &&
      (m.tab !== undefined) === (scope.settings === true) &&
      (m.order !== undefined) === (scope.order === true)
    if (!complete) refuse(text.sheet.badReadback(m.id))
  }

  /** Univer writes out "nothing is frozen"; stored, it would look like someone had changed the settings. */
  function freezeOf(settings: JsonObject): Json {
    const f = settings.freeze
    if (typeof f !== 'object' || f === null || Array.isArray(f)) return null
    return f.xSplit === 0 && f.ySplit === 0 ? null : f
  }

  /** What of the tab's own row a mutation may change: its name, its settings, or only where it freezes. */
  function writeTab(m: WireMutation, tab: string, kind: MutationKind) {
    const live = tabRow(tab)
    if (!live || !m.tab) return
    if (m.id === 'sheet.mutation.set-worksheet-name') {
      tx.put(tabsTable, { ...live, name: m.tab.name })
      rename(tab, live.name)
    } else if (kind === 'structure') {
      const settings = JSON.parse(live.settings) as JsonObject
      tx.put(tabsTable, { ...live, settings: stableJson({ ...settings, freeze: freezeOf(m.tab.settings) }) })
    } else tx.put(tabsTable, { ...live, settings: stableJson({ ...m.tab.settings, freeze: freezeOf(m.tab.settings) }) })
  }

  function apply(m: WireMutation) {
    const kind = kindOf(m.id)
    if (kind === null) return refuse(text.sheet.unknownMutation(m.id))
    if (kind === 'ignore') return
    const scope = scopeOf(m.id, m.params) ?? refuse(text.sheet.badScope)
    checkReadback(m, scope)
    const tab = scope.tab
    if (kind === 'tabs') tabs(m, tab)
    else requireTab(tab)
    if (kind === 'structure') structural(m, tab)
    if (kind === 'merges') mergesIn(m, tab)
    if (kind === 'note') note(m, tab)
    if (kind === 'validation') validation(m, tab)
    for (const [t, r, c, cell] of m.cells ?? []) writeCell(t, r, c, cell)
    for (const [r, d] of m.rows ?? []) writeDim(tab, 'row', r, d)
    for (const [c, d] of m.cols ?? []) writeDim(tab, 'col', c, d)
    if (scope.whole)
      putMerges(
        tab,
        [],
        (m.merges ?? []).map((r) => mergeAt(tab, r)),
      )
    writeTab(m, tab, kind)
    if (m.order) placeTab(tab, m.order)
  }

  /** Writes what is held back until the whole batch is known, and checks the size it leaves. */
  function finish() {
    dependOnUnseen()
    for (const key of moved) {
      const [tab, ax] = key.split('\u0000') as [string, Axis]
      putLayout(tx, { ...where(tab), axis: ax }, axis(tab, ax).ids)
    }
    if (cellsAdded > 0 && tx.countOf(cellsTable, nodeId) > limits.cells) refuse(text.sheet.tooLarge)
  }

  return {
    apply,
    finish,
    idAt,
    posOf,
    axis,
    /** What the change log shows: the structure changes and the A1 addresses of changed cells. */
    detail: () => ({ change: 'sheet', structure, cells: changed, cellCount: changedCount }) as const,
    /** Whether anything this batch wrote changed the row or column order. */
    structureChanged: () => structure.length > 0,
  }
}

export type SheetWriter = ReturnType<typeof sheetWriter>

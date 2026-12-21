import { z } from 'zod'
import type { WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { between, spread } from '../../core/positions'
import { text } from '../../core/text'
import { splitCell, stableJson } from './cell'
import { type Axis, encode, freshIds, moveBlock } from './layout'
import {
  calcTable,
  cellsTable,
  dimsTable,
  idsOf,
  layoutTable,
  mergesTable,
  notesTable,
  tabsTable,
  validationsTable,
} from './tables'
import { a1, type CellJson, columnName, type JsonObject, kindOf, type Range, scopeOf, type WireMutation } from './wire'

/** The most rows or columns one mutation may insert or delete. */
const maxStructure = 1000

const pos = z.number().int().min(0)
const RangeSchema = z.object({ startRow: pos, endRow: pos, startColumn: pos, endColumn: pos })
const TabIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, { message: text.sheet.badTabId })
const params = {
  range: z.object({ range: RangeSchema }),
  move: z.object({ sourceRange: RangeSchema, targetRange: RangeSchema }),
  rowCount: z.object({ rowCount: z.number().int().min(1).max(200_000) }),
  colCount: z.object({ columnCount: z.number().int().min(1).max(20_000) }),
  insertSheet: z.object({
    sheet: z.object({ id: TabIdSchema, name: z.string().min(1).max(100), rowCount: pos, columnCount: pos }),
  }),
  note: z.object({
    row: pos.optional(),
    col: pos.optional(),
    noteId: z.string().max(100).optional(),
    note: z.record(z.string(), z.unknown()).optional(),
  }),
  notePosition: z.object({
    noteId: z.string().max(100),
    newPosition: z.object({ row: pos, col: pos }),
    note: z.record(z.string(), z.unknown()).optional(),
  }),
  addRule: z.object({ rule: z.union([z.record(z.string(), z.unknown()), z.array(z.record(z.string(), z.unknown()))]) }),
  removeRule: z.object({ ruleId: z.union([z.string(), z.array(z.string())]) }),
  updateRule: z.object({
    ruleId: z.string(),
    payload: z.object({ type: z.number().int().min(0).max(3), payload: z.unknown() }),
  }),
}

const withoutPosition = ({ row: _r, col: _c, ...rest }: Record<string, unknown>) => rest

const parse = <T>(schema: z.ZodType<T>, value: unknown, id: string): T => {
  const r = schema.safeParse(value)
  return r.success ? r.data : fail.invalid([{ path: 'mutations', message: text.sheet.badReadback(id) }])
}

type IdRange = [startRow: number, endRow: number, startCol: number, endCol: number]
type AxisState = { ids: number[]; next: number; index: Map<number, number> | null }

/**
 * Turns captured Univer mutations into puts and dels on the sheet tables, inside the write's
 * transaction. Positions are resolved through the layout rows, which are depended on, so a batch
 * built on an older row order conflicts instead of landing on the wrong cells. Each mutation sees the
 * layout the previous one left (15-9 轉換層 1).
 */
export function sheetWriter(tx: WriteTx, nodeId: NodeId) {
  const axes = new Map<string, AxisState>()
  const changed: string[] = []
  let changedCount = 0
  const structure: string[] = []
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
      s = { ids: idsOf(row), next: row.next, index: null }
      axes.set(key, s)
    }
    return s
  }

  function setAxis(tab: string, ax: Axis, ids: number[], next: number) {
    const s = axis(tab, ax)
    s.ids = ids
    s.next = next
    s.index = null
    tx.put(layoutTable, { ...where(tab), axis: ax, ids: JSON.stringify(encode(ids)), next })
  }

  function idAt(tab: string, ax: Axis, p: number): number {
    const id = axis(tab, ax).ids[p]
    return id ?? fail.invalid([{ path: 'mutations', message: text.sheet.badPosition(ax, p) }])
  }

  function posOf(tab: string, ax: Axis, id: number): number | null {
    const s = axis(tab, ax)
    if (!s.index) s.index = new Map(s.ids.map((v, i) => [v, i]))
    return s.index.get(id) ?? null
  }

  const tabName = (tab: string) => tabRow(tab)?.name ?? tab

  function writeCell(tab: string, row: number, col: number, cell: CellJson | null) {
    const key = { ...where(tab), row_id: idAt(tab, 'row', row), col_id: idAt(tab, 'col', col) }
    const { tracked } = splitCell(cell)
    const existing = tx.get(cellsTable, key)
    if (tracked === null) {
      if (!existing) return
      tx.del(cellsTable, key)
    } else {
      const json = stableJson(tracked)
      if (existing?.cell === json) return
      tx.put(cellsTable, { ...key, cell: json })
    }
    changedCount += 1
    if (changed.length < 50) changed.push(`${tabName(tab)}!${a1(row, col)}`)
  }

  function writeDim(tab: string, ax: Axis, p: number, data: JsonObject | null) {
    const key = { ...where(tab), axis: ax, id: idAt(tab, ax, p) }
    const json = data === null ? null : stableJson(data)
    const existing = tx.get(dimsTable, key)
    if (json === null || json === '{}') {
      if (existing) tx.del(dimsTable, key)
    } else if (existing?.data !== json) tx.put(dimsTable, { ...key, data: json })
  }

  function reconcileMerges(tab: string, ranges: readonly Range[]) {
    const want = new Map<string, { row_id: number; col_id: number; end_row_id: number; end_col_id: number }>()
    for (const r of ranges) {
      const m = {
        row_id: idAt(tab, 'row', r.startRow),
        col_id: idAt(tab, 'col', r.startColumn),
        end_row_id: idAt(tab, 'row', r.endRow),
        end_col_id: idAt(tab, 'col', r.endColumn),
      }
      want.set(`${m.row_id}:${m.col_id}`, m)
    }
    for (const h of tx.list(mergesTable, where(tab))) {
      const k = `${h.row_id}:${h.col_id}`
      const w = want.get(k)
      if (!w) tx.del(mergesTable, h)
      else if (w.end_row_id !== h.end_row_id || w.end_col_id !== h.end_col_id)
        tx.put(mergesTable, { ...where(tab), ...w })
      want.delete(k)
    }
    for (const w of want.values()) tx.put(mergesTable, { ...where(tab), ...w })
  }

  function reconcileOrder(order: readonly string[]) {
    const tabs = tx.list(tabsTable, { node_id: nodeId }).sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : 0))
    const known = new Set(tabs.map((t) => t.tab_id))
    const wanted = order.filter((t) => known.has(t))
    if (wanted.length !== tabs.length) return
    if (wanted.every((t, i) => tabs[i]?.tab_id === t)) return
    const positions = spread(null, null, wanted.length)
    for (const [i, t] of wanted.entries()) {
      const row = tabs.find((x) => x.tab_id === t)
      if (row) tx.put(tabsTable, { ...row, pos: positions[i] ?? row.pos })
    }
  }

  /** Deletes everything stored on ids that left the layout: Univer does not send these (15-9 轉換層 2). */
  function dropIds(tab: string, ax: Axis, gone: readonly number[]) {
    const col = ax === 'row' ? 'row_id' : 'col_id'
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
    setAxis(tab, ax, [...s.ids.slice(0, at), ...freshIds(s.next, n), ...s.ids.slice(at)], s.next + n)
  }

  function removeAt(tab: string, ax: Axis, from: number, n: number) {
    const s = axis(tab, ax)
    if (n < 1 || n > maxStructure || from + n > s.ids.length || s.ids.length - n < 1) {
      fail.invalid([{ path: 'mutations', message: text.sheet.structureCount }])
    }
    const gone = s.ids.slice(from, from + n)
    setAxis(tab, ax, [...s.ids.slice(0, from), ...s.ids.slice(from + n)], s.next)
    dropIds(tab, ax, gone)
  }

  function resize(tab: string, ax: Axis, count: number) {
    const s = axis(tab, ax)
    if (count > s.ids.length)
      setAxis(tab, ax, [...s.ids, ...freshIds(s.next, count - s.ids.length)], s.next + count - s.ids.length)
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
    const { ranges, ...rest } = rule
    const uid = parse(z.string().min(1).max(100), rule.uid, 'rule')
    tx.put(validationsTable, {
      ...where(tab),
      rule_id: uid,
      rule: stableJson({ ...rest, ranges: idRanges(tab, ranges) }),
    })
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
        const current = JSON.parse(row.rule) as Record<string, unknown>
        // Univer's UpdateRuleType: 0 setting, 1 ranges, 2 options, 3 all.
        if (payload.type === 1) {
          tx.put(validationsTable, { ...row, rule: stableJson({ ...current, ranges: idRanges(tab, payload.payload) }) })
          return
        }
        const patch = parse(z.record(z.string(), z.unknown()), payload.payload, m.id)
        const { ranges, ...rest } = patch
        const next =
          payload.type === 3 ? { ...current, ...rest, ranges: idRanges(tab, ranges) } : { ...current, ...rest }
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
    if (p.row === undefined || p.col === undefined || !p.note) {
      return fail.invalid([{ path: 'mutations', message: text.sheet.badReadback(m.id) }])
    }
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
        structure.push(text.sheet.describe.insertRows(tabName(tab), range.startRow, range.endRow - range.startRow + 1))
        return
      }
      case 'sheet.mutation.insert-col': {
        const { range } = parse(params.range, m.params, m.id)
        insertAt(tab, 'col', range.startColumn, range.endColumn - range.startColumn + 1)
        structure.push(
          text.sheet.describe.insertCols(
            tabName(tab),
            columnName(range.startColumn),
            range.endColumn - range.startColumn + 1,
          ),
        )
        return
      }
      case 'sheet.mutation.remove-rows': {
        const { range } = parse(params.range, m.params, m.id)
        removeAt(tab, 'row', range.startRow, range.endRow - range.startRow + 1)
        structure.push(text.sheet.describe.removeRows(tabName(tab), range.startRow, range.endRow - range.startRow + 1))
        return
      }
      case 'sheet.mutation.remove-col': {
        const { range } = parse(params.range, m.params, m.id)
        removeAt(tab, 'col', range.startColumn, range.endColumn - range.startColumn + 1)
        structure.push(
          text.sheet.describe.removeCols(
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
        if (from + count > st.ids.length || to > st.ids.length)
          fail.invalid([{ path: 'mutations', message: text.sheet.structureCount }])
        setAxis(tab, ax, moveBlock(st.ids, from, count, to), st.next)
        structure.push(text.sheet.describe.move(tabName(tab)))
        return
      }
      case 'sheet.mutation.set-worksheet-row-count':
        return resize(tab, 'row', parse(params.rowCount, m.params, m.id).rowCount)
      default:
        return resize(tab, 'col', parse(params.colCount, m.params, m.id).columnCount)
    }
  }

  function tabs(m: WireMutation, tab: string) {
    if (m.id === 'sheet.mutation.insert-sheet') {
      const { sheet } = parse(params.insertSheet, m.params, m.id)
      if (tabRow(sheet.id)) fail.invalid([{ path: 'mutations', message: text.sheet.tabExists }])
      const rows = Math.max(1, sheet.rowCount)
      const cols = Math.max(1, sheet.columnCount)
      const last = tx
        .list(tabsTable, { node_id: nodeId })
        .reduce<string | null>((a, t) => (a === null || t.pos > a ? t.pos : a), null)
      tx.put(tabsTable, {
        ...where(sheet.id),
        name: m.tab?.name ?? sheet.name,
        pos: between(last, null),
        settings: stableJson(m.tab?.settings ?? {}),
      })
      for (const [ax, n] of [
        ['row', rows],
        ['col', cols],
      ] as const) {
        tx.put(layoutTable, { ...where(sheet.id), axis: ax, ids: JSON.stringify(encode(freshIds(1, n))), next: n + 1 })
      }
      structure.push(text.sheet.describe.addTab(sheet.name))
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
        tx.del(layoutTable, { ...where(tab), axis: ax })
      }
      tx.del(tabsTable, row)
      structure.push(text.sheet.describe.removeTab(row.name))
    }
  }

  /** The readback a mutation brings must cover exactly the scope its params name. */
  function checkReadback(m: WireMutation) {
    const scope = scopeOf(m.id, m.params)
    if (scope.whole || !m.cells) return
    const want = new Set((scope.cells ?? []).map(([t, r, c]) => `${t}\u0000${r}\u0000${c}`))
    if (m.cells.length !== want.size || m.cells.some(([t, r, c]) => !want.has(`${t}\u0000${r}\u0000${c}`))) {
      fail.invalid([{ path: 'mutations', message: text.sheet.badReadback(m.id) }])
    }
    const rows = new Set(scope.rows ?? [])
    const cols = new Set(scope.cols ?? [])
    if (m.rows?.some(([r]) => !rows.has(r)) || m.cols?.some(([c]) => !cols.has(c))) {
      fail.invalid([{ path: 'mutations', message: text.sheet.badReadback(m.id) }])
    }
  }

  function apply(m: WireMutation) {
    const kind = kindOf(m.id)
    if (kind === null) return fail.invalid([{ path: 'mutations', message: text.sheet.unknownMutation(m.id) }])
    if (kind === 'ignore') return
    checkReadback(m)
    const scope = scopeOf(m.id, m.params)
    const tab = scope.tab
    if (kind === 'tabs') tabs(m, tab)
    else requireTab(tab)
    if (kind === 'structure') structural(m, tab)
    if (kind === 'note') note(m, tab)
    if (kind === 'validation') validation(m, tab)
    const live = tabRow(tab)
    for (const [t, r, c, cell] of m.cells ?? []) writeCell(t, r, c, cell)
    if (live) {
      for (const [r, d] of m.rows ?? []) writeDim(tab, 'row', r, d)
      for (const [c, d] of m.cols ?? []) writeDim(tab, 'col', c, d)
      if (m.merges) reconcileMerges(tab, m.merges)
      if (m.tab) tx.put(tabsTable, { ...live, name: m.tab.name, settings: stableJson(m.tab.settings) })
    }
    if (m.order) reconcileOrder(m.order)
  }

  return {
    apply,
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

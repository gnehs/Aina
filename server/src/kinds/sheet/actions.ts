/**
 * The spreadsheet's actions. The browser loads a workbook and sends Univer's mutations (sheet.apply);
 * agents read and write A1 ranges (read_sheet, edit_sheet, edit_sheet_structure), which the server
 * turns into the same mutations with its own headless Univer, so both paths share one translation.
 */
import { defineAction, type ReadView, type WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import { idPrefix, type NodeId, type Rev } from '../../core/ids'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { parseLine, parseRange, type Rect, rectA1 } from './a1'
import { sheetWriter } from './apply'
import { CellSchema, DimSchema, JsonObjectSchema, SettingsSchema } from './cell'
import { openEngine } from './engine'
import { loadSheet, type SheetModel, type TabModel, toWorkbook, writeCalc } from './snapshot'
import { calcStateTable } from './tables'
import { a1, type CellJson, columnName, type WireMutation } from './wire'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const target = { projectId: ProjectIdSchema, nodeId: NodeIdSchema }

const pos = z.number().int().min(0).max(1_000_000)
const RangeSchema = z.strictObject({ startRow: pos, endRow: pos, startColumn: pos, endColumn: pos })
const MutationSchema = z.strictObject({
  id: z.string().min(1).max(120),
  params: JsonObjectSchema,
  cells: z
    .array(z.tuple([z.string().max(64), pos, pos, CellSchema.nullable()]))
    .max(250_000)
    .optional(),
  rows: z
    .array(z.tuple([pos, DimSchema.nullable()]))
    .max(200_000)
    .optional(),
  cols: z
    .array(z.tuple([pos, DimSchema.nullable()]))
    .max(20_000)
    .optional(),
  merges: z.array(RangeSchema).max(20_000).optional(),
  tab: z.strictObject({ name: z.string().min(1).max(100), settings: SettingsSchema }).optional(),
  order: z.array(z.string().max(64)).max(200).optional(),
}) as z.ZodType<WireMutation>

/** Applies a batch and records what the log should show. Shared by the browser path and agent writes. */
function applyBatch(tx: WriteTx, nodeId: NodeId, mutations: readonly WireMutation[]) {
  if (tx.node(nodeId).kind !== 'sheet') fail.invalid([{ path: 'nodeId', message: text.sheet.notSheet }])
  const w = sheetWriter(tx, nodeId)
  for (const m of mutations) w.apply(m)
  tx.detail(w.detail())
  return w
}

export const loadWorkbook = defineAction({
  name: 'sheet.load',
  summary: text.sheet.actions.load,
  mcp: null,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object(target),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run(view, input) {
    const basis = view.basis()
    const model = loadSheet(view, input.nodeId)
    return { basis, version: model.changedAt, workbook: toWorkbook(model) }
  },
})

export const sheetVersion = defineAction({
  name: 'sheet.version',
  summary: text.sheet.actions.version,
  mcp: null,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object(target),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run: (view, input) => ({ version: view.changedAt(input.nodeId) }),
})

export const applyMutations = defineAction({
  name: 'sheet.apply',
  summary: text.sheet.actions.apply,
  mcp: null,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, basis: BasisSchema, mutations: z.array(MutationSchema).min(1).max(500) }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    mutations: [
      {
        id: 'sheet.mutation.set-range-values',
        params: { subUnitId: 'sheet1', cellValue: { 0: { 0: { v: 1 } } } },
        cells: [['sheet1', 0, 0, { v: 1, t: 2 }]],
      },
    ],
  },
  run(tx, input) {
    const before = tx.changedAt(input.nodeId)
    applyBatch(tx, input.nodeId, input.mutations)
    // Nothing else changed this node since the caller's basis, so its view plus this write is current.
    return { rev: tx.rev, current: before <= input.basis }
  },
})

function pickTab(model: SheetModel, name: string | undefined): TabModel {
  const tab = name === undefined ? model.tabs[0] : model.tabs.find((t) => t.name === name)
  if (!tab) {
    return fail.invalid([
      { path: 'tab', message: text.sheet.noTab(name ?? '', model.tabs.map((t) => `「${t.name}」`).join('、')) },
    ])
  }
  return tab
}

function rectIn(tab: TabModel, range: string, path = 'range'): Rect {
  const r = parseRange(range) ?? fail.invalid([{ path, message: text.sheet.badRange(range) }])
  if (r.r1 >= tab.rows.length || r.c1 >= tab.cols.length) {
    fail.invalid([{ path, message: text.sheet.outOfRange(range, tab.rows.length, columnName(tab.cols.length - 1)) }])
  }
  return r
}

/** The used part of a tab: from A1 to the last row and column that hold a value. */
function usedRange(tab: TabModel): string | null {
  let r = -1
  let c = -1
  for (const k of tab.cells.keys()) {
    const [row, col] = k.split(',').map(Number) as [number, number]
    r = Math.max(r, row)
    c = Math.max(c, col)
  }
  return r < 0 ? null : rectA1({ r0: 0, c0: 0, r1: r, c1: c })
}

const textOf = (cell: CellJson | undefined): string | number | boolean | null => {
  if (!cell) return null
  if (cell.v !== undefined && cell.v !== null && typeof cell.v !== 'object') return cell.v
  const body = cell.p && typeof cell.p === 'object' && !Array.isArray(cell.p) ? cell.p.body : null
  const stream = body && typeof body === 'object' && !Array.isArray(body) ? body.dataStream : null
  return typeof stream === 'string' ? stream.replace(/\r\n$/, '').replace(/\r/g, '\n') : null
}

const overlaps = (a: Rect, b: { startRow: number; endRow: number; startColumn: number; endColumn: number }) =>
  a.r0 <= b.endRow && b.startRow <= a.r1 && a.c0 <= b.endColumn && b.startColumn <= a.c1

/** Values of formula cells computed now, for a model whose stored results are older than its content. */
async function freshValues(model: SheetModel): Promise<SheetModel> {
  if (model.calcFresh) return model
  const engine = openEngine(toWorkbook(model))
  try {
    const calc = await engine.recalc()
    for (const t of model.tabs) {
      for (const [r, c, value] of calc.get(t.id) ?? []) {
        const k = `${r},${c}`
        const cell = t.cells.get(k)
        if (cell) t.cells.set(k, { ...cell, v: value?.v ?? null, t: value?.t ?? null })
      }
    }
    return model
  } finally {
    engine.dispose()
  }
}

function describeRange(tab: TabModel, rect: Rect) {
  const rows = rect.r1 - rect.r0 + 1
  const cols = rect.c1 - rect.c0 + 1
  const grid = <T>(f: (cell: CellJson | undefined, r: number, c: number) => T) =>
    Array.from({ length: rows }, (_, i) =>
      Array.from({ length: cols }, (_, j) =>
        f(tab.cells.get(`${rect.r0 + i},${rect.c0 + j}`), rect.r0 + i, rect.c0 + j),
      ),
    )
  const formulas = grid((cell) => (typeof cell?.f === 'string' ? cell.f : null))
  const styles: Record<string, { background?: string; color?: string; bold?: true }> = {}
  for (const [k, cell] of tab.cells) {
    const [r, c] = k.split(',').map(Number) as [number, number]
    if (r < rect.r0 || r > rect.r1 || c < rect.c0 || c > rect.c1) continue
    const s = cell.s && typeof cell.s === 'object' && !Array.isArray(cell.s) ? cell.s : null
    if (!s) continue
    const rgb = (v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { rgb?: unknown }).rgb === 'string'
        ? (v as { rgb: string }).rgb
        : undefined
    const look = { background: rgb(s.bg), color: rgb(s.cl), ...(s.bl === 1 ? { bold: true as const } : {}) }
    const clean = Object.fromEntries(Object.entries(look).filter(([, v]) => v !== undefined))
    if (Object.keys(clean).length) styles[a1(r, c)] = clean
  }
  const freeze =
    tab.settings.freeze && typeof tab.settings.freeze === 'object' && !Array.isArray(tab.settings.freeze)
      ? tab.settings.freeze
      : null
  const headerRow = Math.max(0, (typeof freeze?.ySplit === 'number' ? freeze.ySplit : 1) - 1)
  const headerCol = Math.max(0, (typeof freeze?.xSplit === 'number' ? freeze.xSplit : 1) - 1)
  return {
    tab: tab.name,
    range: rectA1(rect),
    values: grid((cell) => textOf(cell)),
    ...(formulas.some((row) => row.some((f) => f !== null)) ? { formulas } : {}),
    columnHeaders: Array.from({ length: cols }, (_, j) => textOf(tab.cells.get(`${headerRow},${rect.c0 + j}`))),
    rowHeaders: Array.from({ length: rows }, (_, i) => textOf(tab.cells.get(`${rect.r0 + i},${headerCol}`))),
    merges: tab.merges
      .filter((m) => overlaps(rect, m))
      .map((m) => rectA1({ r0: m.startRow, c0: m.startColumn, r1: m.endRow, c1: m.endColumn })),
    notes: tab.notes
      .filter((n) => overlaps(rect, { startRow: n.row, endRow: n.row, startColumn: n.col, endColumn: n.col }))
      .map((n) => ({ cell: a1(n.row, n.col), text: typeof n.note.note === 'string' ? n.note.note : '' })),
    styles,
    validations: tab.rules.flatMap((rule) => {
      const ranges = (Array.isArray(rule.ranges) ? rule.ranges : []) as {
        startRow: number
        endRow: number
        startColumn: number
        endColumn: number
      }[]
      const hit = ranges.filter((g) => overlaps(rect, g))
      if (!hit.length) return []
      return [
        {
          ranges: hit.map((g) => rectA1({ r0: g.startRow, c0: g.startColumn, r1: g.endRow, c1: g.endColumn })),
          type: rule.type ?? null,
          values: rule.formula1 ?? null,
        },
      ]
    }),
  }
}

export const readSheet = defineAction({
  name: 'sheet.read',
  summary: text.sheet.actions.read,
  mcp: { tool: 'read_sheet' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
  mutates: false,
  input: z.object({
    ...target,
    tab: z.string().min(1).max(100).optional(),
    range: z.string().min(2).max(40).optional(),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode, tab: '工作表1', range: 'A1:D10' },
  async run(ctx, input) {
    const basis = ctx.view.basis()
    const model = loadSheet(ctx.view, input.nodeId)
    if (input.range === undefined) {
      return {
        basis,
        tabs: model.tabs.map((t) => ({
          name: t.name,
          rows: t.rows.length,
          columns: t.cols.length,
          used: usedRange(t),
          frozen: t.settings.freeze ?? null,
          merges: t.merges.length,
        })),
      }
    }
    const tab = pickTab(model, input.tab)
    const rect = rectIn(tab, input.range)
    await freshValues(model)
    return { basis, ...describeRange(tab, rect) }
  },
})

const ValueSchema = z.union([z.string().max(50_000), z.number(), z.boolean(), z.null()])

type Prepared = {
  readonly mutations: WireMutation[]
  readonly calc: Map<string, [number, number, CellJson | null][]>
  /** The clock when the sheet was read for the formula engine. */
  readonly readAt: Rev
  readonly tab: string
  readonly rect: Rect | null
}

/** Records one agent edit on the server's Univer and recomputes every formula. */
async function prepareEdit(
  view: ReadView,
  nodeId: NodeId,
  tabName: string | undefined,
  act: (engine: ReturnType<typeof openEngine>, tab: TabModel) => Promise<Rect | null>,
): Promise<Prepared> {
  const readAt = view.basis()
  const model = loadSheet(view, nodeId, { calc: false })
  const tab = pickTab(model, tabName)
  const engine = openEngine(toWorkbook(model))
  try {
    let rect: Rect | null = null
    const mutations = await engine.record(async () => {
      rect = await act(engine, tab)
    })
    const calc = await engine.recalc()
    return { mutations, calc, readAt, tab: tab.id, rect }
  } finally {
    engine.dispose()
  }
}

/** Writes the prepared batch and its formula results, and stamps the results' version. */
function commitEdit(tx: WriteTx, nodeId: NodeId, p: Prepared) {
  const othersSince = tx.changedAt(nodeId) > p.readAt
  const w = applyBatch(tx, nodeId, p.mutations)
  const values: [string, number, number, CellJson | null][] = []
  for (const [tab, list] of p.calc) {
    for (const [r, c, v] of list) values.push([tab, w.idAt(tab, 'row', r), w.idAt(tab, 'col', c), v])
  }
  writeCalc(tx, nodeId, values)
  // Results computed on a state that someone else has since moved past stay marked stale.
  tx.put(calcStateTable, { node_id: nodeId, rev: othersSince ? p.readAt : tx.rev })
  return w.detail()
}

const writeTarget = { ...target, basis: BasisSchema, tab: z.string().min(1).max(100).optional() }

export const editSheet = defineAction({
  name: 'sheet.edit_range',
  summary: text.sheet.actions.edit,
  mcp: { tool: 'edit_sheet' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...writeTarget,
    range: z.string().min(2).max(40),
    values: z.array(z.array(ValueSchema).min(1).max(200)).min(1).max(1000),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    tab: '工作表1',
    range: 'B2:C2',
    values: [['住宿', '=SUM(D2:D9)']],
  },
  async prepare(view, input) {
    return prepareEdit(view, input.nodeId, input.tab, async (engine, tab) => {
      const rect = rectIn(tab, input.range)
      const rows = rect.r1 - rect.r0 + 1
      const cols = rect.c1 - rect.c0 + 1
      if (input.values.length !== rows || input.values.some((r) => r.length !== cols)) {
        fail.invalid([{ path: 'values', message: text.sheet.valuesShape(rows, cols) }])
      }
      const cells = input.values.map((row) =>
        row.map((v) =>
          typeof v === 'string' && v.startsWith('=') && v.length > 1
            ? { f: v, v: null, p: null, si: null }
            : { v, f: null, p: null, si: null },
        ),
      )
      const sheet = engine.book.getSheetBySheetId(tab.id)
      await sheet?.getRange(rect.r0, rect.c0, rows, cols).setValues(cells as never)
      return rect
    })
  },
  run(tx, input, prepared) {
    const detail = commitEdit(tx, input.nodeId, prepared)
    const rect = prepared.rect
    const values = new Map<string, CellJson | null>()
    for (const [r, c, v] of prepared.calc.get(prepared.tab) ?? []) values.set(`${r},${c}`, v)
    return {
      changed: detail.cells,
      recomputed: [...prepared.calc.values()].reduce((n, l) => n + l.length, 0),
      values:
        rect === null
          ? []
          : input.values.map((row, i) =>
              row.map((v, j) => {
                const computed = values.get(`${rect.r0 + i},${rect.c0 + j}`)
                return computed === undefined ? v : (computed?.v ?? null)
              }),
            ),
    }
  },
})

export const editStructure = defineAction({
  name: 'sheet.edit_structure',
  summary: text.sheet.actions.structure,
  mcp: { tool: 'edit_sheet_structure' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...writeTarget,
    op: z.enum(['insert', 'delete']),
    at: z.string().min(1).max(8),
    count: z.number().int().min(1).max(1000).optional(),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    tab: '工作表1',
    op: 'insert',
    at: '5',
    count: 1,
  },
  async prepare(view, input) {
    return prepareEdit(view, input.nodeId, input.tab, async (engine, tab) => {
      const line = parseLine(input.at) ?? fail.invalid([{ path: 'at', message: text.sheet.badLine(input.at) }])
      const n = input.count ?? 1
      const length = line.axis === 'row' ? tab.rows.length : tab.cols.length
      const limit = input.op === 'insert' ? length : length - n
      if (line.at > limit || (input.op === 'delete' && line.at + n > length)) {
        fail.invalid([{ path: 'at', message: text.sheet.structureCount }])
      }
      const sheet = engine.book.getSheetBySheetId(tab.id)
      if (!sheet) return null
      if (line.axis === 'row') {
        if (input.op === 'insert') await sheet.insertRowsBefore(line.at, n)
        else await sheet.deleteRows(line.at, n)
      } else if (input.op === 'insert') await sheet.insertColumnsBefore(line.at, n)
      else await sheet.deleteColumns(line.at, n)
      return null
    })
  },
  run(tx, input, prepared) {
    const detail = commitEdit(tx, input.nodeId, prepared)
    return { changed: detail.structure, formulasRewritten: detail.cellCount }
  },
})

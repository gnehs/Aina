/**
 * The spreadsheet's actions. The browser loads a workbook and sends Univer's mutations (sheet.apply);
 * agents read and write A1 ranges (read_sheet, edit_sheet, edit_sheet_structure), which the server
 * turns into the same mutations with its own headless Univer, so both paths share one translation.
 */
import { defineAction, type ReadView, type WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import { idPrefix, type NodeId, type Rev, type UserId } from '../../core/ids'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { parseLine, parseRange, type Rect, rectA1 } from './a1'
import { sheetWriter } from './apply'
import { type Calculation, fillValues, runEdit } from './calc'
import { CellSchema, DimSchema, JsonObjectSchema, SettingsSchema } from './cell'
import type { Computed, Edit } from './engine-child'
import { loadSheet, type SheetModel, type TabModel, toWorkbook, writeCalc } from './snapshot'
import { calcStateTable, screensTable } from './tables'
import { a1, type CellJson, columnName, limits, type WireMutation } from './wire'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const target = { projectId: ProjectIdSchema, nodeId: NodeIdSchema }

const pos = z.number().int().min(0).max(limits.rows)
const RangeSchema = z.strictObject({ startRow: pos, endRow: pos, startColumn: pos, endColumn: pos })
const MutationSchema = z.strictObject({
  id: z.string().min(1).max(120),
  params: JsonObjectSchema,
  cells: z
    .array(z.tuple([z.string().max(64), pos, pos, CellSchema.nullable()]))
    .max(limits.touchedCells)
    .optional(),
  rows: z
    .array(z.tuple([pos, DimSchema.nullable()]))
    .max(limits.rows)
    .optional(),
  cols: z
    .array(z.tuple([pos, DimSchema.nullable()]))
    .max(limits.columns)
    .optional(),
  merges: z.array(RangeSchema).max(limits.mergesPerTab).optional(),
  tab: z.strictObject({ name: z.string().min(1).max(100), settings: SettingsSchema }).optional(),
  order: z.array(z.string().max(64)).max(limits.tabs).optional(),
}) as z.ZodType<WireMutation>

const MutationsSchema = z
  .array(MutationSchema)
  .min(1)
  .max(limits.mutations)
  .refine((ms) => ms.reduce((n, m) => n + (m.cells?.length ?? 0), 0) <= limits.touchedCells, {
    message: text.sheet.tooMuchAtOnce,
  })

/** Applies a batch and records what the log should show. Shared by the browser path and agent writes. */
function applyBatch(tx: WriteTx, nodeId: NodeId, mutations: readonly WireMutation[], basis: Rev) {
  if (tx.node(nodeId).kind !== 'sheet') fail.invalid([{ path: 'nodeId', message: text.sheet.notSheet }])
  const w = sheetWriter(tx, nodeId, basis)
  for (const m of mutations) w.apply(m)
  w.finish()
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

const keptScreens = 200

/** A screen that was closed never sends again; only the ones that wrote most recently are kept. */
function forgetScreens(tx: WriteTx, nodeId: NodeId) {
  const screens = tx.list(screensTable, { node_id: nodeId })
  if (screens.length <= keptScreens) return
  for (const s of screens.sort((a, b) => b.rev - a.rev).slice(keptScreens)) tx.del(screensTable, s)
}

export const applyMutations = defineAction({
  name: 'sheet.apply',
  summary: text.sheet.actions.apply,
  mcp: null,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    basis: BasisSchema,
    /**
     * Versions this screen wrote itself after its basis. A row last changed by one of them is what the
     * screen shows: that write passed the same check, so nobody else's change lies under it.
     */
    own: z.array(BasisSchema).max(10_000).optional(),
    /** Which screen sends this, and its how-many-eth batch: a batch sent again is written once. */
    screen: z.strictObject({ id: z.uuid(), batch: z.number().int().min(1) }).optional(),
    mutations: MutationsSchema,
  }),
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
    const { nodeId, basis, own = [], screen } = input
    const before = tx.changedAt(nodeId)
    const last = screen ? tx.get(screensTable, { node_id: nodeId, screen: screen.id }) : null
    if (screen && last && last.batch >= screen.batch) {
      return { rev: last.rev, current: last.current === 1 && before === last.rev }
    }
    tx.ownRevs(own)
    applyBatch(tx, nodeId, input.mutations, basis)
    // A batch that changes nothing leaves the clock where it was.
    const rev = tx.changed() ? tx.rev : before
    // Nobody else wrote this node since the caller's basis, so its view plus this write is current.
    const current = before <= basis
    if (screen) {
      tx.put(screensTable, {
        node_id: nodeId,
        screen: screen.id,
        batch: screen.batch,
        rev,
        current: current ? 1 : 0,
      })
      if (!last) forgetScreens(tx, nodeId)
    }
    return { rev, current }
  },
})

function pickTab(model: SheetModel, name: string | undefined): TabModel {
  const tab = name === undefined ? model.tabs[0] : model.tabs.find((t) => t.name === name)
  if (!tab) {
    return fail.invalid([
      {
        path: 'tab',
        message: text.sheet.noTab(
          name ?? '',
          model.tabs.map((t) => t.name),
        ),
      },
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

/** Formula cells inside the rectangle, as A1. */
function formulasIn(tab: TabModel, rect: Rect, test: (cell: CellJson) => boolean = () => true): string[] {
  const out: string[] = []
  for (let r = rect.r0; r <= rect.r1; r++)
    for (let c = rect.c0; c <= rect.c1; c++) {
      const cell = tab.cells.get(`${r},${c}`)
      if (cell && (typeof cell.f === 'string' || typeof cell.si === 'string') && test(cell)) out.push(a1(r, c))
    }
  return out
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
  app: true,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({
    ...target,
    tab: z.string().min(1).max(100).optional(),
    range: z.string().min(2).max(40).optional(),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode, tab: text.examples.tab, range: 'A1:D10' },
  async run(view, input, { payer }) {
    const basis = view.basis()
    const model = loadSheet(view, input.nodeId)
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
    const cells = (rect.r1 - rect.r0 + 1) * (rect.c1 - rect.c0 + 1)
    if (cells > limits.readCells) fail.invalid([{ path: 'range', message: text.sheet.readTooMuch(cells) }])
    if (!formulasIn(tab, rect).length) return { basis, ...describeRange(tab, rect) }
    const calculation = await fillValues(model, payer)
    return {
      basis,
      ...describeRange(tab, rect),
      ...(calculation
        ? { calculation: { ...calculation, unknown: formulasIn(tab, rect, (c) => c.v === undefined) } }
        : {}),
    }
  },
})

const ValueSchema = z.union([z.string().max(50_000), z.number(), z.boolean(), z.null()])

type Prepared = {
  readonly mutations: readonly WireMutation[]
  /** Every formula's value after the edit, or null when `calculation` says they could not be computed. */
  readonly computed: Computed | null
  readonly calculation: Calculation | null
  /** The clock when the sheet was read for the formula engine. */
  readonly readAt: Rev
  readonly tab: string
  readonly rect: Rect | null
}

/** Records one agent edit on the server's Univer and recomputes every formula, both in the isolate. */
async function prepareEdit(
  view: ReadView,
  nodeId: NodeId,
  tabName: string | undefined,
  owner: UserId,
  plan: (tab: TabModel) => Edit,
): Promise<Prepared> {
  const readAt = view.basis()
  const model = loadSheet(view, nodeId, { calc: false })
  const tab = pickTab(model, tabName)
  const edit = plan(tab)
  const r = await runEdit(model, tab.id, edit, owner)
  if (!r.ok) {
    if (r.why === 'unconfined') return fail.notAllowed(text.isolate.off)
    return fail.notAllowed(r.why === 'busy' ? text.sheet.calc.busyEdit : text.sheet.calc.editFailed)
  }
  return { ...r, readAt, tab: tab.id, rect: edit.kind === 'values' ? edit.rect : null }
}

/** Writes the prepared batch and its formula results, and stamps the version the results belong to. */
function commitEdit(tx: WriteTx, nodeId: NodeId, basis: Rev, p: Prepared) {
  const before = tx.changedAt(nodeId)
  const w = applyBatch(tx, nodeId, p.mutations, basis)
  if (p.computed === null) {
    // What is stored for these cells belongs to the formulas they held before.
    if (p.rect)
      writeCalc(
        tx,
        nodeId,
        cellsOf(p.rect).map(([r, c]) => [p.tab, w.idAt(p.tab, 'row', r), w.idAt(p.tab, 'col', c), null]),
      )
  } else if (before <= p.readAt) {
    // Otherwise someone wrote while the formulas ran, so the results belong to no version that exists.
    writeCalc(
      tx,
      nodeId,
      p.computed.flatMap(([tab, list]) =>
        list.map(([r, c, v]) => [tab, w.idAt(tab, 'row', r), w.idAt(tab, 'col', c), v] as const),
      ),
    )
    tx.put(calcStateTable, { node_id: nodeId, rev: tx.changed() ? tx.rev : before })
  }
  return w.detail()
}

const cellsOf = (rect: Rect): [number, number][] => {
  const out: [number, number][] = []
  for (let r = rect.r0; r <= rect.r1; r++) for (let c = rect.c0; c <= rect.c1; c++) out.push([r, c])
  return out
}

const writeTarget = { ...target, basis: BasisSchema, tab: z.string().min(1).max(100).optional() }

export const editSheet = defineAction({
  name: 'sheet.edit_range',
  summary: text.sheet.actions.edit,
  mcp: { tool: 'edit_sheet' },
  app: true,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...writeTarget,
    range: z.string().min(2).max(40),
    values: z.array(z.array(ValueSchema).min(1).max(200)).min(1).max(1000),
    /** As in sheet.apply: what an app wrote itself after its basis does not stand in its own way. */
    own: z.array(BasisSchema).max(1000).optional().describe(text.sheet.own),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    tab: text.examples.tab,
    range: 'B2:C2',
    values: [[text.examples.lodging, '=SUM(D2:D9)']],
  },
  prepare(view, input, { principal }) {
    return prepareEdit(view, input.nodeId, input.tab, principal, (tab) => {
      const rect = rectIn(tab, input.range)
      const rows = rect.r1 - rect.r0 + 1
      const cols = rect.c1 - rect.c0 + 1
      if (input.values.length !== rows || input.values.some((r) => r.length !== cols)) {
        fail.invalid([{ path: 'values', message: text.sheet.valuesShape(rows, cols) }])
      }
      const values = input.values.map((row) =>
        row.map((v) => {
          if (typeof v !== 'string' || !v.startsWith('=') || v.length === 1) return { v }
          if (v.length > limits.formulaLength) fail.invalid([{ path: 'values', message: text.sheet.cellTooLarge }])
          return { f: v }
        }),
      )
      return { kind: 'values', rect, values }
    })
  },
  run(tx, input, prepared) {
    tx.ownRevs(input.own ?? [])
    const detail = commitEdit(tx, input.nodeId, input.basis, prepared)
    const rect = prepared.rect
    const values = new Map<string, CellJson | null>()
    const own = prepared.computed?.find(([tab]) => tab === prepared.tab)
    for (const [r, c, v] of own?.[1] ?? []) values.set(`${r},${c}`, v)
    return {
      changed: detail.cells,
      recomputed: prepared.computed?.reduce((n, [, list]) => n + list.length, 0) ?? 0,
      ...(prepared.calculation ? { calculation: prepared.calculation } : {}),
      values:
        rect === null
          ? []
          : input.values.map((row, i) =>
              row.map((v, j) => {
                if (prepared.computed === null && typeof v === 'string' && v.startsWith('=')) return null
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
    tab: text.examples.tab,
    op: 'insert',
    at: '5',
    count: 1,
  },
  prepare(view, input, { principal }) {
    return prepareEdit(view, input.nodeId, input.tab, principal, (tab) => {
      const line = parseLine(input.at) ?? fail.invalid([{ path: 'at', message: text.sheet.badLine(input.at) }])
      const count = input.count ?? 1
      const length = line.axis === 'row' ? tab.rows.length : tab.cols.length
      if (line.at > length || (input.op === 'delete' && (line.at + count > length || count === length))) {
        fail.invalid([{ path: 'at', message: text.sheet.structureCount }])
      }
      return { kind: input.op, axis: line.axis, at: line.at, count }
    })
  },
  run(tx, input, prepared) {
    const detail = commitEdit(tx, input.nodeId, input.basis, prepared)
    return {
      changed: detail.structure,
      formulasRewritten: detail.cellCount,
      ...(prepared.calculation ? { calculation: prepared.calculation } : {}),
    }
  },
})

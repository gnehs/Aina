/**
 * Formula results outside the browser. Everything that runs a formula goes through the isolate, and what
 * it computed for one version of a sheet is kept, so readers of that version do not compute it again.
 */
import { join } from 'node:path'
import type { NodeId, UserId } from '../../core/ids'
import { text } from '../../core/text'
import { type FailureReason, isolate } from '../../isolate/pool'
import type { Computed, Edit, jobs } from './engine-child'
import { type SheetModel, toWorkbook } from './snapshot'
import type { CellJson, WireMutation } from './wire'

const engine = isolate<typeof jobs>({ entry: join(import.meta.dir, 'engine-child.ts'), timeoutMs: 8_000 })

/** Why the values shown may be old. Absent when they are current. */
export type Calculation = { readonly status: FailureReason; readonly message: string }
export const calculationFailed = (why: FailureReason): Calculation => ({
  status: why,
  message: why === 'unconfined' ? text.isolate.off : why === 'busy' ? text.sheet.calc.busy : text.sheet.calc.failed,
})

/** Every formula of a workbook that is not stored yet, computed once and not kept. */
export async function computeOnce(
  model: Pick<SheetModel, 'nodeId' | 'tabs'>,
  owner: UserId,
): Promise<Computed | FailureReason> {
  const r = await engine.run('recalc', owner, toWorkbook(model))
  return r.ok ? r.value : r.why
}

/** How long a sheet that could not be calculated is left alone before the same version is tried again. */
const retryAfterMs = 10 * 60_000
/** Formula results kept over all sheets; the sheets read longest ago go first. */
const maxKept = 500_000

type Kept = {
  readonly version: number
  /** By `tab, row id, column id`, so results also fit a later version whose rows moved. */
  readonly values: ReadonlyMap<string, CellJson | null>
  readonly failed: { readonly why: FailureReason; readonly at: number } | null
}
const kept = new Map<NodeId, Kept>()
const inFlight = new Map<string, Promise<Kept | FailureReason>>()

const keyOf = (tab: string, rowId: number | undefined, colId: number | undefined) =>
  `${tab}\u0000${rowId}\u0000${colId}`

function keep(nodeId: NodeId, entry: Kept) {
  if ((kept.get(nodeId)?.version ?? 0) > entry.version) return
  kept.delete(nodeId)
  kept.set(nodeId, entry)
  let total = [...kept.values()].reduce((n, k) => n + k.values.size, 0)
  for (const [id, k] of kept) {
    if (total <= maxKept || id === nodeId) break
    kept.delete(id)
    total -= k.values.size
  }
}

async function calculate(model: SheetModel, owner: string): Promise<Kept | FailureReason> {
  const r = await engine.run('recalc', owner, toWorkbook(model))
  if (r.ok) {
    const values = new Map<string, CellJson | null>()
    const tabs = new Map(model.tabs.map((t) => [t.id, t]))
    for (const [id, cells] of r.value) {
      const tab = tabs.get(id)
      for (const [row, col, value] of cells) values.set(keyOf(id, tab?.rows[row], tab?.cols[col]), value)
    }
    const entry = { version: model.changedAt, values, failed: null }
    keep(model.nodeId, entry)
    return entry
  }
  // Waiting for a turn says nothing about this sheet; the next reader may have more luck.
  if (r.why === 'busy') return r.why
  const last = kept.get(model.nodeId)
  // The model already carries the results stored with the sheet; keep whichever are newer.
  const values = last && last.version > model.calcRev ? last.values : new Map<string, CellJson | null>()
  const entry = { version: model.changedAt, values, failed: { why: r.why, at: Date.now() } }
  keep(model.nodeId, entry)
  return entry
}

/**
 * Fills the model's formula cells with values computed for its version. When they cannot be computed the
 * last known ones stay, and the return value says why.
 */
export async function fillValues(model: SheetModel, owner: string): Promise<Calculation | null> {
  if (model.calcFresh) return null
  let entry = kept.get(model.nodeId)
  const usable = entry?.version === model.changedAt && (!entry.failed || Date.now() - entry.failed.at < retryAfterMs)
  if (!usable) {
    const key = `${model.nodeId}@${model.changedAt}`
    const running = inFlight.get(key) ?? calculate(model, owner).finally(() => inFlight.delete(key))
    inFlight.set(key, running)
    const r = await running
    if (typeof r === 'string') return calculationFailed(r)
    entry = r
  }
  if (!entry) return null
  const { values, failed } = entry
  for (const t of model.tabs) {
    for (const [at, cell] of t.cells) {
      if (typeof cell.f !== 'string' && typeof cell.si !== 'string') continue
      const [row, col] = at.split(',').map(Number) as [number, number]
      const value = values.get(keyOf(t.id, t.rows[row], t.cols[col]))
      if (value !== undefined) t.cells.set(at, { ...cell, v: value?.v ?? null, t: value?.t ?? null })
      else if (!failed) t.cells.set(at, { ...cell, v: null, t: null })
    }
  }
  return failed ? calculationFailed(failed.why) : null
}

export type EditResult =
  | {
      readonly ok: true
      readonly mutations: WireMutation[]
      readonly computed: Computed | null
      readonly calculation: Calculation | null
    }
  | { readonly ok: false; readonly why: FailureReason }

/** Runs one agent edit on a headless Univer. The edit survives a calculation that does not finish. */
export async function runEdit(model: SheetModel, tab: string, edit: Edit, owner: UserId): Promise<EditResult> {
  const r = await engine.run('edit', owner, { workbook: toWorkbook(model), tab, edit })
  if (r.ok) return { ok: true, ...r.value, calculation: null }
  if (r.partial) return { ok: true, mutations: r.partial, computed: null, calculation: calculationFailed(r.why) }
  return { ok: false, why: r.why }
}

/**
 * The history as an agent reads it (docs/decisions/62): a short line for each change, and the rows only of
 * the one it asks about. Every answer has a most it can be. It is made of what `listChanges` gave this
 * reader, so there is nothing in it that the full listing would not have had.
 */
import type { ProjectContext } from '../actions/define'
import type { ProjectServices } from '../actions/services'
import type { NodeId } from '../core/ids'
import { text } from '../core/text'

/** The most an answer is, in characters of JSON. A single entry or row is given whatever its size. */
export const answerLimit = 40_000
/** Longer texts are cut to their beginning. */
const valueLimit = 500
const listLimit = 100
const summaryDetailLimit = 300
const named = 10

type ChangeSummary = ReturnType<ProjectServices['history']['list']>[number]
type ReadView = ProjectContext['view']
type Row = ChangeSummary['rows'][number]

const sizeOf = (value: unknown) => JSON.stringify(value).length
const clip = (s: string, max: number) => (s.length > max ? text.history.longText(s.slice(0, max), s.length) : s)

/** Every long text and list in it cut short. `cut` is told when anything was. */
function clipped(value: unknown, cut: () => void): unknown {
  if (typeof value === 'string') {
    if (value.length > valueLimit) cut()
    return clip(value, valueLimit)
  }
  if (Array.isArray(value)) {
    if (value.length > listLimit) cut()
    const kept = value.slice(0, listLimit).map((v) => clipped(v, cut))
    return value.length > listLimit ? [...kept, text.history.longList(value.length)] : kept
  }
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clipped(v, cut)]))
}

/** The title a node has now, or had in these rows when it is gone for good. */
function titleOf(view: ReadView, id: string, rows: readonly Row[]): string | null {
  const now = view.storedNode(id as NodeId)?.title
  const logged = rows.find((r) => r.table === '_aina_nodes' && r.node === id)
  const title = now ?? (logged?.after ?? logged?.before)?.title
  return typeof title === 'string' ? clip(title, 100) : null
}

function head(c: ChangeSummary, view: ReadView) {
  const nodes = [...new Set(c.rows.flatMap((r) => (r.node === null ? [] : [r.node])))]
  const rows: Record<string, number> = {}
  for (const r of c.rows) rows[r.table] = (rows[r.table] ?? 0) + 1
  const { actor } = c
  const by =
    actor.kind === 'agent' ? (actor.persona?.name ?? actor.name) : actor.kind === 'human' ? actor.name : actor.source
  return {
    id: c.id,
    ...(c.kind === 'event' && { kind: c.kind }),
    at: c.at,
    by,
    action: c.action,
    ...(c.reason !== null && { reason: clip(c.reason, 200) }),
    groupId: c.groupId,
    ...(c.undoes.length && { undoes: c.undoes.slice(0, named) }),
    ...(nodes.length && { nodes: nodes.slice(0, named).map((id) => ({ id, title: titleOf(view, id, c.rows) })) }),
    ...(nodes.length > named && { moreNodes: nodes.length - named }),
    ...(c.rows.length && { changed: rows }),
  }
}

/** One line for each change, newest first. `next`: where to go on when not all of `changes` are here. */
export function summaries(changes: readonly ChangeSummary[], view: ReadView, more: boolean) {
  const out: unknown[] = []
  let size = 0
  let last: string | null = null
  for (const c of changes) {
    const detail = c.detail && sizeOf(c.detail) <= summaryDetailLimit ? { detail: c.detail } : null
    const entry = { ...head(c, view), ...(detail ?? (c.detail && { detailOmitted: true })) }
    size += sizeOf(entry)
    if (out.length && size > answerLimit) break
    out.push(entry)
    last = c.id
  }
  const rest = (more || out.length < changes.length) && last !== null
  return { changes: out, ...(rest && { next: last, note: text.history.more }) }
}

/**
 * The changes with their rows. `from`: how many rows of the first of them an earlier answer gave. `whole`:
 * one row was asked for, and its values are given as they are.
 */
export function details(
  changes: readonly ChangeSummary[],
  view: ReadView,
  { more, from, whole }: { more: boolean; from: number; whole: Readonly<{ table: string; key: string }> | null },
) {
  const out: unknown[] = []
  let size = 0
  let given = 0
  let shortened = false
  let next: string | null = null
  const cut = () => {
    shortened = true
  }
  const short = (v: unknown) => (whole ? v : clipped(v, cut))
  for (const [index, c] of changes.entries()) {
    const skip = index === 0 ? from : 0
    const asked = whole
      ? c.rows.filter((r) => r.table === whole.table && JSON.stringify(r.key) === whole.key)
      : c.rows.slice(skip)
    const entry = { ...head(c, view), ...(c.detail && { detail: short(c.detail) }), ...(skip && { rowsFrom: skip }) }
    const rows: unknown[] = []
    size += sizeOf(entry)
    for (const r of asked) {
      const row = { table: r.table, key: r.key, node: r.node, before: short(r.before), after: short(r.after) }
      size += sizeOf(row)
      if (given && size > answerLimit) break
      rows.push(row)
      given++
    }
    const stopped = rows.length < asked.length
    // None of its rows fit: it comes whole in the next answer.
    if (stopped && !rows.length) break
    out.push({ ...entry, rows })
    if (stopped) {
      next = `${c.id}/${skip + rows.length}`
      break
    }
    if (size > answerLimit) break
  }
  const last = changes[out.length - 1]
  if (!next && last && (more || out.length < changes.length)) next = last.id
  const note = text.joins.sentences([
    ...(next ? [text.history.more] : []),
    ...(shortened ? [text.history.shortened] : []),
  ])
  return { changes: out, ...(next && { next }), ...(note && { note }) }
}

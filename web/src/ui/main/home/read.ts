/** What a page looks like in small, read a few at a time and kept, so that the project's own page never waits for it. */
import { api } from '../../../api/client'
import type { Output } from '../../../api/contract'
import type { TreeNode } from '../../../domain'

export type Line = {
  readonly as: 'heading' | 'text' | 'item' | 'todo' | 'done' | 'picture'
  readonly text: string
}
export type Look =
  | { readonly kind: 'doc'; readonly lines: readonly Line[] }
  | {
      readonly kind: 'database'
      readonly rows: readonly { readonly id: string; readonly name: string; readonly tags: readonly string[] }[]
    }
  | { readonly kind: 'cover'; readonly picture: string; readonly ground: string; readonly mark: string }

type App = Output<'apps.get'>
/** What of a page its picture is read by. The home page has no tree to give more. */
export type Pictured = Pick<TreeNode, 'projectId' | 'id' | 'kind'>

/** Runs what it is given `width` at a time, and skips what nobody waits for any more when its turn comes. */
function lane(width: number) {
  let running = 0
  const waiting: (() => void)[] = []
  return async <T>(wanted: () => boolean, job: () => Promise<T>): Promise<T | null> => {
    if (running >= width) await new Promise<void>((go) => waiting.push(go))
    running++
    try {
      return wanted() ? await job() : null
    } finally {
      running--
      waiting.shift()?.()
    }
  }
}
const inTurn = lane(3)

const LINES = 12

type Block = { type?: unknown; props?: Record<string, unknown>; content?: unknown }

const wordsOf = (content: unknown): string =>
  Array.isArray(content)
    ? content
        .map((c: { text?: unknown; content?: unknown }) => (typeof c?.text === 'string' ? c.text : wordsOf(c?.content)))
        .join('')
    : typeof content === 'string'
      ? content
      : ''

function lineOf({ type, props, content }: Block): Line | null {
  if (type === 'image') return { as: 'picture', text: '' }
  const text = wordsOf(content).slice(0, 160).trim()
  if (!text) return null
  if (type === 'heading') return { as: 'heading', text }
  if (type === 'checkListItem') return { as: props?.checked === true ? 'done' : 'todo', text }
  return { as: type === 'bulletListItem' || type === 'numberedListItem' ? 'item' : 'text', text }
}

async function readDoc({ projectId, id: nodeId }: Pictured): Promise<Look | null> {
  const r = await api.call('doc.blocks', { projectId, nodeId })
  const lines: Line[] = []
  for (const b of r.unchanged ? [] : r.blocks) {
    const line = lineOf(JSON.parse(b.content) as Block)
    if (line && lines.push(line) === LINES) break
  }
  return lines.length ? { kind: 'doc', lines } : null
}

async function readDatabase({ projectId, id: nodeId }: Pictured, wanted: () => boolean): Promise<Look | null> {
  const at = { projectId, nodeId }
  const { tables } = await api.call('database.table_names', at)
  const table = tables[0]
  // The page may have been deleted since the first question, and with it the card.
  if (!table || !wanted()) return null
  const { columns, rows } = await api.call('database.query', { ...at, table: table.id, limit: 7 })
  const [first] = columns
  if (!first || !rows.length) return null
  const picked = columns.filter((c) => c.type === 'select' || c.type === 'multi').slice(0, 2)
  const said = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 60) : '')
  return {
    kind: 'database',
    rows: rows.map((r) => {
      const cells: Record<string, unknown> = r.cells
      const tags = picked.flatMap((c) => cells[c.name] ?? []).map(said)
      return { id: r.rowId, name: said(cells[first.name]), tags: tags.filter(Boolean).slice(0, 2) }
    }),
  }
}

/** An app is known by its cover (docs/decisions/81): the server draws it, and says so when it is still the same. */
async function readCover(node: Pictured): Promise<Look | null> {
  const kept = lookKept(node)
  const had = kept?.kind === 'cover' ? kept : null
  const r = await api.call('apps.cover', { projectId: node.projectId, nodeId: node.id, ...(had && { have: had.mark }) })
  if (r.unchanged) return had
  return r.picture ? { kind: 'cover', picture: r.picture, ground: r.ground, mark: r.mark } : null
}

const readers: Record<string, (node: Pictured, wanted: () => boolean) => Promise<Look | null>> = {
  doc: readDoc,
  database: readDatabase,
  app: readCover,
}

type Kept<T> = { readonly stamp: string; readonly value: T | null }
const looks = new Map<string, Kept<Look>>()
const KEPT = 200

/** What was read last, however old. */
export const lookKept = (node: Pictured): Look | null => looks.get(node.id)?.value ?? null

/** Null for what has nothing to show, and for what could not be read: its icon stands there instead. */
export async function readLook(node: Pictured, stamp: string, wanted: () => boolean): Promise<Look | null> {
  const read = readers[node.kind]
  const kept = looks.get(node.id)
  if (!read) return null
  if (kept?.stamp === stamp) return kept.value
  return inTurn(wanted, async () => {
    const value = await read(node, wanted).catch(() => null)
    // Broken off, which says nothing about what is there.
    if (!value && !wanted()) return null
    looks.delete(node.id)
    looks.set(node.id, { stamp, value })
    for (const id of looks.keys()) {
      if (looks.size <= KEPT) break
      looks.delete(id)
    }
    return value
  })
}

const apps = new Map<string, { readonly stamp: string; readonly app: Promise<App | null> }>()
/** The card of an app and the question about it ask at the same moment, once between them. */
export function readApp({ projectId, id: nodeId }: Pictured, stamp: string): Promise<App | null> {
  const kept = apps.get(nodeId)
  if (kept?.stamp === stamp) return kept.app
  const app = inTurn(
    () => true,
    () => api.call('apps.get', { projectId, nodeId }).catch(() => null),
  )
  apps.set(nodeId, { stamp, app })
  return app
}

/** Not kept: what was chosen or suggested a moment ago is what counts. */
export function readConnections({ projectId, id: nodeId }: TreeNode): Promise<Output<'apps.connections'> | null> {
  return inTurn(
    () => true,
    () => api.call('apps.connections', { projectId, nodeId }).catch(() => null),
  )
}

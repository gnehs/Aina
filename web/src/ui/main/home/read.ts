/** What a page looks like in small, read a few at a time and kept, so that the project's own page never waits for it. */
import { api } from '../../../api/client'
import type { Output } from '../../../api/contract'
import type { TreeNode } from '../../../domain'
import { language } from '../../../language'

export type Line = {
  readonly as: 'heading' | 'text' | 'item' | 'todo' | 'done' | 'picture'
  readonly text: string
}
export type Cell = {
  readonly text: string
  /** A number whose format the server does not say: it may be a date or a time. */
  readonly bare?: boolean
  readonly row: number
  readonly col: number
  readonly rows: number
  readonly cols: number
  readonly background?: string | undefined
  readonly color?: string | undefined
  readonly bold?: boolean | undefined
}
export type Look =
  | { readonly kind: 'doc'; readonly lines: readonly Line[] }
  | { readonly kind: 'sheet'; readonly columns: number; readonly cells: readonly Cell[] }
  | {
      readonly kind: 'database'
      readonly rows: readonly { readonly id: string; readonly name: string; readonly tags: readonly string[] }[]
    }
  | { readonly kind: 'app'; readonly picture: string }
  | { readonly kind: 'terminal'; readonly lines: readonly string[] }
  | {
      readonly kind: 'browser'
      readonly picture: string | null
      readonly tabs: readonly { readonly title: string; readonly icon: string | null }[]
    }

type App = Output<'apps.get'>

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
const light = lane(3)
/** Reading a sheet may calculate its formulas on the server. */
const heavy = lane(1)

const LINES = 12
const ROWS = 12
const COLUMNS = 6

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

async function readDoc({ projectId, id: nodeId }: TreeNode): Promise<Look | null> {
  const r = await api.call('doc.blocks', { projectId, nodeId })
  const lines: Line[] = []
  for (const b of r.unchanged ? [] : r.blocks) {
    const line = lineOf(JSON.parse(b.content) as Block)
    if (line && lines.push(line) === LINES) break
  }
  return lines.length ? { kind: 'doc', lines } : null
}

const letters = (n: number): string =>
  n < 0 ? '' : letters(Math.floor(n / 26) - 1) + String.fromCharCode(65 + (n % 26))
function placeOf(a1: string) {
  const [, col = 'A', row = '1'] = /^([A-Z]+)(\d+)$/.exec(a1) ?? []
  return { col: [...col].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1, row: Number(row) - 1 }
}
const corners = (range: string) => {
  const [from = 'A1', to = from] = range.split(':')
  return [placeOf(from), placeOf(to)] as const
}

/** Dates and times are stored as numbers, and in between are amounts that look the same: those are drawn, not written. */
const sayable = (n: number) => (Number.isInteger(n) ? Math.abs(n) < 40_000 || Math.abs(n) > 60_000 : Math.abs(n) >= 1)

async function readSheet({ projectId, id: nodeId }: TreeNode): Promise<Look | null> {
  const at = { projectId, nodeId }
  const sheet = await api.call('sheet.read', at)
  const tab = 'tabs' in sheet ? sheet.tabs?.[0] : undefined
  if (!tab?.used) return null
  const [from, to] = corners(tab.used)
  const columns = Math.min(COLUMNS, to.col - from.col + 1)
  const last = { col: from.col + columns - 1, row: Math.min(from.row + ROWS - 1, to.row) }
  const range = `${letters(from.col)}${from.row + 1}:${letters(last.col)}${last.row + 1}`
  const part = await api.call('sheet.read', { ...at, tab: tab.name, range })
  if (!('values' in part)) return null
  const merged = new Map(part.merges.map((m) => [m.split(':')[0], corners(m)]))
  const covered = new Set<string>()
  const vague = part.values[0]?.map((_, c) => part.values.some((r) => typeof r[c] === 'number' && !sayable(r[c])))
  const cells: Cell[] = []
  part.values.forEach((line, r) => {
    line.forEach((value, c) => {
      const name = `${letters(from.col + c)}${from.row + r + 1}`
      if (covered.has(name)) return
      const end = merged.get(name)?.[1]
      const rows = end ? Math.min(end.row, last.row) - from.row - r + 1 : 1
      const cols = end ? Math.min(end.col, last.col) - from.col - c + 1 : 1
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) covered.add(`${letters(from.col + c + x)}${from.row + r + y + 1}`)
      const style = part.styles[name]
      const empty = value === null || value === ''
      if (empty && !style?.background) return
      const bare = typeof value === 'number' && vague?.[c]
      const text =
        empty || bare ? '' : typeof value === 'number' ? value.toLocaleString(language) : String(value).slice(0, 60)
      cells.push({ text, ...(bare && { bare }), row: r + 1, col: c + 1, rows, cols, ...style })
    })
  })
  return cells.length ? { kind: 'sheet', columns, cells } : null
}

async function readDatabase({ projectId, id: nodeId }: TreeNode): Promise<Look | null> {
  const at = { projectId, nodeId }
  const { tables } = await api.call('database.table_names', at)
  const table = tables[0]
  if (!table) return null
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

const readers: Record<string, (node: TreeNode) => Promise<Look | null>> = {
  doc: readDoc,
  sheet: readSheet,
  database: readDatabase,
}

type Kept<T> = { readonly stamp: string; readonly value: T | null }
const looks = new Map<string, Kept<Look>>()
const KEPT = 200

/** What was read last, however old. */
export const lookKept = (node: TreeNode): Look | null => looks.get(node.id)?.value ?? null

/** Null for what has nothing to show, and for what could not be read: its icon stands there instead. */
export async function readLook(node: TreeNode, stamp: string, wanted: () => boolean): Promise<Look | null> {
  const read = readers[node.kind]
  const kept = looks.get(node.id)
  if (!read) return null
  if (kept?.stamp === stamp) return kept.value
  const run = node.kind === 'sheet' ? heavy : light
  return run(wanted, async () => {
    const value = await read(node).catch(() => null)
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
/** The thumbnail of an app and the question about it ask at the same moment, once between them. */
export function readApp({ projectId, id: nodeId }: TreeNode, stamp: string): Promise<App | null> {
  const kept = apps.get(nodeId)
  if (kept?.stamp === stamp) return kept.app
  const app = light(
    () => true,
    () => api.call('apps.get', { projectId, nodeId }).catch(() => null),
  )
  apps.set(nodeId, { stamp, app })
  return app
}

/** Not kept: what was chosen or suggested a moment ago is what counts. */
export function readConnections({ projectId, id: nodeId }: TreeNode): Promise<Output<'apps.connections'> | null> {
  return light(
    () => true,
    () => api.call('apps.connections', { projectId, nodeId }).catch(() => null),
  )
}

/**
 * A terminal and a browser move on without the project doing so, so they are asked each time, and answer
 * that nothing changed when what was kept is still so. A browser's picture is one person's: a tab that
 * another logs in to starts over (state/workspace.ts), so nothing here is shown to them.
 */
const moving = new Map<string, { readonly mark: string; readonly look: Look | null }>()

export const isMoving = (kind: string) => kind === 'terminal' || kind === 'browser'
export const movingKept = (node: TreeNode): Look | null => moving.get(node.id)?.look ?? null

async function ask({ projectId, kind }: TreeNode, have: string | undefined) {
  const input = { projectId, ...(have && { have }) }
  if (kind === 'terminal') {
    const r = await api.call('terminal.preview', input)
    if (r.unchanged) return null
    const look: Look | null = r.lines.length ? { kind: 'terminal', lines: r.lines } : null
    return { mark: r.mark, look }
  }
  const r = await api.call('browser.preview', input)
  if (r.unchanged) return null
  const look: Look | null = r.picture || r.tabs.length ? { kind: 'browser', picture: r.picture, tabs: r.tabs } : null
  return { mark: r.mark, look }
}

export function readMoving(node: TreeNode, wanted: () => boolean): Promise<Look | null> {
  return light(wanted, async () => {
    try {
      const next = await ask(node, moving.get(node.id)?.mark)
      if (next) moving.set(node.id, next)
      return movingKept(node)
    } catch {
      // It may be theirs no longer: what was kept is not shown again.
      moving.delete(node.id)
      return null
    }
  })
}

export const forgetMoving = (node: TreeNode) => void moving.delete(node.id)

/** A picture of an app's live page is taken when first asked for, so it is asked for again a few times. */
const againAfter = [3_000, 4_000, 6_000]

export async function readAppPicture(node: TreeNode, wanted: () => boolean, show: (look: Look | null) => void) {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
  for (let turn = 0; wanted(); turn++) {
    const pending = await light(wanted, async () => {
      try {
        const have = moving.get(node.id)?.mark
        const at = { projectId: node.projectId, nodeId: node.id }
        const r = await api.call('apps.preview', { ...at, dark, ...(have && { have }) })
        if (!r.unchanged) {
          const look: Look | null = r.picture ? { kind: 'app', picture: r.picture } : null
          moving.set(node.id, { mark: r.mark, look })
        }
        show(movingKept(node))
        return r.pending
      } catch {
        // It may be theirs no longer: what was kept is not shown again.
        moving.delete(node.id)
        show(null)
        return false
      }
    })
    const wait = againAfter[turn]
    if (!pending || wait === undefined) return
    await new Promise((r) => setTimeout(r, wait))
  }
}

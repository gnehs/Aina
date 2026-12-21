import { nodesTable } from '../core/nodes'
import type { Cell, Row, TableResolver } from '../core/table'
import type { Handle } from '../gate/gate'
import { storeOf } from '../gate/gate'
import { tokens } from './bigram'
import { queryIndex } from './index'

export type SearchHit = {
  readonly projectId: string
  readonly projectName: string
  readonly nodeId: string
  readonly title: string
  /** Set when the words are in the node's content (a doc's paragraph) rather than its title. */
  readonly match: { readonly table: string; readonly key: readonly Cell[]; readonly snippet: string } | null
}

/** A doc with hundreds of matching paragraphs should not push every other node out of the list. */
const PER_NODE = 5
const SNIPPET = 80

/**
 * How well a text matches, from the text and the query alone: the share of its tokens that are query
 * tokens. Never from index statistics (bm25), which count rows the caller cannot see.
 */
function relevance(textOf: string, query: string): number {
  const wanted = new Set(tokens(query))
  const have = tokens(textOf)
  return have.length === 0 ? 0 : have.filter((t) => wanted.has(t)).length / have.length
}

/** Up to SNIPPET characters of `body` around the first query word found in it. */
function snippetOf(body: string, query: string): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  const lower = flat.toLowerCase()
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const at = Math.max(0, Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0), flat.length))
  const start = Math.max(0, Math.min(at - 20, flat.length - SNIPPET))
  const piece = flat.slice(start, start + SNIPPET)
  return `${start > 0 ? '…' : ''}${piece}${start + SNIPPET < flat.length ? '…' : ''}`
}

type Ranked = SearchHit & { readonly relevance: number; readonly order: string }

/**
 * Searches the projects behind `handles`, which the gate has already authorized, and nothing else.
 * Every match is checked against that handle's view before anything is counted or ranked, so deleted
 * and agent-hidden nodes neither surface nor change which visible hits come back, or in what order.
 * Title matches come first; content matches (`tables` resolves their rows) follow with a snippet.
 */
export function searchProjects(
  handles: readonly Handle[],
  query: string,
  limit: number,
  tables: TableResolver,
): SearchHit[] {
  const titles: Ranked[] = []
  const content: Ranked[] = []
  for (const h of handles) {
    const view = h.view()
    const db = storeOf(h).db
    const perNode = new Map<string, number>()
    for (const hit of queryIndex(db, query)) {
      if (hit.node === null) continue
      const node = view.findNode(hit.node)
      if (!node) continue
      const base = { projectId: h.project.id, projectName: h.project.name, nodeId: node.id, title: node.title }
      const table = tables(hit.table)
      const keyCells: Cell[] = JSON.parse(hit.key)
      if (!table || table.name === nodesTable.name || !table.searchOf) {
        titles.push({ ...base, match: null, relevance: relevance(node.title, query), order: '' })
        continue
      }
      const seen = perNode.get(node.id) ?? 0
      if (seen >= PER_NODE) continue
      const row = db.get<Row>(
        `SELECT * FROM ${table.name} WHERE ${table.key.map((k) => `${k} = ?`).join(' AND ')}`,
        keyCells,
      )
      const body = row ? table.searchOf(row) : null
      if (!body) continue
      perNode.set(node.id, seen + 1)
      content.push({
        ...base,
        match: { table: table.name, key: keyCells, snippet: snippetOf(body, query) },
        relevance: relevance(body, query),
        order: hit.key,
      })
    }
  }
  const byRank = (a: Ranked, b: Ranked) =>
    b.relevance - a.relevance ||
    a.title.localeCompare(b.title) ||
    a.nodeId.localeCompare(b.nodeId) ||
    a.order.localeCompare(b.order)
  return [...titles.sort(byRank), ...content.sort(byRank)]
    .slice(0, limit)
    .map(({ relevance: _, order: __, ...hit }) => hit)
}

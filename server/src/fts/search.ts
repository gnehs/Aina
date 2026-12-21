import type { Handle } from '../gate/gate'
import { storeOf } from '../gate/gate'
import { tokens } from './bigram'
import { queryIndex } from './index'

export type SearchHit = {
  readonly projectId: string
  readonly projectName: string
  readonly nodeId: string
  readonly title: string
}

/**
 * How well a title matches, from the title and the query alone: the share of the title's tokens that
 * are query tokens. Never from index statistics (bm25), which count rows the caller cannot see.
 */
function relevance(title: string, query: string): number {
  const wanted = new Set(tokens(query))
  const have = tokens(title)
  return have.length === 0 ? 0 : have.filter((t) => wanted.has(t)).length / have.length
}

/**
 * Searches the projects behind `handles`, which the gate has already authorized, and nothing else.
 * Every match is checked against that handle's view before anything is counted or ranked, so deleted
 * and agent-hidden nodes neither surface nor change which visible hits come back, or in what order.
 */
export function searchProjects(handles: readonly Handle[], query: string, limit: number): SearchHit[] {
  const hits: (SearchHit & { relevance: number })[] = []
  for (const h of handles) {
    const view = h.view()
    for (const hit of queryIndex(storeOf(h).db, query)) {
      if (hit.node === null) continue
      const node = view.findNode(hit.node)
      if (!node) continue
      hits.push({
        projectId: h.project.id,
        projectName: h.project.name,
        nodeId: node.id,
        title: node.title,
        relevance: relevance(node.title, query),
      })
    }
  }
  return hits
    .sort((a, b) => b.relevance - a.relevance || a.title.localeCompare(b.title) || a.nodeId.localeCompare(b.nodeId))
    .slice(0, limit)
    .map(({ relevance: _, ...hit }) => hit)
}

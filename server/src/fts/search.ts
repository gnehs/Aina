import type { Handle } from '../gate/gate'
import { storeOf } from '../gate/gate'
import { queryIndex } from './index'

export type SearchHit = {
  readonly projectId: string
  readonly projectName: string
  readonly nodeId: string
  readonly title: string
  readonly score: number
}

/**
 * Searches the projects behind `handles`, which the gate has already authorized, and nothing else.
 * Each hit is checked against that handle's view, so deleted and agent-hidden nodes never surface.
 */
export function searchProjects(handles: readonly Handle[], query: string, limit: number): SearchHit[] {
  const hits: SearchHit[] = []
  for (const h of handles) {
    const view = h.view()
    for (const hit of queryIndex(storeOf(h).db, query, limit)) {
      if (hit.node === null) continue
      const node = view.findNode(hit.node)
      if (!node) continue
      hits.push({
        projectId: h.project.id,
        projectName: h.project.name,
        nodeId: node.id,
        title: node.title,
        score: hit.score,
      })
    }
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, limit)
}

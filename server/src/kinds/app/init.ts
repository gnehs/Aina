import type { WriteTx } from '../../actions/define'
import { appsTable } from '../../core/apps'
import type { NodeId } from '../../core/ids'

/**
 * A page's folder in the repo, for good: from its title when that has Latin letters, and always with a
 * part of its id, so two never meet. It is also the first choice for its address.
 */
export function folderName(title: string, nodeId: NodeId): string {
  const word = title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 30)
    .replace(/^-+|-+$/g, '')
  return `${word || 'app'}-${nodeId.slice(-6).toLowerCase()}`
}

export function initApp(tx: WriteTx, nodeId: NodeId): void {
  tx.put(appsTable, { node_id: nodeId, dir: folderName(tx.node(nodeId).title, nodeId), live: null })
}

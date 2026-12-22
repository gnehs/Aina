import type { NodeId, ProjectId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

export type AppHost = { readonly label: string; readonly projectId: ProjectId; readonly nodeId: NodeId }
type HostRow = { label: string; project_id: ProjectId; node_id: NodeId }

const toHost = (r: HostRow): AppHost => ({ label: r.label, projectId: r.project_id, nodeId: r.node_id })

/** What goes with a project (belongings.ts). */
export const appRows: readonly ProjectRows[] = [{ table: 'app_hosts', where: 'project_id = ?' }]

/** The part of aina.db for apps: the name each has in its address. */
export function createAppTables(db: Db) {
  const hostOf = (node: NodeId) => {
    const r = db.get<HostRow>('SELECT label, project_id, node_id FROM app_hosts WHERE node_id = ?', [node])
    return r ? toHost(r) : null
  }
  return {
    hostOf,
    host(label: string): AppHost | null {
      const r = db.get<HostRow>('SELECT label, project_id, node_id FROM app_hosts WHERE label = ?', [label])
      return r ? toHost(r) : null
    },
    /** The node's label, claiming the first of `wanted` nobody has when it has none yet. */
    claimHost(project: ProjectId, node: NodeId, wanted: readonly string[]): AppHost {
      for (const label of wanted) {
        const had = hostOf(node)
        if (had) return had
        db.run('INSERT OR IGNORE INTO app_hosts (label, project_id, node_id) VALUES (?, ?, ?)', [label, project, node])
      }
      const claimed = hostOf(node)
      if (!claimed) throw new Error(`claimHost: every label for ${node} is taken`)
      return claimed
    },
  }
}

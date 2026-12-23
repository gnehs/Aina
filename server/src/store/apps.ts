import type { Agreed, AppAccess, ClosedLevel } from '../core/apps'
import type { NodeId, ProjectId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

export type AppHost = { readonly label: string; readonly projectId: ProjectId; readonly nodeId: NodeId }
type HostRow = { label: string; project_id: ProjectId; node_id: NodeId }

const toHost = (r: HostRow): AppHost => ({ label: r.label, projectId: r.project_id, nodeId: r.node_id })

/** What goes with a project (belongings.ts). */
export const appRows: readonly ProjectRows[] = [
  { table: 'app_access', where: 'project_id = ?' },
  { table: 'app_hosts', where: 'project_id = ?' },
]

type AccessRow =
  | { level: 'members'; link: null; agreed: null; closes_to: null }
  | { level: 'link'; link: string; agreed: string; closes_to: ClosedLevel }

/** What an agreement from before something could be listed says of it: its owner was not shown it. */
const notShown: Agreed = { nodes: [], library: false, own: false }

/** The part of aina.db for apps: the name each has in its address, and who may open it. */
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

    access(node: NodeId): AppAccess {
      const r = db.get<AccessRow>('SELECT level, link, agreed, closes_to FROM app_access WHERE node_id = ?', [node])
      if (!r) return { level: 'private' }
      if (r.level === 'members') return { level: 'members' }
      const agreed = { ...notShown, ...(JSON.parse(r.agreed) as Partial<Agreed>) }
      return { level: 'link', link: r.link, agreed, closesTo: r.closes_to }
    },
    setAccess(project: ProjectId, node: NodeId, to: AppAccess): void {
      if (to.level === 'private') {
        db.run('DELETE FROM app_access WHERE node_id = ?', [node])
        return
      }
      const ofLink = to.level === 'link' ? [to.link, JSON.stringify(to.agreed), to.closesTo] : [null, null, null]
      db.run(
        `INSERT INTO app_access (node_id, project_id, level, link, agreed, closes_to) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (node_id) DO UPDATE SET level = excluded.level, link = excluded.link, agreed = excluded.agreed,
           closes_to = excluded.closes_to`,
        [node, project, to.level, ...ofLink],
      )
    },
    /** Whoever has a link to one of the project's apps loses it; each is open to whom it was before. */
    closeLinks(project: ProjectId): void {
      db.run(`DELETE FROM app_access WHERE project_id = ? AND level = 'link' AND closes_to = 'private'`, [project])
      db.run(
        `UPDATE app_access SET level = 'members', link = NULL, agreed = NULL, closes_to = NULL
         WHERE project_id = ? AND level = 'link'`,
        [project],
      )
    },
    /** The project's apps that more people than its developers may open. */
    opened(project: ProjectId): NodeId[] {
      return db
        .all<{ node_id: NodeId }>('SELECT node_id FROM app_access WHERE project_id = ?', [project])
        .map((r) => r.node_id)
    },
  }
}

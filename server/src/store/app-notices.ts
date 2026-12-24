import type { ActorSnapshot } from '../core/actor'
import type { BuildId, NodeId, ProjectId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts). */
export const appNoticeRows: readonly ProjectRows[] = [{ table: 'app_notices', where: 'project_id = ?' }]

/** A version an agent put live, as its app's owner is told of it until they have seen it. */
export type AppNotice = {
  readonly nodeId: NodeId
  readonly projectId: ProjectId
  readonly buildId: BuildId
  readonly number: number
  /** The build it took the place of. null: nothing was live. */
  readonly before: BuildId | null
  readonly message: string
  readonly by: ActorSnapshot
  /** The addresses it was the first to reach, with those of versions before it that were not seen either. */
  readonly opened: readonly string[]
  readonly at: string
}

type Row = {
  node_id: NodeId
  project_id: ProjectId
  build_id: BuildId
  number: number
  before: BuildId | null
  message: string
  by: string
  opened: string
  at: string
}
const toNotice = (r: Row): AppNotice => ({
  nodeId: r.node_id,
  projectId: r.project_id,
  buildId: r.build_id,
  number: r.number,
  before: r.before,
  message: r.message,
  by: JSON.parse(r.by) as ActorSnapshot,
  opened: JSON.parse(r.opened) as string[],
  at: r.at,
})

export function createAppNoticeTable(db: Db) {
  const of = (nodeId: NodeId): AppNotice | null => {
    const r = db.get<Row>('SELECT * FROM app_notices WHERE node_id = ?', [nodeId])
    return r && toNotice(r)
  }
  return {
    of,
    in(projectId: ProjectId): AppNotice[] {
      return db.all<Row>('SELECT * FROM app_notices WHERE project_id = ? ORDER BY at', [projectId]).map(toNotice)
    },
    put(n: AppNotice): void {
      const opened = [...new Set([...(of(n.nodeId)?.opened ?? []), ...n.opened])]
      db.run(
        `INSERT OR REPLACE INTO app_notices (node_id, project_id, build_id, number, before, message, by, opened, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ...[n.nodeId, n.projectId, n.buildId, n.number, n.before, n.message],
          ...[JSON.stringify(n.by), JSON.stringify(opened), n.at],
        ],
      )
    },
    remove(nodeId: NodeId): void {
      db.run('DELETE FROM app_notices WHERE node_id = ?', [nodeId])
    },
    /** The project changed hands: these were for its owner then. */
    removeAll(projectId: ProjectId): void {
      db.run('DELETE FROM app_notices WHERE project_id = ?', [projectId])
    },
  }
}

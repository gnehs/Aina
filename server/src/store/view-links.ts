import type { NodeId, ProjectId, UserId, ViewLinkId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts). */
export const viewLinkRows: readonly ProjectRows[] = [{ table: 'view_links', where: 'project_id = ?' }]

export type ViewLink = {
  readonly id: ViewLinkId
  readonly project: ProjectId
  /** null: the whole project. */
  readonly node: NodeId | null
  readonly library: boolean
  /** As it stands in the address: whoever holds it reads what the link shows (docs/decisions/34). */
  readonly secret: string
  readonly madeBy: UserId
  readonly at: string
}

type Row = {
  id: ViewLinkId
  project_id: ProjectId
  node_id: NodeId | null
  library: number
  secret: string
  made_by: UserId
  at: string
}

const toLink = (r: Row): ViewLink => ({
  id: r.id,
  project: r.project_id,
  node: r.node_id,
  library: r.library === 1,
  secret: r.secret,
  madeBy: r.made_by,
  at: r.at,
})

/** The part of aina.db for the view links that are open. A closed one is gone. */
export function createViewLinkTable(db: Db) {
  return {
    of: (project: ProjectId): ViewLink[] =>
      db
        .all<Row>('SELECT * FROM view_links WHERE project_id = ? ORDER BY node_id IS NOT NULL, id', [project])
        .map(toLink),
    bySecret(secret: string): ViewLink | null {
      const r = db.get<Row>('SELECT * FROM view_links WHERE secret = ?', [secret])
      return r ? toLink(r) : null
    },
    add(l: ViewLink): void {
      db.run(
        'INSERT INTO view_links (id, project_id, node_id, library, secret, made_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [l.id, l.project, l.node, l.library ? 1 : 0, l.secret, l.madeBy, l.at],
      )
    },
    remove: (project: ProjectId, id: ViewLinkId): void => {
      db.run('DELETE FROM view_links WHERE project_id = ? AND id = ?', [project, id])
    },
    removeAll: (project: ProjectId): void => {
      db.run('DELETE FROM view_links WHERE project_id = ?', [project])
    },
  }
}

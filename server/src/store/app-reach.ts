import type { NodeId, ProjectId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts). */
export const appReachRows: readonly ProjectRows[] = [{ table: 'app_reach', where: 'project_id = ?' }]

/**
 * Which addresses each app may reach (docs/decisions/54). It is in aina.db and not in the project, so
 * neither an undo nor a rewind opens what its owner closed.
 */
export function createAppReachTable(db: Db) {
  return {
    /** Every address something was decided about, whoever may reach it now: ask `isOpen` for that. */
    list(nodeId: NodeId): { address: string; open: boolean }[] {
      return db
        .all<{ address: string; open: number }>(
          'SELECT address, open FROM app_reach WHERE node_id = ? ORDER BY address',
          [nodeId],
        )
        .map((r) => ({ address: r.address, open: r.open === 1 }))
    },
    /** The one answer to whether the app may reach this now. Never decided is no, and so is an owner whose account is off. */
    isOpen(nodeId: NodeId, address: string): boolean {
      return (
        db.get(
          `SELECT 1 AS x FROM app_reach r
           JOIN projects p ON p.id = r.project_id
           JOIN users u ON u.id = p.owner_id AND u.disabled_at IS NULL
           WHERE r.node_id = ? AND r.address = ? AND r.open = 1`,
          [nodeId, address],
        ) !== null
      )
    },
    set(row: { nodeId: NodeId; projectId: ProjectId; address: string; open: boolean; at: string }): void {
      db.run(
        `INSERT INTO app_reach (node_id, project_id, address, open, at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (node_id, address) DO UPDATE SET open = excluded.open, at = excluded.at`,
        [row.nodeId, row.projectId, row.address, row.open ? 1 : 0, row.at],
      )
    },
    /** The project's apps that something is open to. */
    apps(projectId: ProjectId): NodeId[] {
      return db
        .all<{ node_id: NodeId }>('SELECT DISTINCT node_id FROM app_reach WHERE project_id = ? AND open = 1', [
          projectId,
        ])
        .map((r) => r.node_id)
    },
    /** The app was deleted: brought back, it reaches nothing. What was closed stays closed, as agents can do both. */
    forgetOpen(nodeId: NodeId): void {
      db.run('DELETE FROM app_reach WHERE node_id = ? AND open = 1', [nodeId])
    },
  }
}

import type { NodeId, ProjectId, UserId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts). */
export const appConsentRows: readonly ProjectRows[] = [{ table: 'app_consents', where: 'project_id = ?' }]

/** `site`: a host an app's pages may reach. `connect`: a service aina calls for it. */
export type ConsentKind = 'site' | 'connect'

export type AppConsent = {
  /** The host, or the connection's name. */
  readonly target: string
  /** Empty for a site. For a connection, everything about it in a fixed order, so any change asks again. */
  readonly detail: string
  readonly agreedBy: UserId
  readonly at: string
}

export type NewAppConsent = AppConsent & {
  readonly nodeId: NodeId
  readonly projectId: ProjectId
  readonly kind: ConsentKind
}

type Row = { target: string; detail: string; agreed_by: UserId; at: string }

/**
 * What each project's owner agreed an app may reach (docs/decisions/46). It is in aina.db and not in the
 * project, so neither an undo nor a rewind brings back what was taken back.
 */
export function createAppConsentTable(db: Db) {
  return {
    /** What was agreed to, whether or not it still counts: ask `stands` before letting anything through. */
    list(nodeId: NodeId, kind: ConsentKind): AppConsent[] {
      return db
        .all<Row>(
          'SELECT target, detail, agreed_by, at FROM app_consents WHERE node_id = ? AND kind = ? ORDER BY target',
          [nodeId, kind],
        )
        .map((r) => ({ target: r.target, detail: r.detail, agreedBy: r.agreed_by, at: r.at }))
    },
    /**
     * The one answer to whether the app may reach this now: whoever agreed still owns the project, their
     * account is not disabled, and `detail` is the very text they agreed to. Anything else is no.
     */
    stands(nodeId: NodeId, kind: ConsentKind, target: string, detail: string): boolean {
      return (
        db.get(
          `SELECT 1 AS x FROM app_consents c
           JOIN projects p ON p.id = c.project_id AND p.owner_id = c.agreed_by
           JOIN users u ON u.id = c.agreed_by AND u.disabled_at IS NULL
           WHERE c.node_id = ? AND c.kind = ? AND c.target = ? AND c.detail = ?`,
          [nodeId, kind, target, detail],
        ) !== null
      )
    },
    agree(row: NewAppConsent): void {
      db.run(
        `INSERT INTO app_consents (node_id, project_id, kind, target, detail, agreed_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (node_id, kind, target) DO UPDATE SET detail = excluded.detail, agreed_by = excluded.agreed_by,
           at = excluded.at`,
        [row.nodeId, row.projectId, row.kind, row.target, row.detail, row.agreedBy, row.at],
      )
    },
    withdraw(nodeId: NodeId, kind: ConsentKind, target: string): void {
      db.run('DELETE FROM app_consents WHERE node_id = ? AND kind = ? AND target = ?', [nodeId, kind, target])
    },
    withdrawAll(projectId: ProjectId): void {
      db.run('DELETE FROM app_consents WHERE project_id = ?', [projectId])
    },
    /** The project's apps that anything was agreed for. */
    apps(projectId: ProjectId): NodeId[] {
      return db
        .all<{ node_id: NodeId }>('SELECT DISTINCT node_id FROM app_consents WHERE project_id = ?', [projectId])
        .map((r) => r.node_id)
    },
    /** The app was deleted: whoever brings it back is asked again. */
    forget(nodeId: NodeId, kind: ConsentKind): void {
      db.run('DELETE FROM app_consents WHERE node_id = ? AND kind = ?', [nodeId, kind])
    },
  }
}

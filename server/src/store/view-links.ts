import type { NodeId, ProjectId, UserId, ViewLinkId } from '../core/ids'
import type { ProjectRows } from './belongings'
import { sha256Text } from './files'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts). */
export const viewLinkRows: readonly ProjectRows[] = [{ table: 'view_links', where: 'project_id = ?' }]

export type ViewLink = {
  readonly id: ViewLinkId
  readonly project: ProjectId
  /** null: the whole project. */
  readonly node: NodeId | null
  readonly library: boolean
  /**
   * The secret as store/vault.ts sealed it: whoever unseals it reads what the link shows (docs/decisions/34).
   * null only for a row upgraded from before this was sealed, until the server converts it at startup.
   */
  readonly sealed: string | null
  readonly madeBy: UserId
  readonly at: string
}

/** A row still holding its secret in the clear, from before the upgrade. The server seals it, then clears it. */
export type LegacyViewLink = { readonly id: ViewLinkId; readonly secret: string }

type Row = {
  id: ViewLinkId
  project_id: ProjectId
  node_id: NodeId | null
  library: number
  secret_sealed: string | null
  made_by: UserId
  at: string
}

const toLink = (r: Row): ViewLink => ({
  id: r.id,
  project: r.project_id,
  node: r.node_id,
  library: r.library === 1,
  sealed: r.secret_sealed,
  madeBy: r.made_by,
  at: r.at,
})

/** What a link is looked up by: the hash of its secret, never the secret itself. */
const hashOf = (secret: string): string => sha256Text(secret)

/** The part of aina.db for the view links that are open. A closed one is gone. */
export function createViewLinkTable(db: Db) {
  return {
    of: (project: ProjectId): ViewLink[] =>
      db
        .all<Row>('SELECT * FROM view_links WHERE project_id = ? ORDER BY node_id IS NOT NULL, id', [project])
        .map(toLink),
    /** `secret` is the one in the address; only its hash is ever compared. */
    bySecret(secret: string): ViewLink | null {
      const r = db.get<Row>('SELECT * FROM view_links WHERE secret_hash = ?', [hashOf(secret)])
      return r ? toLink(r) : null
    },
    add(
      l: { id: ViewLinkId; project: ProjectId; node: NodeId | null; library: boolean } & {
        secret: string
        sealed: string
        madeBy: UserId
        at: string
      },
    ): void {
      db.run(
        'INSERT INTO view_links (id, project_id, node_id, library, secret_hash, secret_sealed, made_by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [l.id, l.project, l.node, l.library ? 1 : 0, hashOf(l.secret), l.sealed, l.madeBy, l.at],
      )
    },
    /** Rows left in the clear by the upgrade, for the server to seal. */
    legacy: (): LegacyViewLink[] =>
      db
        .all<{ id: ViewLinkId; legacy_secret: string }>(
          'SELECT id, legacy_secret FROM view_links WHERE legacy_secret IS NOT NULL',
        )
        .map((r) => ({ id: r.id, secret: r.legacy_secret })),
    /** Seal one of those rows and drop its clear copy. The hash is of the same secret, so the link is unchanged. */
    seal: (id: ViewLinkId, secret: string, sealed: string): void => {
      db.run('UPDATE view_links SET secret_hash = ?, secret_sealed = ?, legacy_secret = NULL WHERE id = ?', [
        hashOf(secret),
        sealed,
        id,
      ])
    },
    remove: (project: ProjectId, id: ViewLinkId): void => {
      db.run('DELETE FROM view_links WHERE project_id = ? AND id = ?', [project, id])
    },
    removeAll: (project: ProjectId): void => {
      db.run('DELETE FROM view_links WHERE project_id = ?', [project])
    },
  }
}

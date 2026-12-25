import type { ProjectId, SecretId, UserId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts): its own keys, no person's. `secret_uses` goes along. */
export const secretRows: readonly ProjectRows[] = [{ table: 'secrets', where: 'project_id = ?' }]

/** Whose secret it is: one person's, or a project's. */
export type SecretOwner = { readonly user: UserId } | { readonly project: ProjectId }
type Kept = {
  readonly id: SecretId
  readonly owner: SecretOwner
  readonly name: string
  readonly sites: readonly string[]
  readonly sealed: string
  readonly updatedBy: UserId
  readonly updatedAt: string
}
/** Goes in a header, for agents and automations. */
export type KeyRow = Kept & { readonly kind: 'key'; readonly header: string; readonly prefix: string }
/** A username and a password, for the server side of apps alone (docs/decisions/65). */
export type LoginRow = Kept & { readonly kind: 'login' }
export type SecretRow = KeyRow | LoginRow
/** Who had it sent, and what came of it. Never a path or a body: those are the caller's. */
export type SecretUse = {
  readonly at: string
  readonly by: { readonly kind: 'agent' | 'trigger' | 'app'; readonly name: string }
  readonly host: string
  readonly method: string
  readonly result: string
}

type Row = {
  id: SecretId
  user_id: UserId | null
  project_id: ProjectId | null
  kind: SecretRow['kind']
  name: string
  sites: string
  header: string
  prefix: string
  sealed: string
  updated_by: UserId
  updated_at: string
}
const usesKept = 100

function toSecret(r: Row): SecretRow {
  const kept = {
    id: r.id,
    owner: r.user_id !== null ? { user: r.user_id } : { project: r.project_id as ProjectId },
    name: r.name,
    sites: JSON.parse(r.sites) as string[],
    sealed: r.sealed,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  }
  return r.kind === 'login' ? { ...kept, kind: 'login' } : { ...kept, kind: 'key', header: r.header, prefix: r.prefix }
}

/** The part of aina.db for what store/vault.ts sealed for sending: secrets. */
export function createSecretTables(db: Db) {
  const ofOwner = (o: SecretOwner) =>
    'user' in o ? (['user_id', o.user] as const) : (['project_id', o.project] as const)
  const get = (id: SecretId): SecretRow | null => {
    const r = db.get<Row>('SELECT * FROM secrets WHERE id = ?', [id])
    return r && toSecret(r)
  }
  const of = (owner: SecretOwner): SecretRow[] => {
    const [column, id] = ofOwner(owner)
    return db.all<Row>(`SELECT * FROM secrets WHERE ${column} = ? ORDER BY name`, [id]).map(toSecret)
  }
  return {
    get,
    of,
    /** All that agents and automations may name. To them a login does not exist. */
    key(id: SecretId): KeyRow | null {
      const s = get(id)
      return s?.kind === 'key' ? s : null
    },
    keys: (owner: SecretOwner): KeyRow[] => of(owner).filter((s) => s.kind === 'key'),
    save(s: SecretRow): void {
      const [user, project] = 'user' in s.owner ? [s.owner.user, null] : [null, s.owner.project]
      const { header, prefix } = s.kind === 'key' ? s : { header: '', prefix: '' }
      db.run(
        `INSERT INTO secrets (id, user_id, project_id, kind, name, sites, header, prefix, sealed, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, sites = excluded.sites, header = excluded.header,
           prefix = excluded.prefix, sealed = excluded.sealed, updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
        [
          ...[s.id, user, project, s.kind, s.name, JSON.stringify(s.sites), header, prefix, s.sealed],
          ...[s.updatedBy, s.updatedAt],
        ],
      )
    },
    remove: (id: SecretId): boolean => db.run('DELETE FROM secrets WHERE id = ?', [id]).changes === 1,

    uses: (id: SecretId): SecretUse[] =>
      db
        .all<Omit<SecretUse, 'by'> & { by: string }>(
          'SELECT at, by, host, method, result FROM secret_uses WHERE secret_id = ? ORDER BY id DESC',
          [id],
        )
        .map((r) => ({ ...r, by: JSON.parse(r.by) as SecretUse['by'] })),
    noteUse(id: SecretId, u: SecretUse): void {
      // The secret may have been removed while the request was out.
      db.run(
        `INSERT INTO secret_uses (secret_id, at, by, host, method, result)
         SELECT id, ?, ?, ?, ?, ? FROM secrets WHERE id = ?`,
        [u.at, JSON.stringify(u.by), u.host, u.method, u.result, id],
      )
      db.run(
        `DELETE FROM secret_uses WHERE secret_id = ? AND id <=
           (SELECT id FROM secret_uses WHERE secret_id = ? ORDER BY id DESC LIMIT 1 OFFSET ${usesKept})`,
        [id, id],
      )
    },
  }
}

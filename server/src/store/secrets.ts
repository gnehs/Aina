import type { ProjectId, SecretId, UserId } from '../core/ids'
import type { SecretKind } from '../core/secret-fields'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts): its own items, no person's. `secret_uses`, `secret_hosts` and `app_logins` go along. */
export const secretRows: readonly ProjectRows[] = [{ table: 'secrets', where: 'project_id = ?' }]

/** Whose secret it is: one person's, or a project's. */
export type SecretOwner = { readonly user: UserId } | { readonly project: ProjectId }
type Kept = {
  readonly id: SecretId
  readonly owner: SecretOwner
  readonly name: string
  /** Where it may go. null: anywhere, and its owner is asked before an agent fills a hidden field in somewhere new. */
  readonly sites: readonly string[] | null
  /** Whether agents may use it. To them one that they may not does not exist. */
  readonly agents: boolean
  /** Its fields: their names, kinds and contents. */
  readonly sealed: string
  /** Who filled in what is hidden in it. Without a list of sites, only they send it anywhere new. */
  readonly filledBy: UserId
  readonly updatedBy: UserId
  readonly updatedAt: string
}
/** Goes in a header, for agents and automations. Nobody is asked before it does, so it always lists its sites. */
export type KeyRow = Kept & {
  readonly kind: 'key'
  readonly sites: readonly string[]
  readonly header: string
  readonly prefix: string
}
/** For the server side of apps, and for agents to fill in on pages. */
export type ItemRow = Kept & { readonly kind: Exclude<SecretKind, 'key'> }
export type SecretRow = KeyRow | ItemRow
/** Who used it, and what came of it. Never a path or a content: those are the caller's. */
export type SecretUse = {
  readonly at: string
  readonly by: { readonly kind: 'agent' | 'trigger' | 'app'; readonly name: string }
  /** Empty for `read`. */
  readonly host: string
  /** An HTTP method, `fill` for a field of a page, or `read` for what an agent read of its text. */
  readonly method: string
  /** A status, `ok`, or why it did not arrive. */
  readonly result: string
  /** By name. */
  readonly fields: readonly string[]
}
/** A site that somebody let agents fill the hidden fields of an item in on. */
export type AgreedSite = { readonly origin: string; readonly by: UserId; readonly at: string }

type Row = {
  id: SecretId
  user_id: UserId | null
  project_id: ProjectId | null
  kind: SecretKind
  name: string
  sites: string | null
  agents: number
  header: string
  prefix: string
  sealed: string
  filled_by: UserId
  updated_by: UserId
  updated_at: string
}
const usesKept = 100

function toSecret(r: Row): SecretRow {
  const kept = {
    id: r.id,
    owner: r.user_id !== null ? { user: r.user_id } : { project: r.project_id as ProjectId },
    name: r.name,
    agents: r.agents === 1,
    sealed: r.sealed,
    filledBy: r.filled_by,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
  }
  const sites = r.sites === null ? null : (JSON.parse(r.sites) as string[])
  return r.kind === 'key'
    ? { ...kept, kind: r.kind, sites: sites ?? [], header: r.header, prefix: r.prefix }
    : { ...kept, kind: r.kind, sites }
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
    /** What automations may name. */
    keys: (owner: SecretOwner): KeyRow[] => of(owner).filter((s) => s.kind === 'key'),
    save(s: SecretRow): void {
      const [user, project] = 'user' in s.owner ? [s.owner.user, null] : [null, s.owner.project]
      const { header, prefix } = s.kind === 'key' ? s : { header: '', prefix: '' }
      db.run(
        `INSERT INTO secrets (id, user_id, project_id, kind, name, sites, agents, header, prefix, sealed,
           filled_by, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, sites = excluded.sites, agents = excluded.agents,
           header = excluded.header, prefix = excluded.prefix, sealed = excluded.sealed,
           filled_by = excluded.filled_by, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [
          ...[s.id, user, project, s.kind, s.name, s.sites && JSON.stringify(s.sites), s.agents ? 1 : 0],
          ...[header, prefix, s.sealed, s.filledBy, s.updatedBy, s.updatedAt],
        ],
      )
    },
    remove: (id: SecretId): boolean => db.run('DELETE FROM secrets WHERE id = ?', [id]).changes === 1,

    uses: (id: SecretId): SecretUse[] =>
      db
        .all<Omit<SecretUse, 'by' | 'fields'> & { by: string; fields: string }>(
          'SELECT at, by, host, method, result, fields FROM secret_uses WHERE secret_id = ? ORDER BY id DESC',
          [id],
        )
        .map((r) => ({
          ...r,
          by: JSON.parse(r.by) as SecretUse['by'],
          fields: JSON.parse(r.fields) as string[],
        })),
    noteUse(id: SecretId, u: SecretUse): void {
      // The secret may have been removed while the request was out.
      db.run(
        `INSERT INTO secret_uses (secret_id, at, by, host, method, result, fields)
         SELECT id, ?, ?, ?, ?, ?, ? FROM secrets WHERE id = ?`,
        [u.at, JSON.stringify(u.by), u.host, u.method, u.result, JSON.stringify(u.fields), id],
      )
      db.run(
        `DELETE FROM secret_uses WHERE secret_id = ? AND id <=
           (SELECT id FROM secret_uses WHERE secret_id = ? ORDER BY id DESC LIMIT 1 OFFSET ${usesKept})`,
        [id, id],
      )
    },

    /** Where agents may fill in what is hidden in an item without a list of sites. */
    agreed: (id: SecretId): AgreedSite[] =>
      db.all<AgreedSite>('SELECT origin, agreed_by AS by, at FROM secret_hosts WHERE secret_id = ? ORDER BY origin', [
        id,
      ]),
    agree(id: SecretId, site: AgreedSite): void {
      db.run('INSERT INTO secret_hosts (secret_id, origin, agreed_by, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', [
        ...[id, site.origin, site.by, site.at],
      ])
    },
    disagree(id: SecretId, origin: string): void {
      db.run('DELETE FROM secret_hosts WHERE secret_id = ? AND origin = ?', [id, origin])
    },
  }
}

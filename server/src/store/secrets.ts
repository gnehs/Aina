import type { AgentId, ProjectId, SecretId, UserId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts): its own keys, no person's. `secret_uses` goes along. */
export const secretRows: readonly ProjectRows[] = [{ table: 'secrets', where: 'project_id = ?' }]

/** Whose secret it is: one person's, or a project's. */
export type SecretOwner = { readonly user: UserId } | { readonly project: ProjectId }
export type SecretRow = {
  readonly id: SecretId
  readonly owner: SecretOwner
  readonly name: string
  readonly sites: readonly string[]
  readonly header: string
  readonly prefix: string
  readonly sealed: string
  readonly updatedBy: UserId
  readonly updatedAt: string
}
/** Who had it sent, and what came of it. Never a path or a body: those are the caller's. */
export type SecretUse = {
  readonly at: string
  readonly by: { readonly kind: 'agent' | 'trigger'; readonly name: string }
  readonly host: string
  readonly method: string
  readonly result: string
}
export type AgentWake = { readonly url: string; readonly sealed: string | null }

type Row = {
  id: SecretId
  user_id: UserId | null
  project_id: ProjectId | null
  name: string
  sites: string
  header: string
  prefix: string
  sealed: string
  updated_by: UserId
  updated_at: string
}
const usesKept = 100

const toSecret = (r: Row): SecretRow => ({
  id: r.id,
  owner: r.user_id !== null ? { user: r.user_id } : { project: r.project_id as ProjectId },
  name: r.name,
  sites: JSON.parse(r.sites) as string[],
  header: r.header,
  prefix: r.prefix,
  sealed: r.sealed,
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
})

/** The part of aina.db for what store/vault.ts sealed for sending: secrets, and how to wake each agent. */
export function createSecretTables(db: Db) {
  const ofOwner = (o: SecretOwner) =>
    'user' in o ? (['user_id', o.user] as const) : (['project_id', o.project] as const)
  return {
    get(id: SecretId): SecretRow | null {
      const r = db.get<Row>('SELECT * FROM secrets WHERE id = ?', [id])
      return r && toSecret(r)
    },
    of(owner: SecretOwner): SecretRow[] {
      const [column, id] = ofOwner(owner)
      return db.all<Row>(`SELECT * FROM secrets WHERE ${column} = ? ORDER BY name`, [id]).map(toSecret)
    },
    save(s: SecretRow): void {
      const [user, project] = 'user' in s.owner ? [s.owner.user, null] : [null, s.owner.project]
      db.run(
        `INSERT INTO secrets (id, user_id, project_id, name, sites, header, prefix, sealed, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, sites = excluded.sites, header = excluded.header,
           prefix = excluded.prefix, sealed = excluded.sealed, updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
        [
          ...[s.id, user, project, s.name, JSON.stringify(s.sites), s.header, s.prefix, s.sealed],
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

    wake: (agent: AgentId): AgentWake | null =>
      db.get<AgentWake>('SELECT url, sealed FROM agent_wakes WHERE agent_id = ?', [agent]),
    setWake(agent: AgentId, w: AgentWake | null, at: string): void {
      if (!w) db.run('DELETE FROM agent_wakes WHERE agent_id = ?', [agent])
      else
        db.run(
          `INSERT INTO agent_wakes (agent_id, url, sealed, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (agent_id) DO UPDATE SET url = excluded.url, sealed = excluded.sealed, updated_at = excluded.updated_at`,
          [agent, w.url, w.sealed, at],
        )
    },
  }
}

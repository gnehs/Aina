import type { Db } from './sqlite'
import type { Vault } from './vault'

/** What is kept under a name. 'unreadable': it was sealed with another master key, and has to be given again. */
export type ServerSecret =
  { readonly state: 'none' } | { readonly state: 'unreadable' } | { readonly state: 'set'; readonly value: string }

const place = (name: string) => `server:${name}`

/**
 * Secrets that belong to this server rather than to a person or a project, such as the client secret an
 * identity service gave it. The value goes to whoever uses it and never into an answer or a log.
 */
export function createServerSecrets(db: Db, vault: Vault) {
  return {
    read(name: string): ServerSecret {
      const row = db.get<{ sealed: string }>('SELECT sealed FROM server_secrets WHERE name = ?', [name])
      if (!row) return { state: 'none' }
      const value = vault.open(place(name), row.sealed)
      return value === null ? { state: 'unreadable' } : { state: 'set', value }
    },
    save(name: string, value: string, at: string): void {
      db.run(
        `INSERT INTO server_secrets (name, sealed, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (name) DO UPDATE SET sealed = excluded.sealed, updated_at = excluded.updated_at`,
        [name, vault.seal(place(name), value), at],
      )
    },
    /** Whether there was one. */
    remove: (name: string): boolean => db.run('DELETE FROM server_secrets WHERE name = ?', [name]).changes === 1,
    /** The names of those the master key no longer opens. */
    unreadable: (): string[] =>
      db
        .all<{ name: string; sealed: string }>('SELECT name, sealed FROM server_secrets ORDER BY name')
        .filter((r) => vault.open(place(r.name), r.sealed) === null)
        .map((r) => r.name),
  }
}
export type ServerSecrets = ReturnType<typeof createServerSecrets>

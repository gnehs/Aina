import type { UserId } from '../core/ids'
import type { Db } from './sqlite'

/** An admin, named as they were then, or null for a server command. */
export type SettingChanger = { readonly userId: UserId; readonly name: string } | null

export type SettingChange = {
  readonly id: number
  readonly key: string
  /** `replaced` and `cleared` are for secrets, whose content is never written down. */
  readonly change: 'set' | 'reset' | 'replaced' | 'cleared'
  readonly before: string | null
  readonly after: string | null
  readonly by: string | null
  readonly at: string
}
type Row = Omit<SettingChange, 'by'> & { by_name: string | null }

/** The part of aina.db for the server's settings: what a page set, and who set it. */
export function createSettingTables(db: Db) {
  return {
    stored: (): Map<string, string> =>
      new Map(db.all<{ key: string; value: string }>('SELECT key, value FROM settings').map((r) => [r.key, r.value])),
    save(key: string, value: string): void {
      db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
        key,
        value,
      ])
    },
    remove: (key: string): boolean => db.run('DELETE FROM settings WHERE key = ?', [key]).changes === 1,

    note(change: Omit<SettingChange, 'id' | 'by'>, by: SettingChanger): void {
      db.run(
        'INSERT INTO setting_changes (key, change, before, after, by_user, by_name, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [change.key, change.change, change.before, change.after, by?.userId ?? null, by?.name ?? null, change.at],
      )
    },
    /** Newest first. */
    changes: (limit: number): SettingChange[] =>
      db
        .all<Row>('SELECT id, key, change, before, after, by_name, at FROM setting_changes ORDER BY id DESC LIMIT ?', [
          limit,
        ])
        .map(({ by_name, ...r }) => ({ ...r, by: by_name })),
    /** When any of these was last changed here. null: never. */
    changedAt: (keys: readonly string[]): string | null =>
      db.get<{ at: string | null }>(
        `SELECT max(at) AS at FROM setting_changes WHERE key IN (${keys.map(() => '?').join(', ')})`,
        [...keys],
      )?.at ?? null,
    /** What a setting was set to, newest first: where to look for one that still works. */
    earlier: (key: string): string[] =>
      db
        .all<{ after: string }>(
          "SELECT after FROM setting_changes WHERE key = ? AND change = 'set' AND after IS NOT NULL ORDER BY id DESC LIMIT 20",
          [key],
        )
        .map((r) => r.after),

    /** Changes when another connection, such as a server command's, has written to the file. */
    writtenElsewhere: (): number => db.get<{ data_version: number }>('PRAGMA data_version')?.data_version ?? 0,
  }
}

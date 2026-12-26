import type { ProjectId, UserId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

export const noticeRows: readonly ProjectRows[] = [{ table: 'notice_dismissed', where: 'project_id = ?' }]

export type Dismissed = { readonly projectId: ProjectId; readonly item: string; readonly at: string }

/**
 * The part of aina.db for what each person has seen of their notifications (docs/decisions/76). The
 * notifications themselves are worked out each time.
 */
export function createNoticeTables(db: Db) {
  return {
    dismissed: (user: UserId): Dismissed[] =>
      db.all('SELECT project_id AS projectId, item, at FROM notice_dismissed WHERE user_id = ?', [user]),
    /** Keeps the later of the two times, so a press on an old page takes nothing back. */
    dismiss(user: UserId, { projectId, item, at }: Dismissed): void {
      db.run(
        `INSERT INTO notice_dismissed (user_id, project_id, item, at) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, project_id, item) DO UPDATE SET at = max(at, excluded.at)`,
        [user, projectId, item, at],
      )
    },
    seenAt: (user: UserId): string | null =>
      db.get<{ changes_at: string }>('SELECT changes_at FROM notice_seen WHERE user_id = ?', [user])?.changes_at ??
      null,
    see(user: UserId, at: string): void {
      db.run(
        `INSERT INTO notice_seen (user_id, changes_at) VALUES (?, ?)
         ON CONFLICT (user_id) DO UPDATE SET changes_at = max(changes_at, excluded.changes_at)`,
        [user, at],
      )
    },
  }
}

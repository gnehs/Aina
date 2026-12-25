import type { NodeId, ProjectId, UserId } from '../core/ids'
import type { Db } from './sqlite'

/** What a person turned off on a calendar. `nodeId` null: the whole project. */
export type HiddenSource = { readonly projectId: ProjectId; readonly nodeId: NodeId | null }

/**
 * The part of aina.db for what each person turned off on their calendars. `overall`: the calendar of all
 * projects, or each project's own.
 */
export function createCalendarHiddenTable(db: Db) {
  return {
    of: (user: UserId, overall: boolean): HiddenSource[] =>
      db
        .all<{ project_id: ProjectId; node_id: NodeId | '' }>(
          'SELECT project_id, node_id FROM calendar_hidden WHERE user_id = ? AND overall = ? ORDER BY project_id, node_id',
          [user, overall ? 1 : 0],
        )
        .map((r) => ({ projectId: r.project_id, nodeId: r.node_id || null })),
    /** Says how it is to be, so saying it again changes nothing. */
    set(user: UserId, overall: boolean, { projectId, nodeId }: HiddenSource, hidden: boolean): void {
      db.run(
        hidden
          ? 'INSERT OR IGNORE INTO calendar_hidden (user_id, overall, project_id, node_id) VALUES (?, ?, ?, ?)'
          : 'DELETE FROM calendar_hidden WHERE user_id = ? AND overall = ? AND project_id = ? AND node_id = ?',
        [user, overall ? 1 : 0, projectId, nodeId ?? ''],
      )
    },
  }
}

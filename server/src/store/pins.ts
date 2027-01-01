import type { NodeId, ProjectId, UserId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

export const pinRows: readonly ProjectRows[] = [{ table: 'pins', where: 'project_id = ?' }]

export type Pin = { readonly projectId: ProjectId; readonly nodeId: NodeId }

/**
 * The part of aina.db for each person's pins (docs/decisions/90). Every method names the person, so a row of
 * another person's is never touched. `write` replaces all of one person's, in the order given.
 */
export function createPinTables(db: Db) {
  return {
    of: (user: UserId): Pin[] =>
      db.all<Pin>(
        'SELECT project_id AS projectId, node_id AS nodeId FROM pins WHERE user_id = ? ORDER BY place, node_id',
        [user],
      ),
    write(user: UserId, pins: readonly Pin[]): void {
      db.run('DELETE FROM pins WHERE user_id = ?', [user])
      pins.forEach(({ projectId, nodeId }, place) => {
        db.run('INSERT INTO pins (user_id, project_id, node_id, place) VALUES (?, ?, ?, ?)', [
          user,
          projectId,
          nodeId,
          place,
        ])
      })
    },
  }
}

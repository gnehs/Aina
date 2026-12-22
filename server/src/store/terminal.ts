import type { AddressId, AgentId, ProjectId, UserId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts). */
export const terminalRows: readonly ProjectRows[] = [
  { table: 'terminal_sites', where: 'project_id = ?' },
  { table: 'terminal_addresses', where: 'project_id = ?' },
]

/** The part of aina.db for terminals: what each project's commands may reach, and which agents are paused. */
export function createTerminalTables(db: Db) {
  const now = () => new Date().toISOString()
  return {
    sites: (project: ProjectId): string[] =>
      db
        .all<{ site: string }>('SELECT site FROM terminal_sites WHERE project_id = ? ORDER BY at, site', [project])
        .map((r) => r.site),
    /** Whether anything changed. */
    setSite(project: ProjectId, site: string, allowed: boolean, by: UserId): boolean {
      return (
        (allowed
          ? db.run(
              'INSERT INTO terminal_sites (project_id, site, added_by, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
              [project, site, by, now()],
            )
          : db.run('DELETE FROM terminal_sites WHERE project_id = ? AND site = ?', [project, site])
        ).changes === 1
      )
    },
    addresses: (project: ProjectId): AddressId[] =>
      db
        .all<{ id: AddressId }>('SELECT address_id AS id FROM terminal_addresses WHERE project_id = ?', [project])
        .map((r) => r.id),
    setAddress(project: ProjectId, address: AddressId, allowed: boolean, by: UserId): boolean {
      return (
        (allowed
          ? db.run(
              'INSERT INTO terminal_addresses (project_id, address_id, added_by, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
              [project, address, by, now()],
            )
          : db.run('DELETE FROM terminal_addresses WHERE project_id = ? AND address_id = ?', [project, address])
        ).changes === 1
      )
    },
    paused: (agent: AgentId, project: ProjectId): boolean =>
      db.get(
        "SELECT 1 AS x FROM grants WHERE subject_kind = 'agent' AND subject_id = ? AND project_id = ? AND terminal_paused = 1",
        [agent, project],
      ) !== null,
    /** false when the agent holds no grant here. */
    setPaused: (agent: AgentId, project: ProjectId, paused: boolean): boolean =>
      db.run(
        "UPDATE grants SET terminal_paused = ? WHERE subject_kind = 'agent' AND subject_id = ? AND project_id = ?",
        [paused ? 1 : 0, agent, project],
      ).changes === 1,
  }
}

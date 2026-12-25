import type { ProjectId, SectionId, UserId } from '../core/ids'
import type { Db } from './sqlite'

export type SidebarSection = { readonly id: SectionId; readonly name: string }

/**
 * The part of aina.db for each person's sections. Which project is in which is a column of project_places,
 * so every method names the person, and a row of another person's is never touched. `keepOrder` writes a row
 * for every project of the person, without moving any.
 */
export function createSectionTable(db: Db, keepOrder: (user: UserId) => void) {
  const of = (user: UserId): SidebarSection[] =>
    db.all<SidebarSection>('SELECT id, name FROM sidebar_sections WHERE user_id = ? ORDER BY place, id', [user])

  const writePlaces = (user: UserId, order: readonly SectionId[]) =>
    order.forEach((id, place) => {
      db.run('UPDATE sidebar_sections SET place = ? WHERE id = ? AND user_id = ?', [place, id, user])
    })

  /** Puts `id` right after `after` among the person's sections, first of all for null. */
  const move = (user: UserId, id: SectionId, after: SectionId | null) => {
    if (id === after) return
    const order = of(user)
      .map((s) => s.id)
      .filter((other) => other !== id)
    order.splice(after === null ? 0 : order.indexOf(after) + 1, 0, id)
    writePlaces(user, order)
  }

  const put = (user: UserId, projects: readonly ProjectId[], section: SectionId | null) => {
    if (!projects.length) return
    keepOrder(user)
    for (const project of projects) {
      db.run('UPDATE project_places SET section_id = ? WHERE user_id = ? AND project_id = ?', [section, user, project])
    }
  }

  return {
    of,
    /** Which section each project of the person is in. One that is in none has no entry. */
    filed: (user: UserId): Map<ProjectId, SectionId> =>
      new Map(
        db
          .all<{ project_id: ProjectId; section_id: SectionId }>(
            'SELECT project_id, section_id FROM project_places WHERE user_id = ? AND section_id IS NOT NULL',
            [user],
          )
          .map((r) => [r.project_id, r.section_id]),
      ),
    create(user: UserId, id: SectionId, name: string, after: SectionId | null): void {
      db.run('INSERT INTO sidebar_sections (id, user_id, name, place) VALUES (?, ?, ?, 0)', [id, user, name])
      move(user, id, after)
    },
    rename(user: UserId, id: SectionId, name: string): void {
      db.run('UPDATE sidebar_sections SET name = ? WHERE id = ? AND user_id = ?', [name, id, user])
    },
    move,
    put,
    /** Its projects go back to where they were before; none of them is touched otherwise. */
    delete(user: UserId, id: SectionId): void {
      db.run('UPDATE project_places SET section_id = NULL WHERE user_id = ? AND section_id = ?', [user, id])
      db.run('DELETE FROM sidebar_sections WHERE id = ? AND user_id = ?', [id, user])
    },
  }
}

/**
 * The sections a person groups their projects into (docs/decisions/69). They are a part of that person's
 * sidebar, like the order of the projects: no role asks for them, and nobody else's are ever read or written.
 * A section that is someone else's is answered like one that does not exist, and everything is looked at
 * before anything is written.
 */
import { assertSession, type Session } from '../core/actor'
import { fail } from '../core/errors'
import { newId, type ProjectId, type SectionId, type UserId } from '../core/ids'
import { text } from '../core/text'
import type { Gate } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'

export const sectionLimit = 50

export function createSections(aina: AinaDb, gate: Gate) {
  const userOf = (session: Session): UserId => {
    assertSession(session)
    return session.actor.kind === 'human' ? session.actor.userId : fail.notFound()
  }

  const requireOwn = (user: UserId, ids: readonly (SectionId | null)[]) => {
    const own = new Set(aina.sections.of(user).map((s) => s.id))
    if (ids.some((id) => id !== null && !own.has(id))) fail.notFound()
  }

  const requireSeen = (session: Session, ids: readonly (ProjectId | null)[]) => {
    const seen = new Set(gate.readable(session).map((h) => h.project.id))
    if (ids.some((id) => id !== null && !seen.has(id))) fail.notFound()
  }

  return {
    list: (session: Session) => aina.sections.of(userOf(session)),
    /** Which section each project of this person is in. */
    filed: (session: Session) => aina.sections.filed(userOf(session)),
    create(
      session: Session,
      input: { name: string; afterId: SectionId | null; projectIds: readonly ProjectId[] },
    ): { id: SectionId } {
      const user = userOf(session)
      requireOwn(user, [input.afterId])
      requireSeen(session, input.projectIds)
      if (aina.sections.of(user).length >= sectionLimit) fail.notAllowed(text.rules.sectionLimit(sectionLimit))
      const id = newId.section()
      aina.transaction(() => {
        aina.sections.create(user, id, input.name, input.afterId)
        aina.sections.put(user, input.projectIds, id)
      })
      return { id }
    },
    rename(session: Session, id: SectionId, name: string) {
      const user = userOf(session)
      requireOwn(user, [id])
      aina.sections.rename(user, id, name)
      return {}
    },
    move(session: Session, id: SectionId, after: SectionId | null) {
      const user = userOf(session)
      requireOwn(user, [id, after])
      aina.transaction(() => aina.sections.move(user, id, after))
      return {}
    },
    delete(session: Session, id: SectionId) {
      const user = userOf(session)
      requireOwn(user, [id])
      aina.transaction(() => aina.sections.delete(user, id))
      return {}
    },
    /**
     * Where a project sits in this person's sidebar: right after `after`, first of all for null, and in
     * `section`, which stays as it is when left out. A project they cannot see is answered like one that does
     * not exist.
     */
    moveProject(session: Session, id: ProjectId, after: ProjectId | null, section?: SectionId | null) {
      const user = userOf(session)
      requireSeen(session, [id, after])
      if (section !== undefined) requireOwn(user, [section])
      aina.transaction(() => {
        aina.placeProject(user, id, after)
        if (section !== undefined) aina.sections.put(user, [id], section)
      })
      return {}
    },
  }
}

export type Sections = ReturnType<typeof createSections>
